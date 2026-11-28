export interface SelectionOption {
  id: string;
  value: string;
  label: string;
  is_default?: boolean;
  is_archived?: boolean;
}

export interface FormFieldDef {
  id: string;
  key: string;
  label: string;
  type: string;
  required?: boolean;
  searchable?: boolean;
  filterable?: boolean;
  unique?: boolean;
  placeholder?: string;
  description?: string;
  archived?: boolean;
  config?: {
    options?: SelectionOption[];
    allow_other_text?: boolean;
    formula?: string;
    currency?: string;
    precision?: number;
    min?: number;
    max?: number;
    unit?: string;
    default?: unknown;
    subfields?: string[];
    conditional?: { field_key: string; equals: string };
    [k: string]: unknown;
  };
}

export interface FormSectionDef {
  id: string;
  name: string;
  fields: FormFieldDef[];
}

export interface FormDef {
  id: string;
  name: string;
  description: string;
  status: 'draft' | 'published' | 'archived';
  active_version: number;
  draft_schema_json: {
    sections: FormSectionDef[];
  };
  updated_at?: string;
}

export interface Company {
  id: string;
  organization_id?: string;
  form_id?: string | null;
  form_version?: number | null;
  name: string;
  category: string;
  status: string;
  registration_number?: string;
  establishment_date?: string;
  contact_person?: string;
  telephone?: string;
  email?: string;
  website?: string;
  address?: string;
  city?: string;
  region?: string;
  postal_code?: string;
  country?: string;
  description?: string;
  latitude?: number | null;
  longitude?: number | null;
  custom_fields_json: Record<string, unknown>;
  version: number;
  is_archived: boolean;
  updated_at?: string;
  _pendingSync?: boolean;
}

export interface CategoryItem {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string;
}

export interface StatusItem {
  id: string;
  name: string;
  description: string;
  color: string;
}

export interface SyncOp {
  operation_id: string;
  device_id: string;
  entity_type: string;
  entity_id: string;
  op_type: 'create' | 'update' | 'delete';
  base_version: number;
  payload: Record<string, unknown>;
  status?: string;
  created_at: string;
}

export interface ConflictRecord {
  id: string;
  company_id: string;
  company_name: string;
  field_key: string;
  local_value: Record<string, unknown>;
  server_value: Record<string, unknown>;
  local_version: number;
  server_version: number;
  status: 'open' | 'resolved';
  resolved_at?: string;
}

export interface RoleDef {
  id: string;
  name: string;
  description: string;
  permissions: string[];
}

export interface UserAccount {
  id: string;
  user_id: string;
  email: string;
  name: string;
  is_active: boolean;
  role_id: string;
  role_name: string;
}

export interface AuditLogItem {
  id: string;
  actor_email: string;
  action: string;
  entity_type: string;
  entity_id?: string;
  created_at: string;
}

export interface FieldTypeInfo {
  number: number;
  type_key: string;
  label: string;
  category: string;
  storage_type: string;
  default_config: Record<string, unknown>;
}

export interface MapDataset {
  id: string;
  name: string;
  format: string;
  size_bytes: number;
  is_active: boolean;
  coverage: {
    minzoom?: number;
    maxzoom?: number;
    bounds?: number[];
    crs?: string;
    tile_format?: string;
    tms_ordering?: boolean;
    provider?: string;
    attribution?: string;
    imagery_date?: string | null;
    layer_content?: string;
    layer_role?: string;
    z_index?: number;
    opacity?: number;
    tile_count?: number;
    expected_tiles?: number;
    missing_tiles?: number;
    repaired_tiles?: number;
    feature_count?: number;
    fetched_live?: number;
    upscaled_from_parent?: number;
    rendered_fallback?: number;
    duplicate_skipped?: number;
    native_only?: boolean;
    last_complete_pass?: string | null;
    converted_from?: string | null;
    mbtiles_file?: string;
    save_path?: string;
    topojson_path?: string | null;
    license?: string;
  };
  geojson_data?: Record<string, unknown>;
  offline_cached_tiles?: number;
}

export interface ZoomLayerProgress {
  z: number;
  total: number;
  completed: number;
  status: 'pending' | 'downloading' | 'done';
}

export interface DownloadProgressInfo {
  jobId?: string;
  label: string;
  savePath: string;
  percent: number;
  downloadedBytes: number;
  totalBytes?: number | null;
  completedTiles?: number;
  totalTiles?: number;
  currentZoom?: number;
  minZoom?: number;
  maxZoom?: number;
  zoomLayers?: ZoomLayerProgress[];
  elapsedSeconds: number;
  etaSeconds: number | null;
  status: 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';
  error?: string | null;
}

export interface UserSession {
  token: string;
  user: { id: string; email: string; name: string };
  organizations: { id: string; name: string; slug: string; role?: string }[];
  activeOrgId: string;
  permissions: string[];
}
