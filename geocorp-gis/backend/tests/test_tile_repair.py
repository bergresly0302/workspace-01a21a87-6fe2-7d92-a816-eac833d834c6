"""Functional test for optimized tile download + complete-missing-tiles repair.

Run:  python geocorp-gis/backend/tests/test_tile_repair.py
Uses a temp SQLite DB (GEOCORP_DB_PATH) and a simulated flaky tile provider —
no real network access required. A unique temp root per process, so parallel
runs never collide.
"""
import io
import json
import os
import sqlite3
import sys
import tempfile
import time

TEST_ROOT = tempfile.mkdtemp(prefix="geotest-")
os.environ["GEOCORP_DB_PATH"] = os.path.join(TEST_ROOT, "app.db")

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(REPO, "geocorp-gis", "backend"))

from app import map_layers as ml  # noqa: E402
from app.db import init_db  # noqa: E402

init_db()

SAVE_DIR = os.path.join(TEST_ROOT, "downloads")
# Redirect the save-path config into the temp dir so the test never clobbers
# the real geocorp-gis/backend/save_path_config.json
ml.SAVE_CONFIG_PATH = os.path.join(TEST_ROOT, "save_path_config.json")
ml.set_save_dir(SAVE_DIR)

CTX = {
    "org_id": "org-test",
    "user_id": "user-test",
    "email": "test@example.com",
    "permissions": ["maps.download", "maps.import", "companies.view"],
}

# ---------------------------------------------------------------------------
# Fake tile HTTP layer (flaky): fails first N calls per tile, then succeeds
# ---------------------------------------------------------------------------
import urllib.request  # noqa: E402

CALLS = {}
FLAKY_FAIL_FIRST = 2          # first 2 calls per tile fail, then succeed
ALWAYS_FAIL = set()           # (z, x, y) tuples that never succeed

PNG_BYTES = {}


def _make_png(seed: int) -> bytes:
    from PIL import Image
    if seed in PNG_BYTES:
        return PNG_BYTES[seed]
    img = Image.new("RGB", (256, 256), (seed % 255, (seed * 7) % 255, (seed * 13) % 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    PNG_BYTES[seed] = buf.getvalue()
    return PNG_BYTES[seed]


class FakeResp:
    def __init__(self, data: bytes, status: int = 200):
        self._data = data
        self.status = status

    def read(self):
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


REQUESTED_URLS = []


def fake_urlopen(req, timeout=None):
    import re
    url = req.full_url if hasattr(req, "full_url") else str(req)
    REQUESTED_URLS.append(url)
    # Google style: https://mtN.google.com/vt/lyrs=s&x={x}&y={y}&z={z} (no '?')
    m = re.search(r"x=(\d+)[&/]y=(\d+)[&/]z=(\d+)", url)
    if m:
        x, y, z = int(m.group(1)), int(m.group(2)), int(m.group(3))
    else:
        try:
            parts = url.rstrip("/").split("/")
            z, x, y = int(parts[-3]), int(parts[-2]), int(parts[-1])
        except Exception:
            z = x = y = 0
    key = (z, x, y)
    CALLS[key] = CALLS.get(key, 0) + 1
    if key in ALWAYS_FAIL:
        raise OSError("simulated network failure")
    if CALLS[key] <= FLAKY_FAIL_FIRST:
        raise OSError("simulated transient network failure")
    return FakeResp(_make_png(z * 100000 + x * 100 + y))


urllib.request.urlopen = fake_urlopen
ml.urllib.request.urlopen = fake_urlopen  # module shares urllib.request

# ---------------------------------------------------------------------------
# T1: _fetch_remote_tile retries with backoff and rotates Google hosts
# ---------------------------------------------------------------------------
CALLS.clear()
REQUESTED_URLS.clear()
raw = ml._fetch_remote_tile("google_satellite", 3, 4, 5, attempts=3)
assert raw is not None, "T1 FAIL: flaky fetch should succeed after retries"
assert CALLS[(3, 4, 5)] == 3, f"T1 FAIL: expected 3 attempts (2 fail + 1 ok), got {CALLS[(3, 4, 5)]}"
hosts = {u.split("//")[1].split("/")[0] for u in REQUESTED_URLS}
assert len(hosts) >= 2, f"T1 FAIL: expected Google host rotation, got {hosts}"
ALWAYS_FAIL.add((9, 9, 9))
CALLS.clear()
assert ml._fetch_remote_tile("google_satellite", 9, 9, 9, attempts=2) is None, "T1 FAIL: should return None"
assert CALLS[(9, 9, 9)] == 2, "T1 FAIL: attempts not honored"
ALWAYS_FAIL.clear()
print(f"T1 PASS: retry+backoff+host rotation OK (hosts seen: {sorted(hosts)})")

# ---------------------------------------------------------------------------
# T2: _execute_extent_download completes pyramid despite transient failures
# ---------------------------------------------------------------------------
from app.map_layers import DownloadExtentReq, _enumerate_xyz_tiles_by_zoom  # noqa: E402

WEST, SOUTH, EAST, NORTH = -0.15, 51.40, 0.15, 51.55
MIN_Z, MAX_Z = 0, 4
tiles_by_zoom = _enumerate_xyz_tiles_by_zoom(WEST, SOUTH, EAST, NORTH, MIN_Z, MAX_Z, None)
expected = sum(len(v) for v in tiles_by_zoom.values())
print(f"   expected tiles: {expected} across z{MIN_Z}..z{MAX_Z}")

body = DownloadExtentReq(
    name="Test_Satellite_Imagery",
    provider="google_satellite",
    layer_content="satellite",
    west=WEST, south=SOUTH, east=EAST, north=NORTH,
    min_zoom=MIN_Z, max_zoom=MAX_Z,
    tile_format="jpg",
    native_only=True,
)
ds_id = "ds-testrepair01"
path = os.path.join(SAVE_DIR, "Test_Satellite_Imagery.mbtiles")

# Two tiles never succeed → reported missing, not silently dropped
perma_fail = sorted(tiles_by_zoom[MAX_Z])[0][:3]
perma_fail2 = sorted(tiles_by_zoom[MAX_Z])[1][:3]
ALWAYS_FAIL.add(perma_fail)
ALWAYS_FAIL.add(perma_fail2)

t0 = time.time()
ds = ml._execute_extent_download(body, CTX, path, ds_id, tiles_by_zoom, None, None)
elapsed = time.time() - t0
cov = ds["coverage"]
conn = sqlite3.connect(path)
count = conn.execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
conn.close()

assert cov["expected_tiles"] == expected, f"T2 FAIL: expected_tiles {cov['expected_tiles']} != {expected}"
assert count == expected - 2, f"T2 FAIL: tile rows {count} != {expected - 2}"
assert cov["missing_tiles"] == 2, f"T2 FAIL: missing_tiles {cov['missing_tiles']} != 2"
assert cov["repaired_tiles"] > 0, "T2 FAIL: repair phase did not run"
print(f"T2 PASS: download w/ flaky network -> {count} rows, missing={cov['missing_tiles']}, "
      f"repaired={cov['repaired_tiles']} ({elapsed:.1f}s)")

# ---------------------------------------------------------------------------
# T3: start_complete_mbtiles fills the remaining gaps (provider now healthy)
# ---------------------------------------------------------------------------
ALWAYS_FAIL.clear()
CALLS.clear()

rep = ml.start_complete_mbtiles(ml.CompleteMbtilesReq(dataset_id=ds_id), CTX)
assert rep["status"] in ("running", "completed"), f"T3 FAIL: status {rep['status']}"
assert rep["total_tiles"] == 2, f"T3 FAIL: total_tiles {rep['total_tiles']} != 2"

deadline = time.time() + 30
job = rep
while job["status"] == "running" and time.time() < deadline:
    time.sleep(0.2)
    with ml.DOWNLOAD_JOBS_LOCK:
        job = {k: v for k, v in ml.DOWNLOAD_JOBS[rep["job_id"]].items() if k != "_control"}

assert job["status"] == "completed", f"T3 FAIL: job status {job['status']} err={job.get('error')}"
rpt = job["repair_report"]
assert rpt["missing_before"] == 2, f"T3 FAIL: missing_before {rpt['missing_before']}"
assert rpt["filled"] == 2, f"T3 FAIL: filled {rpt['filled']}"
assert rpt["still_missing"] == 0, f"T3 FAIL: still_missing {rpt['still_missing']}"

conn = sqlite3.connect(path)
count2 = conn.execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
conn.close()
assert count2 == expected, f"T3 FAIL: rows {count2} != {expected}"

with ml.get_conn() as dbconn:
    row = dbconn.execute("SELECT coverage_json FROM map_datasets WHERE id = ?", (ds_id,)).fetchone()
cov2 = json.loads(row["coverage_json"])
assert cov2["missing_tiles"] == 0, f"T3 FAIL: coverage missing_tiles {cov2['missing_tiles']}"
assert cov2["tile_count"] == expected, f"T3 FAIL: coverage tile_count {cov2['tile_count']}"
print(f"T3 PASS: complete-mbtiles filled {rpt['filled']} tiles -> coverage missing=0, rows={count2}")

# ---------------------------------------------------------------------------
# T4: idempotency — second run finds nothing missing, refetches nothing
# ---------------------------------------------------------------------------
CALLS.clear()
rep2 = ml.start_complete_mbtiles(ml.CompleteMbtilesReq(dataset_id=ds_id), CTX)
assert rep2["status"] == "completed", "T4 FAIL: should complete immediately"
assert rep2["repair_report"]["missing_before"] == 0, "T4 FAIL: should find no gaps"
assert len(CALLS) == 0, "T4 FAIL: should not refetch anything"
print("T4 PASS: idempotent — no gaps, no refetches")

# ---------------------------------------------------------------------------
# T5: _reencode_tile_bytes keeps valid bytes on garbage input
# ---------------------------------------------------------------------------
assert ml._reencode_tile_bytes(b"not-an-image", "jpg") == b"not-an-image"
good = ml._reencode_tile_bytes(_make_png(1), "jpg")
from PIL import Image  # noqa: E402

assert Image.open(io.BytesIO(good)).format == "JPEG"
# Same-format tiles must be stored byte-identical to the provider's payload
# (no lossy JPEG→JPEG round-trip — faster and higher fidelity).
_same_png = _make_png(7)
assert ml._reencode_tile_bytes(_same_png, "png") == _same_png, "T5 FAIL: same-format bytes must pass through untouched"
print("T5 PASS: reencode helper")

# ---------------------------------------------------------------------------
# T6: exact_filename resolves to a fixed path + deterministic dataset id
# ---------------------------------------------------------------------------
req_exact = DownloadExtentReq(
    name="02_Satellite_Imagery",
    provider="google_satellite",
    west=WEST, south=SOUTH, east=EAST, north=NORTH,
    min_zoom=MIN_Z, max_zoom=MAX_Z,
    exact_filename=True,
)
ds_a, path_a = ml._resolve_download_target(req_exact, SAVE_DIR)
ds_b, path_b = ml._resolve_download_target(req_exact, SAVE_DIR)
assert os.path.basename(path_a) == "02_Satellite_Imagery.mbtiles", f"T6 FAIL: {path_a}"
assert path_a == path_b and ds_a == ds_b, "T6 FAIL: exact target must be deterministic"
assert not path_a.endswith("_2.mbtiles"), "T6 FAIL: exact filename must not get a unique suffix"

# Non-exact mode must add a unique suffix once the target file already exists
if not os.path.exists(path_a):
    open(path_a, "a").close()
req_plain = DownloadExtentReq(
    name="02_Satellite_Imagery",
    provider="google_satellite",
    west=WEST, south=SOUTH, east=EAST, north=NORTH,
    min_zoom=MIN_Z, max_zoom=MAX_Z,
)
ds_c, path_c = ml._resolve_download_target(req_plain, SAVE_DIR)
assert path_c != path_a, "T6 FAIL: non-exact mode should use unique suffix when file exists"
assert path_c.endswith("_2.mbtiles"), f"T6 FAIL: expected _2 suffix, got {path_c}"
print(f"T6 PASS: exact target {os.path.basename(path_a)} (id {ds_a}) vs unique {os.path.basename(path_c)}")

# ---------------------------------------------------------------------------
# T7: dedicated download job writes 02_Satellite_Imagery.mbtiles and resumes
# ---------------------------------------------------------------------------
sat_body = DownloadExtentReq(
    name="02_Satellite_Imagery",
    provider="google_satellite",
    layer_content="satellite",
    west=WEST, south=SOUTH, east=EAST, north=NORTH,
    min_zoom=MIN_Z, max_zoom=MAX_Z,
    tile_format="jpg",
    native_only=True,
    exact_filename=True,
)
sat_path = os.path.join(SAVE_DIR, "02_Satellite_Imagery.mbtiles")
if os.path.exists(sat_path):
    os.remove(sat_path)

job1 = ml.start_download_job(sat_body, CTX)
assert os.path.basename(job1["save_path"]) == "02_Satellite_Imagery.mbtiles", f"T7 FAIL: {job1['save_path']}"

def _list_ids(res: dict) -> list:
    return [j.get("job_id") for j in res.get("jobs", [])]


def _wait_job(job_id: str, timeout: float = 60) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with ml.DOWNLOAD_JOBS_LOCK:
            j = {k: v for k, v in ml.DOWNLOAD_JOBS[job_id].items() if k != "_control"}
        if j["status"] not in ("running", "paused"):
            return j
        time.sleep(0.2)
    raise AssertionError("T7 FAIL: job did not finish in time")

j1 = _wait_job(job1["job_id"])
assert j1["status"] == "completed", f"T7 FAIL: {j1['status']} err={j1.get('error')}"
ds_id_1 = j1["dataset"]["id"]
rows1 = sqlite3.connect(sat_path).execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
assert rows1 == expected, f"T7 FAIL: rows {rows1} != {expected}"

# Punch2 holes, then re-run the same request → resumes into the same file & fills gaps
ALWAYS_FAIL.clear()
conn = sqlite3.connect(sat_path)
holes = conn.execute("SELECT zoom_level, tile_column, tile_row FROM tiles LIMIT 2").fetchall()
for hz, hx, hy in holes:
    conn.execute("DELETE FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?", (hz, hx, hy))
conn.commit()
conn.close()
assert sqlite3.connect(sat_path).execute("SELECT COUNT(*) FROM tiles").fetchone()[0] == expected - 2

job2 = ml.start_download_job(sat_body, CTX)
assert job2["save_path"] == job1["save_path"], "T7 FAIL: re-run must resume into the same file"
j2 = _wait_job(job2["job_id"])
assert j2["status"] == "completed", f"T7 FAIL: rerun {j2['status']} err={j2.get('error')}"
assert j2["dataset"]["id"] == ds_id_1, "T7 FAIL: re-run must update the same dataset row"
rows2 = sqlite3.connect(sat_path).execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
assert rows2 == expected, f"T7 FAIL: resumed rows {rows2} != {expected}"
print(f"T7 PASS: dedicated download -> 02_Satellite_Imagery.mbtiles ({rows1} tiles, resume filled {rows2})")

# ---------------------------------------------------------------------------
# T8: Google layer selection — Satellite / Roads and Streets / Hybrid
# ---------------------------------------------------------------------------
_ptu = ml.PROVIDER_TILE_URLS
_pmz = ml.PROVIDER_MAX_NATIVE_ZOOM
assert _ptu["google_satellite"] == "https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}", "T8 FAIL: satellite URL"
assert _ptu["google_roadmap"] == "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}", "T8 FAIL: roads URL"
assert _ptu["google_hybrid"] == "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", "T8 FAIL: hybrid URL"
for _p in ("google_satellite", "google_roadmap", "google_hybrid"):
    assert _pmz.get(_p) == 22, f"T8 FAIL: {_p} max zoom {_pmz.get(_p)}"

# Each selection resolves to its own exact file + its own deterministic dataset id
_t8_expected = {
    "02_Satellite_Imagery": "02_Satellite_Imagery.mbtiles",
    "02_Roads_Streets": "02_Roads_Streets.mbtiles",
    "02_Hybrid_Imagery": "02_Hybrid_Imagery.mbtiles",
}
_t8_ids = {}
for _base, _fname in _t8_expected.items():
    _req = DownloadExtentReq(
        name=_base, provider="google_satellite",
        west=WEST, south=SOUTH, east=EAST, north=NORTH,
        min_zoom=MIN_Z, max_zoom=MAX_Z, exact_filename=True,
    )
    _id, _path = ml._resolve_download_target(_req, SAVE_DIR)
    assert os.path.basename(_path) == _fname, f"T8 FAIL: got {_path}"
    assert not _path.endswith("_2.mbtiles"), f"T8 FAIL: unexpected suffix on {_path}"
    _t8_ids[_base] = _id
assert len(set(_t8_ids.values())) == 3, "T8 FAIL: each layer selection must map to its own dataset id"
print("T8 PASS: google_satellite/roadmap/hybrid URLs (lyrs=s/m/y, z22) + exact files "
      "02_Satellite_Imagery / 02_Roads_Streets / 02_Hybrid_Imagery with distinct dataset ids")

# ---------------------------------------------------------------------------
# T9: per-zoom tile selection — estimate totals + download/complete filtering
# ---------------------------------------------------------------------------
_est_full = ml.ExtentEstimateReq(west=WEST, south=SOUTH, east=EAST, north=NORTH, min_zoom=MIN_Z, max_zoom=MAX_Z)
_est_full_res = ml.estimate_extent(_est_full)
assert [r["zoom"] for r in _est_full_res["per_zoom"]] == list(range(MIN_Z, MAX_Z + 1)), "T9 FAIL: per_zoom must cover the full range"
_z3_count = next(r["tile_count"] for r in _est_full_res["per_zoom"] if r["zoom"] == 3)
_est_z3 = ml.estimate_extent(ml.ExtentEstimateReq(
    west=WEST, south=SOUTH, east=EAST, north=NORTH, min_zoom=MIN_Z, max_zoom=MAX_Z, zoom_levels=[3],
))
assert _est_z3["tile_count"] == _z3_count, f"T9 FAIL: z3-only total {_est_z3['tile_count']} != {_z3_count}"
assert _est_z3["tile_count"] < _est_full_res["tile_count"], "T9 FAIL: selecting one zoom must reduce the total"
_est_none = ml.estimate_extent(ml.ExtentEstimateReq(
    west=WEST, south=SOUTH, east=EAST, north=NORTH, min_zoom=MIN_Z, max_zoom=MAX_Z, zoom_levels=[],
))
assert _est_none["tile_count"] == 0 and _est_none["per_zoom"], "T9 FAIL: empty selection -> 0 total but per-level counts remain"

# Download only the enabled level (z3) of the z0..z4 range into a fresh MBTiles
_t9_body = DownloadExtentReq(
    name="T9_PerZoom", provider="google_satellite", layer_content="satellite",
    west=WEST, south=SOUTH, east=EAST, north=NORTH,
    min_zoom=MIN_Z, max_zoom=MAX_Z, zoom_levels=[3],
    tile_format="jpg", native_only=True,
)
_t9_job = ml.start_download_job(_t9_body, CTX)
_t9 = _wait_job(_t9_job["job_id"])
assert _t9["status"] == "completed", f"T9 FAIL: {_t9['status']} err={_t9.get('error')}"
_t9_path = _t9["save_path"]
_t9_expected = len(tiles_by_zoom[3])
_t9_zooms = {r[0] for r in sqlite3.connect(_t9_path).execute("SELECT DISTINCT zoom_level FROM tiles")}
_t9_rows = sqlite3.connect(_t9_path).execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
assert _t9_zooms == {3}, f"T9 FAIL: mbtiles zooms {_t9_zooms} != {{3}}"
assert _t9_rows == _t9_expected, f"T9 FAIL: rows {_t9_rows} != z3 count {_t9_expected}"
assert _t9["dataset"]["coverage"].get("zoom_levels") == [3], "T9 FAIL: coverage must persist zoom_levels"
assert [zl["z"] for zl in _t9["zoom_layers"]] == [3], f"T9 FAIL: progress zoom_layers {_t9['zoom_levels']}"

# Punch a z3 hole -> complete-mbtiles must refill ONLY the enabled level
_conn9 = sqlite3.connect(_t9_path)
_hole9 = _conn9.execute("SELECT zoom_level, tile_column, tile_row FROM tiles LIMIT 1").fetchone()
_conn9.execute("DELETE FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?", _hole9)
_conn9.commit()
_conn9.close()
_c9 = ml.start_complete_mbtiles(ml.CompleteMbtilesReq(dataset_id=_t9["dataset"]["id"]), CTX)
_c9j = _wait_job(_c9["job_id"])
assert _c9j["status"] == "completed", f"T9 FAIL: complete {_c9j['status']} err={_c9j.get('error')}"
_t9_zooms2 = {r[0] for r in sqlite3.connect(_t9_path).execute("SELECT DISTINCT zoom_level FROM tiles")}
_t9_rows2 = sqlite3.connect(_t9_path).execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
assert _t9_zooms2 == {3}, f"T9 FAIL: complete added other zooms: {_t9_zooms2}"
assert _t9_rows2 == _t9_expected, f"T9 FAIL: complete rows {_t9_rows2} != {_t9_expected}"
print(f"T9 PASS: zoom_levels selection — estimate z3-only={_z3_count}, download kept only z3 "
      f"({_t9_rows} tiles), complete refilled the hole without touching z0-z2/z4")

# ---------------------------------------------------------------------------
# T10: outage fallbacks are recorded and REFECTCHED by the next run of the
# same exact file (an internet interruption must not bake placeholders forever)
# ---------------------------------------------------------------------------
ALWAYS_FAIL.clear()
CALLS.clear()

_t10_tiles = _enumerate_xyz_tiles_by_zoom(WEST, SOUTH, EAST, NORTH, MIN_Z, MAX_Z, None)
_t10_fail = sorted(_t10_tiles[MAX_Z])[0][:3]
ALWAYS_FAIL.add(_t10_fail)

_t10_body = DownloadExtentReq(
    name="T10_Resume", provider="google_satellite", layer_content="satellite",
    west=WEST, south=SOUTH, east=EAST, north=NORTH,
    min_zoom=MIN_Z, max_zoom=MAX_Z,
    tile_format="jpg", native_only=False, exact_filename=True,
)
_t10_job = ml.start_download_job(_t10_body, CTX)
_t10 = _wait_job(_t10_job["job_id"], timeout=120)
assert _t10["status"] == "completed", f"T10 FAIL: run1 {_t10['status']} err={_t10.get('error')}"
_t10_cov = _t10["dataset"]["coverage"]
_t10_fb1 = {tuple(k) for k in (_t10_cov.get("fallback_tiles") or [])}
assert _t10_fail in _t10_fb1, f"T10 FAIL: fallback key {_t10_fail} not recorded (got {len(_t10_fb1)} keys)"
_t10_path = _t10["save_path"]
_t10_row1 = sqlite3.connect(_t10_path).execute(
    "SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?",
    (_t10_fail[0], _t10_fail[1], ml._xyz_to_tms_y(_t10_fail[0], _t10_fail[2])),
).fetchone()
_t10_real = ml._reencode_tile_bytes(_make_png(_t10_fail[0] * 100000 + _t10_fail[1] * 100 + _t10_fail[2]), "jpg")
assert _t10_row1 is not None, "T10 FAIL: fallback tile should be present after run1"
assert bytes(_t10_row1[0]) != _t10_real, "T10 FAIL: run1 should have stored fallback bytes, not live bytes"

# Provider recovered -> second run of the SAME exact file must refetch it
ALWAYS_FAIL.clear()
_t10_calls_before = CALLS.get(_t10_fail, 0)
_t10_job2 = ml.start_download_job(_t10_body, CTX)
_t10b = _wait_job(_t10_job2["job_id"], timeout=120)
assert _t10b["status"] == "completed", f"T10 FAIL: run2 {_t10b['status']} err={_t10b.get('error')}"
assert _t10b["save_path"] == _t10_path, f"T10 FAIL: run2 must reuse the same file, got {_t10b['save_path']}"
_t10_fb2 = {tuple(k) for k in (_t10b["dataset"]["coverage"].get("fallback_tiles") or [])}
assert _t10_fail not in _t10_fb2, f"T10 FAIL: refetched key must leave fallback list (still {_t10_fb2})"
assert CALLS.get(_t10_fail, 0) > _t10_calls_before, "T10 FAIL: fallback tile was not refetched"
_t10_row2 = sqlite3.connect(_t10_path).execute(
    "SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?",
    (_t10_fail[0], _t10_fail[1], ml._xyz_to_tms_y(_t10_fail[0], _t10_fail[2])),
).fetchone()
assert bytes(_t10_row2[0]) == _t10_real, "T10 FAIL: resumed tile must be the real provider bytes"
print(f"T10 PASS: fallback key {list(_t10_fail)} recorded on outage, refetched on resume "
      f"(calls {_t10_calls_before} -> {CALLS[_t10_fail]}), file {_t10_path}")

# ---------------------------------------------------------------------------
# T11: GET list_download_jobs re-attach after refresh (org isolation +
# interrupted surfacing for jobs whose server thread is gone)
# ---------------------------------------------------------------------------
_t11_live = "job-t11live"
_t11_other = "job-t11other"
_t11_db = "job-t11dbonly"
_t11_base = {
    "org_id": "org-test", "status": "running", "save_path": "/tmp/t11.mbtiles",
    "name": "T11 Live Job", "total_tiles": 100, "completed_tiles": 40,
    "downloaded_bytes": 12345, "percent": 40.0, "elapsed_seconds": 5.0,
    "eta_seconds": 7.5, "current_zoom": 2, "min_zoom": 0, "max_zoom": 4,
    "zoom_layers": [{"z": 2, "total": 100, "completed": 40, "status": "downloading"}],
    "error": None,
}
with ml.DOWNLOAD_JOBS_LOCK:
    ml.DOWNLOAD_JOBS[_t11_live] = {"job_id": _t11_live, **_t11_base}
    ml.DOWNLOAD_JOBS[_t11_other] = {
        "job_id": _t11_other, **_t11_base, "org_id": "org-other", "name": "Other org job",
    }
_t11_state = {"job_id": _t11_db, "name": "T11 DB Only", "save_path": "/tmp/t11db.mbtiles",
              "percent": 10.0, "total_tiles": 50, "completed_tiles": 5,
              "downloaded_bytes": 999, "elapsed_seconds": 2.0, "eta_seconds": 18.0,
              "current_zoom": 1, "min_zoom": 0, "max_zoom": 4, "zoom_layers": []}
with ml.get_conn() as _c11:
    _c11.execute(
        """INSERT OR REPLACE INTO download_jobs
           (job_id, organization_id, dataset_id, job_type, status, payload_json, state_json, created_at, updated_at)
           VALUES (?, 'org-test', NULL, 'extent_download', 'running', '{}', ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')""",
        (_t11_db, json.dumps(_t11_state)),
    )
try:
    _t11_res = ml.list_download_jobs(CTX)
    _t11_by_id = {j["job_id"]: j for j in _t11_res["jobs"]}
    assert _t11_live in _t11_by_id, f"T11 FAIL: live job missing from {_list_ids(_t11_res)}"
    assert _t11_other not in _t11_by_id, "T11 FAIL: other org's job leaked into the list"
    assert _t11_db in _t11_by_id, "T11 FAIL: DB-only running job must surface after refresh"
    _t11_int = _t11_by_id[_t11_db]
    assert _t11_int["status"] == "interrupted", f"T11 FAIL: status {_t11_int['status']}"
    assert _t11_int.get("name") == "T11 DB Only", f"T11 FAIL: name {_t11_int.get('name')}"
    assert _t11_int.get("error"), "T11 FAIL: interrupted job must carry an error hint"
    assert _t11_int.get("percent") == 10.0, f"T11 FAIL: progress lost ({_t11_int.get('percent')})"
    assert _t11_by_id[_t11_live].get("name") == "T11 Live Job", "T11 FAIL: live job shape"
finally:
    with ml.DOWNLOAD_JOBS_LOCK:
        ml.DOWNLOAD_JOBS.pop(_t11_live, None)
        ml.DOWNLOAD_JOBS.pop(_t11_other, None)
    with ml.get_conn() as _c11:
        _c11.execute("DELETE FROM download_jobs WHERE job_id = ?", (_t11_db,))
print("T11 PASS: download-jobs list — live job re-attach, org isolation, interrupted surfacing with progress")

print("\nALL TESTS PASSED")
