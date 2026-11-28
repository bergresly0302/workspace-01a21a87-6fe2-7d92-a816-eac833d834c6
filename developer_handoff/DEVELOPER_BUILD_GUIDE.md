# Developer Build Guide & Monorepo Blueprint

This guide accompanies `Offline_Company_Mapping_Specifications.md` / `.docx` and gives the engineering team everything needed to start building immediately.

---

## 1. Included Developer Artifacts (`/home/user/developer_handoff/`)

| File | Purpose |
| :--- | :--- |
| `field_types_registry.json` | Machine-readable definition of all **60 field types** across **9 categories**, with storage types, default configs, and uniqueness flags |
| `shared_types.ts` | Shared TypeScript interfaces for Desktop (Tauri), Web (PWA), Form Builder, Conditional Rules, Sync Outbox, and API Errors |
| `schema_postgres.sql` | Production-ready **PostgreSQL + PostGIS** DDL covering all 5 table groups (A–E) plus all 23 seeded permission codes |
| `schema_sqlite.sql` | Matching **SQLite** offline database DDL with WAL mode, durable `sync_outbox`, `sync_checkpoints`, and `local_conflicts` |
| `openapi.yaml` | Complete **OpenAPI 3.0.3** contract for `/api/v1` |

---

## 2. Recommended Monorepo Structure

```text
offline-company-map/
├── apps/
│   ├── desktop/                  # Tauri + React + TypeScript
│   │   ├── src-tauri/            # Rust native commands (SQLite, local MBTiles/GeoPackage server, file I/O)
│   │   └── src/                  # Imports shared UI + storage adapter (SQLite)
│   ├── web/                      # React + TypeScript PWA (Vite + Workbox service worker)
│   │   └── src/                  # Imports shared UI + storage adapter (IndexedDB)
│   └── backend/                  # Python + FastAPI
│       ├── alembic/              # Migrations 001–015
│       ├── app/
│       │   ├── api/v1/           # Auth, Orgs, Forms, Companies, Settings, Import/Export, Sync
│       │   ├── core/             # RBAC, field-level permissions, config, audit logger
│       │   ├── engines/          # Safe formula evaluator, conditional logic, import mapper
│       │   └── models/           # SQLAlchemy + GeoAlchemy2 models
│       └── tests/
├── packages/
│   ├── shared-types/             # shared_types.ts + field_types_registry.json
│   ├── form-engine/              # 60-field renderer, JSON Schema validator, safe formula & rule evaluator
│   ├── map-engine/               # MapLibre GL JS wrapper, clustering, wheel/pan/rotate/scale/compass/coords
│   └── sync-engine/              # Outbox queue, cursor sync client, conflict merge diff engine
└── docs/
    └── Offline_Company_Mapping_Specifications.md
```

---

## 3. Critical Implementation Notes for Developers

1. **Storage Adapter Pattern (Desktop vs. Web):** Build a single `LocalRepository` TypeScript interface in `packages/sync-engine` with two implementations:
   - `SqliteRepository` (Tauri Rust bridge to `schema_sqlite.sql`).
   - `IndexedDbRepository` (Dexie/idb wrapper in PWA with `navigator.storage.persist()` quota check).
2. **Offline Map Tile Serving:**
   - On Desktop (Tauri), expose a local protocol/handler (e.g., `mbtiles://` or local `127.0.0.1` tile handler) to stream `.mbtiles` / `.pmtiles` / `.gpkg` tiles directly into MapLibre GL JS offline.
   - On Web (PWA), use `pmtiles` range-reads from Cache Storage / IndexedDB or cached vector tile bundles.
3. **Safe Formula & Conditional Logic Sandbox:**
   - Never use `eval()`, `new Function()`, or Python `eval()`. Implement an AST-based restricted expression evaluator (e.g., `jsep` / custom recursive-descent parser in TS + matching AST evaluator in Python) supporting arithmetic, comparisons, boolean logic, and circular-dependency detection (topological sort).
4. **Auto-Increment & Offline Collisions:**
   - For field #43 (`auto_increment`), generate a provisional offline prefix (e.g., `LOCAL-<deviceShort>-0001`) and finalize canonical sequence numbers on server sync if strict global sequentiality is required.
5. **Password & Sensitive Fields (#8):**
   - Hash/encrypt `password` field values, mask UI input (`••••`), enforce field-level permissions (`can_view`/`can_edit`), and omit from plain CSV/XLSX/JSON exports unless explicitly authorized by organization security policy.
6. **Geographical Area / Polygon (#60):**
   - Validate closed non-self-intersecting WGS84 rings, store in `companies.area_geometry` (`MULTIPOLYGON, 4326`), and render as a dedicated MapLibre GeoJSON fill/outline layer alongside company point markers.
