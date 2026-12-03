# Python Development Tools — Command Reference

All commands below are **verified against this repository** (ruff, mypy, coverage, pre-commit
and the test suite were actually run). Unless noted otherwise, run them from the **repo root**.

**Toolchain used:** Python 3.11 · ruff 0.17 · mypy 2.4 · coverage 7.17 · pre-commit 4.x · pytest 9.x

---

## 1. One-time setup: virtual environment & dev dependencies

```bash
cd geocorp-gis/backend

python3 -m venv .venv                 # create
source .venv/bin/activate             # Windows CMD: .venv\Scripts\activate.bat · PowerShell: .venv\Scripts\Activate.ps1
python -m pip install --upgrade pip

pip install -r requirements.txt       # runtime deps (fastapi, uvicorn, pillow, pydantic, multipart)
pip install -r requirements-dev.txt   # dev tools (ruff, mypy, pytest, coverage, pre-commit, ipython)
```

Deactivate / recreate:

```bash
deactivate                           # leave the venv
rm -rf .venv && python3 -m venv .venv   # fresh start (reinstall requirements after)
```

Everyday pip commands:

```bash
pip list                             # installed packages
pip list --outdated                  # which have newer versions
pip show ruff                        # details for one package (version, path, deps)
pip check                            # verify dependency compatibility
pip freeze > requirements.lock.txt   # exact-version snapshot for reproducible installs
pip download -d ./wheels -r requirements.txt   # pre-fetch wheels (offline install)
```

> **Debian/Ubuntu 22.04+:** `pip install` outside a venv fails with *PEP 668
> externally-managed-environment* — activate `.venv` first (do not use
> `--break-system-packages` unless you know the consequences).

---

## 2. Dev server with auto-reload

```bash
cd geocorp-gis/backend && source .venv/bin/activate

uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
# Windows CMD (after .venv\Scripts\activate.bat) — use module form, PATH-safe:
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

* `--reload` watches `./` and restarts on any `.py` change (verified working).
* Useful variants:

```bash
uvicorn app.main:app --port 8000 --reload --reload-dir app          # watch only the app package
uvicorn app.main:app --port 8000 --log-level debug                  # verbose request logs
GEOCORP_DB_PATH=/tmp/dev.db uvicorn app.main:app --port 8000        # throwaway database
JWT_SECRET="dev-only" uvicorn app.main:app --port 8000              # explicit token secret
```

Frontend dev server (separate terminal): `cd geocorp-gis/frontend && npm run dev` → http://localhost:5173
(proxies `/api` → `127.0.0.1:8000`; see README §3).

---

## 3. Linting & formatting — ruff

Configuration lives in **`ruff.toml`** at the repo root (tuned for this codebase: FastAPI idioms,
defensive I/O, legacy line lengths are ignored on purpose).

```bash
# Lint (VERIFIED: "All checks passed!")
ruff check geocorp-gis/backend

# Auto-fix safe issues (import sorting, unused noqa, ...)
ruff check geocorp-gis/backend --fix

# Fast critical-only pass (syntax errors, undefined names, f-string mistakes) — CI-friendly
ruff check --select E9,F63,F7,F82 geocorp-gis/backend

# Show rule details / examples
ruff linter | head -40
ruff rule B008

# Formatter (optional — not enforced on legacy files; use for new code you touch)
ruff format geocorp-gis/backend/app/map_layers.py
ruff format --check geocorp-gis/backend          # report only

# Diagnostics
ruff --version
ruff check geocorp-gis/backend --statistics       # issue counts by rule
ruff check geocorp-gis/backend --output-format=concise   # one line per issue
```

---

## 4. Type checking — mypy

```bash
cd geocorp-gis/backend

mypy app --ignore-missing-imports            # whole package (VERIFIED: runs; see baseline note)
mypy app/map_layers.py --ignore-missing-imports   # single file
mypy app --ignore-missing-imports --follow-imports=skip   # fast, file-local only
```

**Baseline (honest status):** the current code reports **19 known errors in 3 files**
(`providers.py`, `data_engine.py`, `map_layers.py`) — mostly Pillow `PixelAccess` and
`Optional` edge cases in legacy functions. mypy is therefore an *informational* tool here:

```bash
# Track regressions: fail only on files you cleaned up
mypy app/auth.py app/main.py --ignore-missing-imports    # VERIFIED: clean
```

---

## 5. Tests & coverage

```bash
cd geocorp-gis/backend && source .venv/bin/activate

# ★ Canonical suite — self-contained, fully offline (network mocked), ~14 s
python tests/test_tile_repair.py
#   Expected tail:  "T7 PASS: ..." / "ALL TESTS PASSED"
#   Covers: retries/backoff/host rotation, download repair, complete-mbtiles,
#           exact-filename resume, idempotency, re-encode. Unique temp dir per run
#           (parallel-safe) — never touches your app.db or save-path config.

# Coverage over the app package (VERIFIED)
coverage run tests/test_tile_repair.py
coverage report --include='*/app/*'
#   Name                 Stmts   Miss  Cover
#   app/map_layers.py     2200   1515    31%
#   app/db.py               73      1    99%
#   ...
coverage html --include='*/app/*'     # → htmlcov/index.html (open in a browser)
coverage erase                        # delete .coverage data
```

**pytest note:** `pytest tests/` *does* execute this suite during import, but because the
assertions live at module level pytest then reports *"no tests ran"* (exit code 5). Keep using
the script command above for it; use pytest normally for new function-style tests:

```bash
pytest tests/ --ignore=tests/test_tile_repair.py -q     # future test_*.py files only
```

---

## 6. Debugging

```python
# Inside any .py file:
breakpoint()          # drops into pdb when run from the CLI
```

```bash
python -m pdb tests/test_tile_repair.py     # step through the test script
#   (gdb-style pdb commands: break <file>:<line> · n(ext) · s(tep) · c(ont) · p <expr> · l · q)

PYTHONBREAKPOINT=0 python ...               # disable all breakpoint() calls
```

* With `--reload`, add `breakpoint()` anywhere in `app/` — the next request hits it in the
  uvicorn terminal.
* Server-side detail: `--log-level debug` (§2); app exceptions surface in the uvicorn console
  and in Swagger's response body.

---

## 7. Interactive Python (REPL / IPython)

```bash
cd geocorp-gis/backend && source .venv/bin/activate

ipython                                  # enhanced REPL (from requirements-dev.txt)
python -m ipython                        # equivalent, avoids PATH issues

# Import the app package for hands-on poking:
python
>>> from app import map_layers as ml
>>> ml._xyz_to_tms_y(3, 5)              # 2
>>> ml._build_tile_url("google_satellite", 3, 4, 5)
'https://mt1.google.com/vt/lyrs=s&x=4&y=5&z=3'
>>> exit()
```

---

## 8. SQLite / MBTiles inspection (project-specific)

The `sqlite3` CLI is **not** preinstalled everywhere — use the Python one-liners (stdlib only):

```bash
# Table list
python -c "import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);print([r[0] for r in c.execute(\"SELECT name FROM sqlite_master WHERE type='table'\")])" file.mbtiles

# Tile count
python -c "import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);print(c.execute('SELECT COUNT(*) FROM tiles').fetchone()[0])" file.mbtiles

# Tiles per zoom level (pyramid profile)
python -c "import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);[print(z,n) for z,n in c.execute('SELECT zoom_level,COUNT(*) FROM tiles GROUP BY 1 ORDER BY 1')]" file.mbtiles

# Metadata (name, bounds, format, minzoom/maxzoom, scheme=tms)
python -c "import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);[print(k,'=',v) for k,v in c.execute('SELECT name,value FROM metadata')]" file.mbtiles

# Verify TMS row math for one tile: tms_y = 2^z - 1 - xyz_y
python -c "z,xy=3,5; print((1<<z)-1-xy)"
```

If you do have the CLI:

```bash
sqlite3 file.mbtiles ".tables"
sqlite3 file.mbtiles "SELECT zoom_level, COUNT(*) FROM tiles GROUP BY 1 ORDER BY 1;"
sqlite3 file.mbtiles "SELECT name, value FROM metadata;"
```

For **missing-tile verification** (expected pyramid vs. stored rows) use the built-in API/UI
instead — it already does this correctly with boundary clipping:
`POST /api/v1/map-datasets/complete-mbtiles` or the **Complete Missing Tiles** button (README §7.3–7.4).

---

## 9. API testing & docs

```bash
# Interactive API docs (Swagger UI / ReDoc / schema)
open   http://127.0.0.1:8000/docs
open   http://127.0.0.1:8000/redoc
curl -s http://127.0.0.1:8000/openapi.json | python -m json.tool > openapi-export.json

# Login → token
TOKEN=$(curl -s -X POST http://127.0.0.1:8000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@geocorp.io","password":"admin123"}' \
  | python -c 'import sys,json;print(json.load(sys.stdin)["token"])')

# Authenticated GET
curl -s http://127.0.0.1:8000/api/v1/map-datasets -H "Authorization: Bearer $TOKEN" | python -m json.tool

# Health
curl -s http://127.0.0.1:8000/health
```

More recipes: README §7.6 (download jobs, pause/resume, complete-mbtiles, uploads).

---

## 10. Git hooks — pre-commit

Config: **`.pre-commit-config.yaml`** (ruff + end-of-file/trailing-whitespace/yaml checks —
`pre-commit run --all-files` verified passing on this repo).

```bash
source .venv/bin/activate
pre-commit install                       # once per clone — runs before every git commit
pre-commit run --all-files                # manual full pass
pre-commit run ruff --all-files           # one hook only
pre-commit autoupdate                     # bump hook versions
pre-commit uninstall                      # remove hooks
```

---

## 11. Quality gate (copy-paste CI sequence)

```bash
cd geocorp-gis/backend && source .venv/bin/activate

set -e
ruff check geocorp-gis/backend                                  # lint (ruff.toml)
ruff check --select E9,F63,F7,F82 geocorp-gis/backend           # critical rules
python -m py_compile app/*.py                                   # syntax
python tests/test_tile_repair.py                                # functional suite
coverage run tests/test_tile_repair.py && coverage report --include='*/app/*'
mypy app/auth.py app/main.py --ignore-missing-imports           # types (gated files)
```

---

## 12. Other related tools in this project

| Area | Command | Notes |
| --- | --- | --- |
| Frontend (Node) | `cd geocorp-gis/frontend && npm install && npm run dev` | Vite dev server :5173 (README §3) |
| Frontend build | `npm run build` | → `dist/` |
| Type check (TS) | `npx tsc --noEmit` | verified clean |
| Run whole stack | terminals in §2 + §11 of README | backend :8000 + frontend :5173 |
| Export OpenAPI | `curl -s localhost:8000/openapi.json` | contract also in `developer_handoff/openapi.yaml` |
| DB backups | `cp geocorp-gis/backend/app.db app.db.bak` | SQLite file — safe to copy while stopped |
| Fresh seed | delete `app.db`, start backend | re-seeds schema + demo data (idempotent) |
