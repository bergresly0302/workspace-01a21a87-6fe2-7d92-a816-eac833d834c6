// Shared TypeScript Contracts for Desktop (Tauri), Web (PWA), and Validation Engine
// Matches SRS v3.1 (60 Field Types across 9 Categories)

export type FieldCategory =
  | "text"
  | "numeric"
  | "date_time"
  | "selection"
  | "classification"
  | "geographic"
  | "media_attachments"
  | "advanced"
  | "additional"
  | "layout";

export type FieldTypeKey =
  "short_text" |
  "long_text" |
  "email" |
  "phone_number" |
  "url" |
  "name" |
  "username" |
  "password" |
  "description" |
  "serial_number" |
  "ip_address" |
  "integer" |
  "decimal_number" |
  "currency" |
  "percentage" |
  "port_number" |
  "rating" |
  "date" |
  "time" |
  "date_and_time" |
  "boolean" |
  "single_choice_dropdown" |
  "multiple_choice_dropdown" |
  "radio_group" |
  "checkbox_group" |
  "status" |
  "importance_priority" |
  "type" |
  "area" |
  "address" |
  "location" |
  "geographic_coordinates" |
  "latitude" |
  "longitude" |
  "map_location" |
  "image_upload" |
  "photo" |
  "file_attachment" |
  "document_attachment" |
  "formula" |
  "relationship" |
  "repeating_section" |
  "auto_increment" |
  "uuid" |
  "barcode" |
  "qr_code" |
  "color_picker" |
  "signature" |
  "duration" |
  "time_zone" |
  "tags" |
  "rich_text" |
  "user_reference" |
  "multiple_relationship" |
  "lookup_reference" |
  "created_date" |
  "modified_date" |
  "created_by" |
  "modified_by" |
  "geographical_area_polygon";

export type SyncStatus = "synced" | "pending" | "syncing" | "conflict";

export interface FieldOption {
  id: string;
  value: string;
  label: string;
  color?: string;
  weight?: number;
  position: number;
}

export interface ConditionalRule {
  id: string;
  targetFieldId?: string;
  targetSectionId?: string;
  action: "show" | "hide" | "require";
  logic: "AND" | "OR";
  conditions: Array<{
    sourceFieldId: string;
    operator:
      | "equals"
      | "not_equals"
      | "greater_than"
      | "less_than"
      | "contains"
      | "is_empty"
      | "is_not_empty";
    value?: unknown;
  }>;
}

export interface FormFieldDefinition {
  id: string; // Immutable UUID
  formVersionId: string;
  sectionId?: string;
  fieldKey: string;
  label: string;
  category: FieldCategory;
  fieldType: FieldTypeKey;
  description?: string;
  placeholder?: string;
  defaultValue?: unknown;
  isRequired: boolean;
  isVisible: boolean;
  isEditable: boolean;
  isSearchable: boolean;
  isFilterable: boolean;
  isUnique: boolean;
  isArchived: boolean;
  position: number;
  config: Record<string, unknown>;
  options?: FieldOption[];
}

export interface FormSectionDefinition {
  id: string;
  formVersionId: string;
  name: string;
  position: number;
  isCollapsible: boolean;
  isCollapsedByDefault: boolean;
}

export interface FormVersionSchema {
  id: string;
  formId: string;
  versionNumber: number;
  status: "draft" | "published" | "archived";
  sections: FormSectionDefinition[];
  fields: FormFieldDefinition[];
  rules: ConditionalRule[];
  publishedAt?: string;
}

export interface GeoPoint {
  latitude: number;  // WGS84 [-90, 90]
  longitude: number; // WGS84 [-180, 180]
}

export interface CompanyRecord {
  id: string; // UUID
  organizationId: string;
  formVersionId: string;
  name: string;
  location?: GeoPoint;
  areaPolygonGeoJson?: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  values: Record<string, unknown>; // Keyed by immutable field UUID
  repeatingValues: Record<string, Array<{ rowId: string; values: Record<string, unknown> }>>;
  attachmentIds: string[];
  version: number;
  syncStatus: SyncStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface SyncOperation {
  operationId: string;
  entityType: "company" | "form" | "attachment";
  entityId: string;
  operation: "create" | "update" | "delete" | "restore";
  deviceId: string;
  baseVersion: number;
  localVersion: number;
  formVersionId?: string;
  changedFields: Record<string, unknown>;
  createdAt: string;
}

export interface ApiErrorResponse {
  error: {
    code:
      | "AUTH_REQUIRED"
      | "PERMISSION_DENIED"
      | "FIELD_VALIDATION_FAILED"
      | "FIELD_NOT_FOUND"
      | "FIELD_IN_USE"
      | "FORM_VERSION_CONFLICT"
      | "DUPLICATE_RECORD"
      | "INVALID_COORDINATES"
      | "FILE_TOO_LARGE"
      | "UNSUPPORTED_FORMAT"
      | "SYNC_CONFLICT"
      | "NETWORK_UNAVAILABLE"
      | "STORAGE_FULL"
      | "DATABASE_ERROR"
      | "IMPORT_PARTIAL_FAILURE";
    message: string;
    details?: Array<{ field_id?: string; field_name?: string; reason: string }>;
    request_id: string;
  };
}

export interface CompanyLocation {
  id: string;
  companyId: string;
  label: string;
  latitude: number;
  longitude: number;
  address?: string;
  isPrimary: boolean;
  accuracy?: string;
  source?: string;
}
