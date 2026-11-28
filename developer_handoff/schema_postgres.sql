-- ============================================================================
-- PostgreSQL + PostGIS Central Database Schema (SRS v3.1)
-- Covers Migrations 001 through 015 across Table Groups A-E
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- ----------------------------------------------------------------------------
-- Group A: Organization, Users, Roles & Permissions
-- ----------------------------------------------------------------------------
CREATE TABLE organizations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(255) NOT NULL,
    slug        VARCHAR(150) NOT NULL UNIQUE,
    settings    JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           VARCHAR(255) NOT NULL UNIQUE,
    full_name       VARCHAR(255),
    password_hash   TEXT NOT NULL,
    mfa_enabled     BOOLEAN NOT NULL DEFAULT FALSE,
    status          VARCHAR(32) NOT NULL DEFAULT 'active',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE organization_members (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status          VARCHAR(32) NOT NULL DEFAULT 'active',
    joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, user_id)
);

CREATE TABLE roles (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    name            VARCHAR(100) NOT NULL,
    description     TEXT,
    is_system       BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (organization_id, name)
);

CREATE TABLE permissions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code        VARCHAR(100) NOT NULL UNIQUE,
    description TEXT
);

CREATE TABLE role_permissions (
    role_id       UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE user_roles (
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id         UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id, organization_id)
);

CREATE TABLE user_permission_overrides (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission_id   UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    allowed         BOOLEAN NOT NULL,
    UNIQUE (organization_id, user_id, permission_id)
);

-- ----------------------------------------------------------------------------
-- Group B: Dynamic Form Builder Tables
-- ----------------------------------------------------------------------------
CREATE TABLE forms (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    status          VARCHAR(32) NOT NULL DEFAULT 'draft', -- draft | published | archived
    created_by      UUID REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE form_versions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    form_id         UUID NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    version_number  INTEGER NOT NULL,
    status          VARCHAR(32) NOT NULL DEFAULT 'draft', -- draft | published | archived
    schema_json     JSONB NOT NULL DEFAULT '{}',
    published_by    UUID REFERENCES users(id),
    published_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (form_id, version_number)
);

CREATE TABLE form_sections (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    form_version_id UUID NOT NULL REFERENCES form_versions(id) ON DELETE CASCADE,
    name            VARCHAR(255) NOT NULL,
    position        INTEGER NOT NULL DEFAULT 0,
    is_collapsible  BOOLEAN NOT NULL DEFAULT TRUE,
    is_collapsed    BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE form_fields (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    form_version_id UUID NOT NULL REFERENCES form_versions(id) ON DELETE CASCADE,
    section_id      UUID REFERENCES form_sections(id) ON DELETE SET NULL,
    field_key       VARCHAR(150) NOT NULL,
    label           VARCHAR(255) NOT NULL,
    category        VARCHAR(50) NOT NULL,
    field_type      VARCHAR(64) NOT NULL, -- one of 60 supported types
    description     TEXT,
    placeholder     TEXT,
    default_value   JSONB,
    config_json     JSONB NOT NULL DEFAULT '{}',
    position        INTEGER NOT NULL DEFAULT 0,
    is_required     BOOLEAN NOT NULL DEFAULT FALSE,
    is_visible      BOOLEAN NOT NULL DEFAULT TRUE,
    is_editable     BOOLEAN NOT NULL DEFAULT TRUE,
    is_searchable   BOOLEAN NOT NULL DEFAULT TRUE,
    is_filterable   BOOLEAN NOT NULL DEFAULT TRUE,
    is_unique       BOOLEAN NOT NULL DEFAULT FALSE,
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (form_version_id, field_key)
);

CREATE INDEX idx_form_fields_version ON form_fields(form_version_id);

CREATE TABLE field_options (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    field_id    UUID NOT NULL REFERENCES form_fields(id) ON DELETE CASCADE,
    value       VARCHAR(255) NOT NULL,
    label       VARCHAR(255) NOT NULL,
    color       VARCHAR(20),
    weight      INTEGER,
    position    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE field_rules (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    form_version_id UUID NOT NULL REFERENCES form_versions(id) ON DELETE CASCADE,
    rule_type       VARCHAR(32) NOT NULL, -- conditional | formula | validation
    expression_json JSONB NOT NULL
);

CREATE TABLE field_dependencies (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_field_id    UUID NOT NULL REFERENCES form_fields(id) ON DELETE CASCADE,
    dependent_field_id UUID NOT NULL REFERENCES form_fields(id) ON DELETE CASCADE,
    dependency_type    VARCHAR(32) NOT NULL, -- conditional | formula | lookup
    UNIQUE (source_field_id, dependent_field_id, dependency_type)
);

CREATE TABLE field_permissions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    field_id        UUID NOT NULL REFERENCES form_fields(id) ON DELETE CASCADE,
    role_id         UUID REFERENCES roles(id) ON DELETE CASCADE,
    user_id         UUID REFERENCES users(id) ON DELETE CASCADE,
    can_view        BOOLEAN NOT NULL DEFAULT TRUE,
    can_edit        BOOLEAN NOT NULL DEFAULT TRUE
);

-- ----------------------------------------------------------------------------
-- Group C: Companies, Dynamic Field Values, Repeating Rows & Attachments
-- ----------------------------------------------------------------------------
CREATE TABLE company_categories (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name            VARCHAR(150) NOT NULL,
    style_config    JSONB NOT NULL DEFAULT '{}',
    UNIQUE (organization_id, name)
);

CREATE TABLE company_statuses (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name            VARCHAR(100) NOT NULL,
    color           VARCHAR(20) NOT NULL DEFAULT '#16A34A',
    position        INTEGER NOT NULL DEFAULT 0,
    is_archived     BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (organization_id, name)
);

CREATE TABLE companies (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    form_version_id UUID NOT NULL REFERENCES form_versions(id),
    category_id     UUID REFERENCES company_categories(id) ON DELETE SET NULL,
    name            TEXT, -- Derived indexed display name
    latitude        DOUBLE PRECISION CHECK (latitude BETWEEN -90 AND 90),
    longitude       DOUBLE PRECISION CHECK (longitude BETWEEN -180 AND 180),
    location        GEOGRAPHY(POINT, 4326),
    area_geometry   GEOGRAPHY(MULTIPOLYGON, 4326),
    created_by      UUID REFERENCES users(id),
    modified_by     UUID REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ,
    version         INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX idx_companies_org ON companies(organization_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_companies_location ON companies USING GIST(location);
CREATE INDEX idx_companies_area ON companies USING GIST(area_geometry);
CREATE INDEX idx_companies_name_fts ON companies USING GIN(to_tsvector('simple', COALESCE(name, '')));

CREATE TABLE company_locations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    label       VARCHAR(200) NOT NULL DEFAULT 'Main',
    latitude    DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude   DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    location    GEOGRAPHY(POINT, 4326),
    address     TEXT,
    is_primary  BOOLEAN NOT NULL DEFAULT FALSE,
    accuracy    VARCHAR(50),
    source      VARCHAR(50) DEFAULT 'manual',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_company_locations_company ON company_locations(company_id);
CREATE INDEX idx_company_locations_geo ON company_locations USING GIST(location);

CREATE TABLE company_field_values (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    field_id    UUID NOT NULL REFERENCES form_fields(id),
    value_json  JSONB,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (company_id, field_id)
);

CREATE INDEX idx_company_field_values_field ON company_field_values(field_id);
CREATE INDEX idx_company_field_values_json ON company_field_values USING GIN(value_json);

CREATE TABLE company_repeating_values (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    field_id    UUID NOT NULL REFERENCES form_fields(id),
    row_id      UUID NOT NULL DEFAULT gen_random_uuid(),
    row_order   INTEGER NOT NULL DEFAULT 0,
    values_json JSONB NOT NULL DEFAULT '{}',
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (company_id, field_id, row_id)
);

CREATE TABLE attachments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    field_id        UUID REFERENCES form_fields(id) ON DELETE SET NULL,
    filename        VARCHAR(255) NOT NULL,
    mime_type       VARCHAR(128) NOT NULL,
    byte_size       BIGINT NOT NULL,
    checksum_sha256 CHAR(64) NOT NULL,
    storage_path    TEXT NOT NULL,
    thumbnail_path  TEXT,
    description     TEXT,
    is_primary      BOOLEAN NOT NULL DEFAULT FALSE,
    metadata_json   JSONB NOT NULL DEFAULT '{}',
    uploaded_by     UUID REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_attachments_company ON attachments(company_id);
CREATE INDEX idx_attachments_checksum ON attachments(organization_id, checksum_sha256);

-- ----------------------------------------------------------------------------
-- Group D: Map Datasets & Layers
-- ----------------------------------------------------------------------------
CREATE TABLE map_datasets (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name            VARCHAR(255) NOT NULL,
    format          VARCHAR(32) NOT NULL, -- mbtiles | geopackage | pmtiles | geojson | kml | kmz | geotiff
    dataset_role    VARCHAR(32) NOT NULL DEFAULT 'basemap', -- basemap | overlay
    coverage        GEOGRAPHY(POLYGON, 4326),
    min_zoom        INTEGER NOT NULL DEFAULT 0,
    max_zoom        INTEGER NOT NULL DEFAULT 18,
    byte_size       BIGINT NOT NULL DEFAULT 0,
    storage_path    TEXT NOT NULL,
    priority        INTEGER NOT NULL DEFAULT 0,
    is_enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE map_layers (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id  UUID NOT NULL REFERENCES map_datasets(id) ON DELETE CASCADE,
    name        VARCHAR(255) NOT NULL,
    layer_type  VARCHAR(32) NOT NULL, -- vector | raster | boundary
    style_json  JSONB NOT NULL DEFAULT '{}',
    z_index     INTEGER NOT NULL DEFAULT 0,
    is_visible  BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE user_map_preferences (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    settings_json   JSONB NOT NULL DEFAULT '{}',
    UNIQUE (user_id, organization_id)
);

-- ----------------------------------------------------------------------------
-- Group E: Synchronization, Versioning, Conflicts & Audit Logs
-- ----------------------------------------------------------------------------
CREATE TABLE devices (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_name  VARCHAR(255) NOT NULL,
    platform     VARCHAR(32) NOT NULL, -- desktop | web
    last_sync_at TIMESTAMPTZ
);

CREATE TABLE sync_operations (
    id              BIGSERIAL PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    device_id       UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    operation_id    UUID NOT NULL UNIQUE, -- Idempotency key
    entity_type     VARCHAR(32) NOT NULL,
    entity_id       UUID NOT NULL,
    operation_type  VARCHAR(32) NOT NULL,
    base_version    INTEGER NOT NULL DEFAULT 0,
    payload_json    JSONB NOT NULL,
    applied_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE sync_checkpoints (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    device_id       UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    cursor_seq      BIGINT NOT NULL DEFAULT 0,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (device_id, organization_id)
);

CREATE TABLE record_versions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type VARCHAR(32) NOT NULL,
    entity_id   UUID NOT NULL,
    version     INTEGER NOT NULL,
    snapshot    JSONB NOT NULL,
    changed_by  UUID REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (entity_type, entity_id, version)
);

CREATE TABLE conflict_records (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    entity_type     VARCHAR(32) NOT NULL,
    entity_id       UUID NOT NULL,
    device_id       UUID REFERENCES devices(id),
    local_version   JSONB NOT NULL,
    server_version  JSONB NOT NULL,
    conflicted_keys JSONB NOT NULL DEFAULT '[]',
    status          VARCHAR(32) NOT NULL DEFAULT 'open', -- open | resolved
    resolved_by     UUID REFERENCES users(id),
    resolved_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_logs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    user_id         UUID REFERENCES users(id),
    action          VARCHAR(100) NOT NULL,
    entity_type     VARCHAR(64) NOT NULL,
    entity_id       UUID,
    details_json    JSONB NOT NULL DEFAULT '{}',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE saved_filters (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name            VARCHAR(200) NOT NULL,
    screen          VARCHAR(50) NOT NULL DEFAULT 'companies',
    filters_json    JSONB NOT NULL DEFAULT '{}',
    created_by      UUID REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE notifications (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind            VARCHAR(50) NOT NULL DEFAULT 'info',
    title           VARCHAR(300) NOT NULL,
    body            TEXT,
    is_read         BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_user ON notifications(organization_id, user_id, is_read);

CREATE INDEX idx_audit_logs_org_time ON audit_logs(organization_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- Seed Standard Permission Identifiers
-- ----------------------------------------------------------------------------
INSERT INTO permissions (code, description) VALUES
  ('settings.view', 'Access settings hub'),
  ('settings.organization.manage', 'Manage organization settings'),
  ('settings.users.manage', 'Manage users and memberships'),
  ('settings.roles.manage', 'Manage roles and permission overrides'),
  ('forms.view', 'View form definitions'),
  ('forms.create', 'Create new forms'),
  ('forms.edit', 'Edit draft forms'),
  ('forms.publish', 'Publish form versions'),
  ('forms.delete', 'Archive or delete forms'),
  ('fields.create', 'Add fields to forms'),
  ('fields.edit', 'Modify field configuration'),
  ('fields.remove', 'Permanently remove fields'),
  ('fields.archive', 'Archive fields from active forms'),
  ('maps.manage', 'Configure map settings and layers'),
  ('maps.import', 'Import local map datasets'),
  ('maps.download', 'Download offline map datasets'),
  ('maps.delete', 'Delete offline map datasets'),
  ('data.import', 'Import company datasets'),
  ('data.export', 'Export company datasets'),
  ('sync.manage', 'Configure synchronization and resolve conflicts'),
  ('backup.create', 'Create full application backups'),
  ('backup.restore', 'Restore full application backups'),
  ('audit.view', 'View audit history logs')
ON CONFLICT (code) DO NOTHING;
