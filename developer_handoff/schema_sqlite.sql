-- ============================================================================
-- SQLite Offline Desktop Database Schema (SRS v3.1)
-- Equivalent client-side schema with durable sync outbox & offline map cache
-- ============================================================================

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS local_session (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL,
    organization_id TEXT NOT NULL,
    device_id       TEXT NOT NULL,
    email           TEXT NOT NULL,
    permissions_json TEXT NOT NULL DEFAULT '[]',
    last_login_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS forms (
    id              TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    name            TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'published',
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS form_versions (
    id              TEXT PRIMARY KEY,
    form_id         TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    version_number  INTEGER NOT NULL,
    status          TEXT NOT NULL,
    schema_json     TEXT NOT NULL,
    published_at    TEXT,
    UNIQUE (form_id, version_number)
);

CREATE TABLE IF NOT EXISTS company_categories (
    id              TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    name            TEXT NOT NULL,
    style_config    TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS company_statuses (
    id              TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    name            TEXT NOT NULL,
    color           TEXT NOT NULL DEFAULT '#16A34A',
    position        INTEGER NOT NULL DEFAULT 0,
    is_archived     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS companies (
    id              TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    form_version_id TEXT NOT NULL REFERENCES form_versions(id),
    category_id     TEXT REFERENCES company_categories(id),
    name            TEXT,
    latitude        REAL CHECK (latitude BETWEEN -90 AND 90),
    longitude       REAL CHECK (longitude BETWEEN -180 AND 180),
    area_geojson    TEXT, -- Optional GeoJSON Polygon / MultiPolygon
    created_by      TEXT,
    modified_by     TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    deleted_at      TEXT,
    version         INTEGER NOT NULL DEFAULT 1,
    sync_status     TEXT NOT NULL DEFAULT 'synced' -- synced | pending | syncing | conflict
);

CREATE INDEX IF NOT EXISTS idx_local_companies_org ON companies(organization_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_local_companies_coords ON companies(latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_local_companies_sync ON companies(sync_status);

CREATE TABLE IF NOT EXISTS company_locations (
    id          TEXT PRIMARY KEY,
    company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    label       TEXT NOT NULL DEFAULT 'Main',
    latitude    REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude   REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    address     TEXT,
    is_primary  INTEGER NOT NULL DEFAULT 0,
    accuracy    TEXT,
    source      TEXT DEFAULT 'manual',
    created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_local_company_locations ON company_locations(company_id);

CREATE TABLE IF NOT EXISTS saved_filters (
    id              TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    name            TEXT NOT NULL,
    screen          TEXT NOT NULL DEFAULT 'companies',
    filters_json    TEXT NOT NULL DEFAULT '{}',
    created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS company_field_values (
    id          TEXT PRIMARY KEY,
    company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    field_id    TEXT NOT NULL,
    value_json  TEXT,
    updated_at  TEXT NOT NULL,
    UNIQUE (company_id, field_id)
);

CREATE INDEX IF NOT EXISTS idx_local_cfv_field ON company_field_values(field_id);

CREATE TABLE IF NOT EXISTS company_repeating_values (
    id          TEXT PRIMARY KEY,
    company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    field_id    TEXT NOT NULL,
    row_id      TEXT NOT NULL,
    row_order   INTEGER NOT NULL DEFAULT 0,
    values_json TEXT NOT NULL DEFAULT '{}',
    updated_at  TEXT NOT NULL,
    UNIQUE (company_id, field_id, row_id)
);

CREATE TABLE IF NOT EXISTS attachments (
    id              TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    company_id      TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    field_id        TEXT,
    filename        TEXT NOT NULL,
    mime_type       TEXT NOT NULL,
    byte_size       INTEGER NOT NULL,
    checksum_sha256 TEXT NOT NULL,
    local_path      TEXT NOT NULL,
    thumbnail_path  TEXT,
    description     TEXT,
    is_primary      INTEGER NOT NULL DEFAULT 0,
    sync_status     TEXT NOT NULL DEFAULT 'pending',
    created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_local_attachments_company ON attachments(company_id);

CREATE TABLE IF NOT EXISTS map_datasets (
    id              TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    name            TEXT NOT NULL,
    format          TEXT NOT NULL,
    dataset_role    TEXT NOT NULL DEFAULT 'basemap',
    bounds_json     TEXT,
    min_zoom        INTEGER NOT NULL DEFAULT 0,
    max_zoom        INTEGER NOT NULL DEFAULT 18,
    byte_size       INTEGER NOT NULL DEFAULT 0,
    local_path      TEXT NOT NULL,
    priority        INTEGER NOT NULL DEFAULT 0,
    is_enabled      INTEGER NOT NULL DEFAULT 1,
    created_at      TEXT NOT NULL
);

-- Durable Offline Synchronization Outbox
CREATE TABLE IF NOT EXISTS sync_outbox (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_id    TEXT NOT NULL UNIQUE,
    entity_type     TEXT NOT NULL, -- company | form | attachment
    entity_id       TEXT NOT NULL,
    operation_type  TEXT NOT NULL, -- create | update | delete | restore
    device_id       TEXT NOT NULL,
    base_version    INTEGER NOT NULL DEFAULT 0,
    local_version   INTEGER NOT NULL DEFAULT 1,
    form_version_id TEXT,
    changed_fields  TEXT NOT NULL, -- JSON payload
    status          TEXT NOT NULL DEFAULT 'pending', -- pending | syncing | failed | conflict
    retry_count     INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,
    created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_checkpoints (
    organization_id TEXT PRIMARY KEY,
    cursor_seq      INTEGER NOT NULL DEFAULT 0,
    last_sync_at    TEXT
);

CREATE TABLE IF NOT EXISTS local_conflicts (
    id              TEXT PRIMARY KEY,
    entity_type     TEXT NOT NULL,
    entity_id       TEXT NOT NULL,
    local_snapshot  TEXT NOT NULL,
    server_snapshot TEXT NOT NULL,
    conflicted_keys TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'open',
    created_at      TEXT NOT NULL
);
