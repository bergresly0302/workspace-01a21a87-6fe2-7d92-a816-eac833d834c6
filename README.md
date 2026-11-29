# GeoCorp GIS — Installation, Dependencies & Operation Guide

Offline-first geospatial company registry with an offline map engine: vector (GeoJSON/TopoJSON) and
raster (**MBTiles**, SQLite, Web Mercator **EPSG:3857**, **TMS** rows, PNG/JPEG) layers, tile
downloads from Google/Esri/OSM/NASA providers, MBTiles upload, and missing-tile completion.

**Components**

| Component | Stack | Default port |
| --- | --- | --- |
| `geocorp-gis/backend` | Python · FastAPI · Uvicorn · SQLite · Pillow | **8000** |
| `geocorp-gis/frontend` | TypeScript · React 19 · Vite 8 · Tailwind CSS 4 · Leaflet · lucide-react | **5173** (proxies `/api` → `127.0.0.1:8000`) |

---

## 1. Prerequisites

| Requirement | Minimum | Verified on |
| --- | --- | --- |
| Python | **3.10+** (uses `X \| Y` type syntax) | 3.11.2 |
| Node.js | **20.19+ or 22 LTS** (Vite 8 requirement) | v22.22.3 |
| npm | 10+ | 10.9.8 |
| Disk | ~1 GB for the app + space for `.mbtiles` downloads (check free space before large zoom levels) |
| Network | Outbound HTTPS to the tile providers you use (Google `mt0–mt3.google.com`, Esri, OSM, NASA GIBS, AWS Terrarium…) for **downloading**; the app itself runs fully offline otherwise |

Check your versions:

```bash
python3 --version      # needs 3.10+
node --version         # needs 20.19+ or 22+
npm --version
```

---

## 2. Backend installation (FastAPI)

```bash
cd geocorp-gis/backend

# Create and activate a virtual environment (recommended; required on Debian/Ubuntu 22.04+)
python3 -m venv .venv
source .venv/bin/activate          # Windows CMD: .venv\Scripts\activate.bat · PowerShell: .venv\Scripts\Activate.ps1

# Install Python dependencies
pip install --upgrade pip
pip install -r requirements.txt
```

**`requirements.txt` (all backend dependencies):**

```
fastapi>=0.115.0
uvicorn[standard]>=0.32.0
python-multipart>=0.0.12        # multipart uploads (MBTiles/GeoJSON import)
pillow>=10.4.0                  # tile image decode/re-encode (PNG/JPEG)
pydantic>=2.9.0                 # request validation
```

> If `pip install` fails with *“externally-managed-environment” (PEP 668)* you skipped the venv —
> activate `.venv` first (or use `pip install --break-system-packages` at your own risk).

### Run the backend

```bash
# with the venv active, from geocorp-gis/backend/:
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Windows CMD (venv activated via `.venv\Scripts\activate.bat`): `python -m uvicorn app.main:app --host 0.0.0.0 --port 8000`
— `python -m uvicorn` works even if `Scripts\` is not on PATH; `--reload` auto-restarts on code changes.

**Verify:**

```bash
curl http://127.0.0.1:8000/health          # {"status":"ok",...}
open http://127.0.0.1:8000/docs            # Swagger UI — all API endpoints
```

### Backend environment variables (optional)

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEOCORP_DB_PATH` | `geocorp-gis/backend/app.db` | SQLite database location (schema + seed data are created automatically on first boot; seeding is idempotent) |
| `JWT_SECRET` | `geocorp-dev-secret-change-in-prod` | Token signing key — **set this in production** |

Example:

```bash
GEOCORP_DB_PATH=/var/lib/geocorp/app.db JWT_SECRET="change-me" uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### Save location for generated files (.mbtiles / .zip / .geojson)

* Default: `/home/user/geocorp-gis/downloads`
* Change it in the UI (**Map Layers → Single Save Path → Apply**) or via API:

```bash
curl -X PUT http://127.0.0.1:8000/api/v1/map-datasets/save-path \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{"save_dir":"/absolute/path/to/downloads"}'
```

* Persisted in `geocorp-gis/backend/save_path_config.json` (git-ignored runtime file).

---

## 3. Frontend installation (React + Vite)

```bash
cd geocorp-gis/frontend

# Install Node dependencies (creates node_modules/)
npm install

# Start the dev server (hot reload)
npm run dev
```

**Open http://localhost:5173** — the dev server binds `0.0.0.0:5173` and proxies all `/api/*`
requests to `http://127.0.0.1:8000` (see `vite.config.ts`). The backend must be running.

If your backend runs on another host/port, edit the proxy target:

```ts
// geocorp-gis/frontend/vite.config.ts
proxy: { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true } }
```

### Frontend npm scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with HMR on port 5173 |
| `npm run build` | Production build → `geocorp-gis/frontend/dist/` |
| `npm run preview` | Serve the production build locally |

### Frontend dependencies (package.json)

* **runtime:** `react@19`, `react-dom@19`, `leaflet@1.9`, `@types/leaflet`, `lucide-react@1`
* **dev:** `vite@8`, `@vitejs/plugin-react`, `typescript@7`, `tailwindcss@4`, `@tailwindcss/vite`, `@types/react`, `@types/react-dom`

---

## 4. Production deployment

```bash
# 1) Backend
cd geocorp-gis/backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
JWT_SECRET="<strong-secret>" uvicorn app.main:app --host 0.0.0.0 --port 8000

# 2) Frontend static build
cd ../frontend
npm install
npm run build                 # → dist/
npm run preview               # or serve dist/ behind nginx/Caddy,
                              # proxying /api → 127.0.0.1:8000
```

Reverse-proxy sketch (nginx):

```nginx
location /api/ { proxy_pass http://127.0.0.1:8000; proxy_set_header Host $host; }
location /     { root /var/www/geocorp/dist; try_files $uri /index.html; }
```

---

## 5. Sign-in accounts (seeded on first boot)

| Email | Password | Role |
| --- | --- | --- |
| `admin@geocorp.io` | `admin123` | Administrator (all permissions incl. `maps.*`) |
| `editor@geocorp.io` | `editor123` | Editor |
| `viewer@geocorp.io` | `viewer123` | Viewer (read-only) |
| `admin@metro.bg` | `metro123` | Admin of the second organization |

> Change/remove these before any real deployment. Login: `POST /api/v1/auth/login`
> `{"email":"admin@geocorp.io","password":"admin123"}` → returns `token` (Bearer or `X-Auth-Token`).

---

## 6. Running tests

> **Python development tools** (ruff, mypy, coverage, pre-commit, debugging, IPython,
> SQLite/MBTiles inspection, API testing, CI gate): see **[PYTHON_DEV_TOOLS.md](PYTHON_DEV_TOOLS.md)**
> — dev dependencies install with `pip install -r geocorp-gis/backend/requirements-dev.txt`.


```bash
cd geocorp-gis/backend
# (venv with requirements installed)
python tests/test_tile_repair.py
```

* Fully offline — network calls are mocked; uses a temp DB (`/tmp/geotest`) and a temp save-path
  config, so it never touches your `app.db` or download settings.
* Covers: retry/backoff + Google `mt0–mt3` host rotation, download repair phase,
  `complete-mbtiles` gap filling, idempotency, image re-encode, exact-filename resolution,
  dedicated download + resume, Google layer selection, per-zoom selection (9 test cases).

---

## 7. Operation instructions

### 7.1 Start everything (development)

```bash
# Terminal 1 — backend
cd geocorp-gis/backend && source .venv/bin/activate
uvicorn app.main:app --host 0.0.0.0 --port 8000

# Terminal 2 — frontend
cd geocorp-gis/frontend
npm run dev
```

Open **http://localhost:5173**, sign in as `admin@geocorp.io` / `admin123`, then open **Map Layers**.

### 7.2 Concepts (as shown in the UI)

* **Layers** — kinds of information on the map: satellite imagery, street/road maps, terrain,
  boundaries, buildings, bathymetry. Choose the source (provider) per layer.
* **Tiles** — small square image segments combined into a complete map; each zoom level doubles
  tiles per axis (global pyramid):

  | Zoom | Tiles across | Total tiles (world) |
  | --- | --- | --- |
  | 0 | 1 | 1 |
  | 1 | 2 | 4 |
  | 2 | 4 | 16 |
  | 3 | 8 | 64 |
  | 4 | 16 | 256 |
  | 5 | 32 | 1,024 |
  | 10 | 1,024 | 1,048,576 |
  | 15 | 32,768 | 1,073,741,824 |
  | 18 | 262,144 | 68,719,476,736 |
  | 20 | 1,048,576 | 1,099,511,627,776 |

  For a *specified area* the count is far smaller — the download tab shows a **live estimate**
  (tile count + ~size) for your bounds/zoom before you start.

* **MBTiles format** — a SQLite file with `metadata` + `tiles` tables, Web Mercator **EPSG:3857**,
  **TMS** row ordering (`tms_y = 2^z − 1 − xyz_y`), PNG or JPEG images.

### 7.3 Dedicated download → pick a Google layer, exact file per selection

1. **Map Layers → Download Map & Extent** tab.
2. Set the **geographic extent**: type W/S/E/N, use presets (New York, Europe, country lookup),
   paste a Google Maps coordinate, or **Draw / Pick on Map**; optionally paste a GeoJSON boundary.
3. Set **Minimum/Maximum Zoom** (0–22). Read the live estimate in the green panel —
   lower Max Zoom if the tile count warning appears.
   * **Per-zoom tile selection:** below the zoom inputs, tap any `zN` chip to **exclude that
     level** from the download (chips show each level's tile count; use *All levels* / *None*).
     The estimate, download, resume and *Complete Missing Tiles* all honor the selection —
     excluded levels are never fetched.
   * **Outline on the map:** the active extent is drawn live on the Map tab — a dashed
     emerald rectangle for typed bounds, or the actual polygon when you draw/paste a boundary.
     Use **Draw / Pick on Map** to click vertices (3+ = polygon, fewer = viewport), then click
     the green **“Save outline to download form”** button — it appears **twice** while drawing:
     in the top toolbar *and* as a large floating button at the bottom-center of the map (both
     do the same thing: apply the extent to the download form, draw the outline, and return to
     the Layers tab). The outline stays visible until you change the extent or hit **Clear**.
   * **Zoom validation & large zooms:** typing a value outside **0–22** auto-clamps it on blur
     (e.g. 30 → 22) with a blue note explaining the tile-pyramid limit; a red box appears while
     the range is mid-edit invalid (Minimum > Maximum). The **Download button stays active**
     for any valid range — if the estimate exceeds free disk you get an explicit confirm dialog
     (size vs. free space) instead of a greyed-out button, and the server still refuses
     genuinely oversized downloads with a clear 507 error. Per-provider native caps:
     Google z22 · Esri/OSM z19 · terrain z15.
4. In the green *Dedicated Download* panel, **choose the Google layer** and click **Download**:

   | Google layer | Tile source | Exact output file (no suffix) | Format |
   | --- | --- | --- | --- |
   | **Satellite Imagery** (default) | `lyrs=s` | `<save_dir>/02_Satellite_Imagery.mbtiles` | JPEG |
   | **Roads and Streets** | `lyrs=m` | `<save_dir>/02_Roads_Streets.mbtiles` | PNG |
   | **Hybrid (Satellite + Labels)** | `lyrs=y` | `<save_dir>/02_Hybrid_Imagery.mbtiles` | PNG |

   * EPSG:3857 · TMS row order for all three; each selection keeps its **own file and dataset
     record** — they never mix tiles.
   * The general provider dropdown (Google Maps — Satellite / Roads and Streets / Hybrid)
     works the same way for the regular *Download Extent* button.
5. Watch the **progress banner**: percent, tiles, bytes, ETA, current zoom — with
   **Pause / Resume / Cancel** buttons.
6. When finished, the layer appears under **Active Layers**; download it or **Display on Map**.

**Resume / completeness**

* Re-running the dedicated button opens the **same file**, skips tiles already present and
  downloads only the gaps (the dataset record is updated, not duplicated).
* Downloads retry each tile with exponential backoff and rotate Google hosts (`mt0–mt3`);
  failures get up to 3 extra repair rounds before anything is reported.

**Download performance (accuracy unchanged)**

The fetch pipeline is optimized without altering what is downloaded or how it is stored:

* **Parallel fetches** — one thread pool for the whole job (default **16 workers**,
  tune with `GEOCORP_DOWNLOAD_WORKERS=24`), same chunked pause/cancel behavior.
* **Keep-alive TLS** — one pooled HTTPS connection per (thread, host) instead of a new
  TLS handshake per tile; stale connections are retried on a fresh one, then fall back
  to plain `urllib`.
* **No-op re-encodes skipped** — tiles already in the target format/mode are stored
  **byte-identical** to the provider payload (measured **~15× faster** per tile than
  re-encoding, and avoids a lossy JPEG→JPEG generation); real format conversions still
  run — now inside the worker threads instead of the single writer thread.
* **Throttled progress callbacks** (10 Hz) reduce lock contention; the UI polls anyway.

Integrity is untouched: same tile URLs, validation, retry/backoff, host rotation,
3 repair rounds, MBTiles schema (EPSG:3857 · TMS), coverage statistics and
pause/resume/cancel semantics — all covered by the 9-case test suite.
* If tiles are still missing, the layer shows an amber **“N missing”** badge — click
  **`Complete Missing Tiles`** on that layer to fill them (also a progress job).
* “Native Resolution Only” (checkbox) keeps real provider tiles only — no upscaled/placeholder
  substitutes; with it off, the last-resort fill uses parent-tile upscales or procedural placeholders.

### 7.4 Upload an existing `.mbtiles`

1. **Map Layers → Import Vector / MBTiles** tab.
2. Click the special button **`Upload .mbtiles File (MBTiles Special Button)`** (or use the general
   dropzone). Accepts `.mbtiles` (EPSG:3857 TMS raster or vector PBF/MVT); satellite/terrain
   classification is auto-detected from the filename when left on “Custom”.
3. On success you get tile count, format, CRS, and the server save path; the layer is registered
   and viewable on the map.
4. Use **`Complete Missing Tiles`** on the imported layer to verify its pyramid against its
   bounds/zoom metadata and download anything absent (defaults to Google Satellite when the file
   carries no provider; pass `"provider"` in the API to override).

### 7.5 Other download modes

* **Generate & Save Offline MBTiles Layer** — generic extent download with any provider
  (Google Satellite/Roadmap/Terrain/Hybrid, Esri, OSM, OpenTopoMap, NASA GIBS, AWS Terrarium,
  USGS 3DEP, custom `{z}/{x}/{y}` URL…), incremental update of an existing layer, PNG/JPEG choice.
* **Generate 7-Layer Offline Suite** — bathymetry + satellite + terrain MBTiles plus
  boundaries/admin/roads/places GeoJSON & TopoJSON in one job.
* **Download Full Bundle / Complete Map (.zip)** — one-click package with MBTiles, terrain JSON/CSV,
  and stitched imagery.
* **Store Offline in Browser** — caches tiles into IndexedDB for offline viewing (≤5,000 tiles auto).

### 7.6 Useful API calls (curl)

```bash
# Login
TOKEN=$(curl -s -X POST http://127.0.0.1:8000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@geocorp.io","password":"admin123"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')

# Dedicated download job (exact filename)
curl -s -X POST http://127.0.0.1:8000/api/v1/map-datasets/download-jobs \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"02_Satellite_Imagery","provider":"google_satellite","layer_content":"satellite",
       "west":-0.05,"south":51.45,"east":0.05,"north":51.52,"min_zoom":0,"max_zoom":15,
       "tile_format":"jpg","native_only":true,"exact_filename":true}'

# Poll the job (replace JOB_ID)
curl -s http://127.0.0.1:8000/api/v1/map-datasets/download-jobs/JOB_ID -H "Authorization: Bearer $TOKEN"

# Pause / Resume / Cancel
curl -X POST .../download-jobs/JOB_ID/pause   -H "Authorization: Bearer $TOKEN"
curl -X POST .../download-jobs/JOB_ID/resume  -H "Authorization: Bearer $TOKEN"
curl -X POST .../download-jobs/JOB_ID/cancel  -H "Authorization: Bearer $TOKEN"

# Fill gaps in an existing layer
curl -s -X POST http://127.0.0.1:8000/api/v1/map-datasets/complete-mbtiles \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"dataset_id":"ds-...","provider":"google_satellite"}'

# List layers / upload MBTiles
curl -s http://127.0.0.1:8000/api/v1/map-datasets -H "Authorization: Bearer $TOKEN"
curl -X POST http://127.0.0.1:8000/api/v1/map-datasets/import \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@/path/to/02_Satellite_Imagery.mbtiles" -F "name=02_Satellite_Imagery" -F "layer_content=satellite"
```

### 7.7 Key endpoints

| Method & path | Purpose |
| --- | --- |
| `POST /api/v1/auth/login` | Sign in → token |
| `GET /api/v1/map-datasets` | List layers |
| `POST /api/v1/map-datasets/download-jobs` | Start extent download (supports `exact_filename`) |
| `GET /api/v1/map-datasets/download-jobs/{id}` | Progress / result (`pause`,`resume`,`cancel` on POST) |
| `POST /api/v1/map-datasets/complete-mbtiles` | Verify & download all missing tiles |
| `POST /api/v1/map-datasets/import` | Upload `.mbtiles` / GeoJSON / etc. |
| `POST /api/v1/map-datasets/generate-hybrid-suite` | 7-layer suite |
| `POST /api/v1/map-datasets/extent-estimate` | Tile-count/size estimate for bounds+zoom |
| `GET /api/v1/map-datasets/{id}/tiles/{z}/{x}/{y}` | Serve a tile (XYZ→TMS) |
| `GET /api/v1/map-datasets/{id}/download` | Download the `.mbtiles` file |
| `GET /health`, `GET /docs` | Health check, interactive API docs |

---

## 8. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `pip` errors: *externally-managed-environment* | Activate the venv (`.venv/bin/activate`) — see §2 |
| Windows: `[SSL: CERTIFICATE_VERIFY_FAILED] certificate is not yet valid` | Your **system clock is wrong** (set in the past). Settings ▸ Time & Language ▸ Date & time ▸ *Set time automatically* ▸ **Sync now**, verify with `date`, then retry `python -m pip install --upgrade pip`. Only if a corporate proxy/AV inspects TLS: add `--trusted-host pypi.org --trusted-host files.pythonhosted.org` (last resort — disables cert verification for that install) |
| Windows: `'uvicorn' is not recognized as an internal or external command` | The venv is not active (packages never installed) or PATH misses it. In **CMD** run `.venv\Scripts\activate.bat` (note: `Activate.ps1` is PowerShell-only and does **nothing useful in cmd.exe**); then run `python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload` — the `python -m` form never depends on PATH |
| Windows: pip installed into global Python, not the venv | After `activate.bat`, check `where python` — it must print `...\geocorp-gis\backend\.venv\Scripts\python.exe`. Reinstall with the venv active: `pip install -r requirements.txt` |
| `npm error EBADENGINE` / Vite won't start | Node too old — install Node 20.19+ or 22 LTS |
| Windows: `'npm' is not recognized` (or `node`) | Node.js is not installed — `winget install OpenJS.NodeJS.LTS` or the .msi from https://nodejs.org (LTS), then **close and reopen the terminal** so PATH updates, verify `node -v` ≥ 20.19 / 22.x and `npm -v`. npm ships with Node — there is no separate npm install |
| Frontend `502/ERR_CONNECTION` on API calls | Backend not running on `127.0.0.1:8000`, or proxy target in `vite.config.ts` differs |
| Port already in use | Backend: `uvicorn ... --port 8001` + update vite proxy · Frontend: `npm run dev -- --port 5174` |
| `401 Invalid or expired token` | Log in again (tokens last 12 h) or set `JWT_SECRET` consistently across restarts |
| Downloads finish with **missing tiles** / placeholders | The sandbox/host cannot reach the tile provider (e.g. `mt*.google.com` blocked), rate-limiting, or provider outage — check outbound HTTPS, then click **Complete Missing Tiles**; watch the `missing_tiles` / `repaired_tiles` stats |
| `507 Insufficient disk space` | Free disk or lower Max Zoom (estimates use ~14 KB/tile) |
| Import says *Invalid MBTiles* | File must be a SQLite DB with `metadata` + `tiles` tables; vector (`format=pbf/mvt`) files are not covered by *Complete Missing Tiles* |
| Google usage concerns | Google tile URLs are subject to Google Maps Platform licensing & Terms — visible in the UI notice; use Esri/OSM/NASA/custom XYZ providers where required |

---

## 9. Repository layout

```
.
├── README.md                     # this guide
├── .gitignore
├── developer_handoff/            # schemas, OpenAPI contract, shared types, field registry
└── geocorp-gis/
    ├── backend/
    │   ├── app/                  # FastAPI app (main, auth, db, routers, map_layers, providers, data_engine)
    │   ├── app.db                # SQLite database (auto-seeded on first boot)
    │   ├── save_path_config.json # runtime: download save directory (git-ignored)
    │   ├── requirements.txt
    │   └── tests/test_tile_repair.py
    ├── downloads/                # generated/imported .mbtiles land here (default save dir may differ)
    └── frontend/
        ├── src/                  # React app (App, pages, components, lib, types)
        ├── vite.config.ts        # dev server + /api proxy
        └── package.json
```
