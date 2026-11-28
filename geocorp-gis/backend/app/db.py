import hashlib
import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

DB_PATH = os.environ.get("GEOCORP_DB_PATH", os.path.join(os.path.dirname(__file__), "..", "app.db"))

ALL_34_PERMISSIONS = [
    "companies.view", "companies.create", "companies.edit", "companies.archive", "companies.delete",
    "forms.view", "forms.create", "forms.edit", "forms.publish", "forms.delete",
    "fields.create", "fields.edit", "fields.remove", "fields.archive",
    "maps.manage", "maps.import", "maps.download", "maps.delete",
    "data.import", "data.export",
    "sync.manage",
    "settings.view", "settings.organization.manage", "settings.users.manage", "settings.roles.manage",
    "settings.categories.manage", "settings.statuses.manage", "settings.backup.manage",
    "backup.create", "backup.restore", "audit.view",
    "settings.audit.view", "settings.map.manage", "settings.sync.manage",
]

CITIES_GAZETTEER = [
    {"city": "New York", "country": "United States", "latitude": 40.7128, "longitude": -74.0060},
    {"city": "London", "country": "United Kingdom", "latitude": 51.5074, "longitude": -0.1278},
    {"city": "Sofia", "country": "Bulgaria", "latitude": 42.6977, "longitude": 23.3219},
    {"city": "Berlin", "country": "Germany", "latitude": 52.5200, "longitude": 13.4050},
    {"city": "Paris", "country": "France", "latitude": 48.8566, "longitude": 2.3522},
    {"city": "Tokyo", "country": "Japan", "latitude": 35.6762, "longitude": 139.6503},
    {"city": "Toronto", "country": "Canada", "latitude": 43.6532, "longitude": -79.3832},
    {"city": "Sydney", "country": "Australia", "latitude": -33.8688, "longitude": 151.2093},
    {"city": "Amsterdam", "country": "Netherlands", "latitude": 52.3676, "longitude": 4.9041},
    {"city": "Zurich", "country": "Switzerland", "latitude": 47.3769, "longitude": 8.5417},
    {"city": "Singapore", "country": "Singapore", "latitude": 1.3521, "longitude": 103.8198},
    {"city": "Chicago", "country": "United States", "latitude": 41.8781, "longitude": -87.6298},
]

def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

def hash_pw(password: str) -> str:
    return hashlib.sha256(f"geocorp-salt:{password}".encode()).hexdigest()

@contextmanager
def get_conn():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()

def write_audit(conn, org_id: str, user_id: str | None, user_email: str, action: str, entity_type: str, entity_id: str, details: dict):
    conn.execute(
        "INSERT INTO audit_logs (id, organization_id, user_id, user_email, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (str(uuid.uuid4()), org_id, user_id, user_email, action, entity_type, entity_id, json.dumps(details), now_iso())
    )

def init_db():
    with get_conn() as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS organizations (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
            description TEXT DEFAULT '', settings_json TEXT DEFAULT '{}', created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
            password_hash TEXT NOT NULL, is_active INTEGER DEFAULT 1, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS roles (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, name TEXT NOT NULL,
            description TEXT DEFAULT '', permissions_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS organization_members (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, user_id TEXT NOT NULL,
            role_id TEXT, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS forms (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, name TEXT NOT NULL,
            description TEXT DEFAULT '', status TEXT DEFAULT 'draft',
            active_version INTEGER DEFAULT 0, draft_schema_json TEXT NOT NULL,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS form_versions (
            id TEXT PRIMARY KEY, form_id TEXT NOT NULL, organization_id TEXT NOT NULL,
            version INTEGER NOT NULL, schema_json TEXT NOT NULL,
            published_by TEXT, published_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS company_categories (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, name TEXT NOT NULL,
            description TEXT DEFAULT '', color TEXT DEFAULT '#2563EB', icon TEXT DEFAULT 'building',
            position INTEGER DEFAULT 0, is_archived INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS company_statuses (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, name TEXT NOT NULL,
            description TEXT DEFAULT '', color TEXT DEFAULT '#10B981',
            position INTEGER DEFAULT 0, is_archived INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS companies (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, form_id TEXT,
            form_version INTEGER, name TEXT NOT NULL, category TEXT DEFAULT '',
            status TEXT DEFAULT 'Active', registration_number TEXT DEFAULT '',
            establishment_date TEXT DEFAULT '', contact_person TEXT DEFAULT '',
            telephone TEXT DEFAULT '', email TEXT DEFAULT '', website TEXT DEFAULT '',
            address TEXT DEFAULT '', city TEXT DEFAULT '', region TEXT DEFAULT '',
            postal_code TEXT DEFAULT '', country TEXT DEFAULT '', description TEXT DEFAULT '',
            latitude REAL, longitude REAL, custom_fields_json TEXT DEFAULT '{}',
            version INTEGER DEFAULT 1, is_archived INTEGER DEFAULT 0,
            created_by TEXT, updated_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS map_datasets (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, name TEXT NOT NULL,
            format TEXT DEFAULT 'mbtiles', size_bytes INTEGER DEFAULT 0,
            is_active INTEGER DEFAULT 1, coverage_json TEXT DEFAULT '{}',
            geojson_data TEXT DEFAULT '{}', created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS download_jobs (
            job_id TEXT PRIMARY KEY, organization_id TEXT NOT NULL,
            dataset_id TEXT, job_type TEXT DEFAULT 'extent',
            status TEXT DEFAULT 'running', payload_json TEXT DEFAULT '{}',
            state_json TEXT DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_operations (
            operation_id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, device_id TEXT NOT NULL,
            entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, op_type TEXT NOT NULL,
            payload_json TEXT NOT NULL, base_version INTEGER DEFAULT 1,
            status TEXT DEFAULT 'applied', created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS record_versions (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL, version INTEGER NOT NULL, device_id TEXT, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS conflict_records (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, company_id TEXT NOT NULL,
            company_name TEXT NOT NULL, field_key TEXT NOT NULL,
            local_value TEXT NOT NULL, server_value TEXT NOT NULL,
            local_version INTEGER, server_version INTEGER,
            status TEXT DEFAULT 'open', resolved_by TEXT, resolved_at TEXT
        );
        CREATE TABLE IF NOT EXISTS saved_filters (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, name TEXT NOT NULL,
            screen TEXT DEFAULT 'companies', filters_json TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit_logs (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, user_id TEXT,
            user_email TEXT NOT NULL, action TEXT NOT NULL, entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL, details_json TEXT DEFAULT '{}', created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS backups (
            id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, name TEXT NOT NULL,
            size_bytes INTEGER NOT NULL, checksum TEXT NOT NULL,
            manifest_json TEXT NOT NULL, created_at TEXT NOT NULL
        );
        """)

        if conn.execute("SELECT COUNT(*) FROM organizations").fetchone()[0] > 0:
            return

        ts = now_iso()
        org_geo = "org-geocorp"
        org_metro = "org-metro"
        default_settings = {
            "general": {"appName": "GeoCorp GIS", "timezone": "UTC", "dateFormat": "YYYY-MM-DD", "currency": "USD"},
            "appearance": {"theme": "light", "accentColor": "#2563EB", "tableDensity": "comfortable"},
            "map": {"defaultLat": 44.5, "defaultLng": 10.0, "defaultZoom": 3, "clustering": True, "coordFormat": "DD", "units": "metric"},
            "sync": {"autoSync": True, "intervalSec": 30, "wifiOnly": False},
        }
        conn.execute("INSERT INTO organizations VALUES (?, ?, ?, ?, ?, ?)",
                     (org_geo, "GeoCorp Global", "geocorp-global", "Primary enterprise GIS tenant", json.dumps(default_settings), ts))
        conn.execute("INSERT INTO organizations VALUES (?, ?, ?, ?, ?, ?)",
                     (org_metro, "Metro Logistics", "metro-logistics", "Secondary isolated tenant", json.dumps(default_settings), ts))

        # Roles
        role_admin = "role-geo-admin"
        role_form = "role-geo-form"
        role_edit = "role-geo-editor"
        role_view = "role-geo-viewer"
        role_metro_admin = "role-metro-admin"

        conn.execute("INSERT INTO roles VALUES (?, ?, ?, ?, ?)", (role_admin, org_geo, "Organization Administrator", "Full 34-permission access", json.dumps(ALL_34_PERMISSIONS)))
        conn.execute("INSERT INTO roles VALUES (?, ?, ?, ?, ?)", (role_form, org_geo, "Form Manager", "Manages forms & custom fields", json.dumps([
            "forms.view", "forms.create", "forms.edit", "forms.publish", "fields.create", "fields.edit", "fields.archive", "companies.view", "audit.view"
        ])))
        conn.execute("INSERT INTO roles VALUES (?, ?, ?, ?, ?)", (role_edit, org_geo, "Company Editor", "Manages company records & data exchange", json.dumps([
            "forms.view", "companies.view", "companies.create", "companies.edit", "companies.archive", "data.import", "data.export"
        ])))
        conn.execute("INSERT INTO roles VALUES (?, ?, ?, ?, ?)", (role_view, org_geo, "Viewer", "Read-only map & company access", json.dumps(["forms.view", "companies.view"])))
        conn.execute("INSERT INTO roles VALUES (?, ?, ?, ?, ?)", (role_metro_admin, org_metro, "Organization Administrator", "Metro full access", json.dumps(ALL_34_PERMISSIONS)))

        # Users
        u_admin = "user-admin"
        u_editor = "user-editor"
        u_viewer = "user-viewer"
        u_metro = "user-metro"
        for uid, email, name, pw in [
            (u_admin, "admin@geocorp.io", "Elena Vance (Admin)", "admin123"),
            (u_editor, "editor@geocorp.io", "Marcus Chen (Editor)", "editor123"),
            (u_viewer, "viewer@geocorp.io", "Sofia Patel (Viewer)", "viewer123"),
            (u_metro, "admin@metro.bg", "Ivan Petrov (Metro Admin)", "metro123"),
        ]:
            conn.execute("INSERT INTO users VALUES (?, ?, ?, ?, 1, ?)", (uid, email, name, hash_pw(pw), ts))

        for mid, oid, uid, rid in [
            ("mem-1", org_geo, u_admin, role_admin),
            ("mem-2", org_geo, u_editor, role_edit),
            ("mem-3", org_geo, u_viewer, role_view),
            ("mem-4", org_metro, u_metro, role_metro_admin),
        ]:
            conn.execute("INSERT INTO organization_members VALUES (?, ?, ?, ?, ?)", (mid, oid, uid, rid, ts))

        # Categories & Statuses
        cats = [
            ("cat-1", "Manufacturing", "Industrial & production facilities", "#2563EB", "factory", 0),
            ("cat-2", "Logistics & Freight", "Warehousing, ports & distribution", "#0D9488", "truck", 1),
            ("cat-3", "Energy & Renewables", "Solar, wind & grid infrastructure", "#D97706", "zap", 2),
            ("cat-4", "Technology & R&D", "Software, labs & data centers", "#7C3AED", "cpu", 3),
            ("cat-5", "Retail & Commerce", "Commercial hubs & showrooms", "#E11D48", "store", 4),
            ("cat-6", "Financial Services", "Regional headquarters & branches", "#059669", "landmark", 5),
        ]
        for cid, name, desc, color, icon, pos in cats:
            conn.execute("INSERT INTO company_categories VALUES (?, ?, ?, ?, ?, ?, ?, 0)", (cid, org_geo, name, desc, color, icon, pos))

        statuses = [
            ("st-1", "Active", "Operational & verified", "#10B981", 0),
            ("st-2", "Pending Review", "Awaiting field verification", "#F59E0B", 1),
            ("st-3", "Expansion", "Under active site expansion", "#3B82F6", 2),
            ("st-4", "Inactive", "Temporarily offline", "#64748B", 3),
        ]
        for sid, name, desc, color, pos in statuses:
            conn.execute("INSERT INTO company_statuses VALUES (?, ?, ?, ?, ?, ?, 0)", (sid, org_geo, name, desc, color, pos))

        # Dynamic Form with Custom Selection Fields, Formulas, Repeating Sections
        form_id = "form-standard-v1"
        schema = {
            "sections": [
                {
                    "id": "sec-ops",
                    "name": "Operational & Commercial Profile",
                    "fields": [
                        {
                            "id": "f-sector", "key": "industry_sector", "label": "Industry Sector (Custom Selection)",
                            "type": "dropdown", "required": True, "searchable": True, "filterable": True,
                            "config": {
                                "allow_other_text": True,
                                "options": [
                                    {"id": "opt-1", "value": "advanced_manufacturing", "label": "Advanced Manufacturing", "is_default": True, "is_archived": False},
                                    {"id": "opt-2", "value": "cold_chain_logistics", "label": "Cold-Chain Logistics", "is_default": False, "is_archived": False},
                                    {"id": "opt-3", "value": "renewable_energy", "label": "Renewable Energy", "is_default": False, "is_archived": False},
                                    {"id": "opt-4", "value": "enterprise_software", "label": "Enterprise Software", "is_default": False, "is_archived": False},
                                ]
                            }
                        },
                        {
                            "id": "f-certs", "key": "certifications", "label": "Compliance Certifications (Multi-Select)",
                            "type": "multi_select", "required": False, "searchable": True, "filterable": True,
                            "config": {
                                "options": [
                                    {"id": "c-1", "value": "iso_9001", "label": "ISO 9001 Quality", "is_archived": False},
                                    {"id": "c-2", "value": "iso_14001", "label": "ISO 14001 Environmental", "is_archived": False},
                                    {"id": "c-3", "value": "iso_27001", "label": "ISO 27001 Security", "is_archived": False},
                                ]
                            }
                        },
                        {
                            "id": "f-emp", "key": "employee_count", "label": "Employee Count",
                            "type": "integer", "required": False, "searchable": True, "filterable": True,
                            "config": {"min": 1, "max": 500000}
                        },
                        {
                            "id": "f-rev", "key": "annual_revenue", "label": "Annual Revenue (USD)",
                            "type": "currency", "required": False, "searchable": False, "filterable": True,
                            "config": {"currency": "USD", "precision": 2, "min": 0}
                        },
                        {
                            "id": "f-rev-emp", "key": "revenue_per_employee", "label": "Revenue / Employee (Calculated)",
                            "type": "formula", "required": False, "searchable": False, "filterable": False,
                            "config": {"formula": "annual_revenue / employee_count"}
                        },
                        {
                            "id": "f-priority", "key": "tier_priority", "label": "Strategic Tier",
                            "type": "importance_priority", "required": False, "searchable": False, "filterable": True,
                            "config": {
                                "options": [
                                    {"id": "p-1", "value": "critical", "label": "Critical", "is_archived": False},
                                    {"id": "p-2", "value": "high", "label": "High", "is_archived": False},
                                    {"id": "p-3", "value": "medium", "label": "Medium", "is_archived": False},
                                    {"id": "p-4", "value": "low", "label": "Low", "is_archived": False},
                                ]
                            }
                        }
                    ]
                },
                {
                    "id": "sec-fac",
                    "name": "Facilities & Regional Contacts",
                    "fields": [
                        {
                            "id": "f-color", "key": "brand_accent", "label": "Site Marker Accent",
                            "type": "color", "required": False, "config": {"default": "#2563EB"}
                        },
                        {
                            "id": "f-branches", "key": "branches", "label": "Branch / Facility Sites (Repeating)",
                            "type": "repeating_section", "required": False,
                            "config": {"subfields": ["Site Name", "City", "Capacity"]}
                        }
                    ]
                }
            ]
        }
        conn.execute("INSERT INTO forms VALUES (?, ?, ?, ?, 'published', 1, ?, ?, ?)",
                     (form_id, org_geo, "Standard Enterprise Company Form", "Dynamic schema with custom selection fields, formulas & repeating sites", json.dumps(schema), ts, ts))
        conn.execute("INSERT INTO form_versions VALUES (?, ?, ?, 1, ?, ?, ?)",
                     ("fv-1", form_id, org_geo, json.dumps(schema), u_admin, ts))

        # Seed Companies
        sample_companies = [
            ("comp-1", "Nordic Wind Systems", "Energy & Renewables", "Active", "REG-NW-8821", "2018-04-12", "Astrid Lindholm", "+49 30 901820", "contact@nordicwind.eu", "https://nordicwind.eu", "Alexanderplatz 4", "Berlin", "Berlin", "10178", "Germany", "Offshore & onshore turbine engineering hub.", 52.5219, 13.4132, {"industry_sector": "Renewable Energy", "certifications": ["ISO 9001 Quality", "ISO 14001 Environmental"], "employee_count": 420, "annual_revenue": 84000000, "tier_priority": "Critical", "brand_accent": "#D97706", "branches": [{"Site Name": "Hamburg Port Yard", "City": "Hamburg", "Capacity": "120 MW"}]}),
            ("comp-2", "Balkan Precision Robotics", "Manufacturing", "Active", "REG-BPR-104", "2015-09-03", "Georgi Dimitrov", "+359 2 812 4400", "info@balkanrobotics.bg", "https://balkanrobotics.bg", "Tsarigradsko Shose 115", "Sofia", "Sofia-Grad", "1784", "Bulgaria", "Automated CNC and industrial robotics assembly.", 42.6552, 23.3831, {"industry_sector": "Advanced Manufacturing", "certifications": ["ISO 9001 Quality"], "employee_count": 265, "annual_revenue": 31800000, "tier_priority": "High", "brand_accent": "#2563EB"}),
            ("comp-3", "Thames Cold Freight Ltd.", "Logistics & Freight", "Active", "REG-TCF-550", "2012-11-19", "Oliver Bennett", "+44 20 7946 0192", "ops@thamesfreight.co.uk", "https://thamesfreight.co.uk", "14 Docklands Way", "London", "Greater London", "E14 5AB", "United Kingdom", "Temperature-controlled pharmaceutical distribution.", 51.5045, -0.0195, {"industry_sector": "Cold-Chain Logistics", "certifications": ["ISO 9001 Quality", "ISO 27001 Security"], "employee_count": 310, "annual_revenue": 46500000, "tier_priority": "High", "brand_accent": "#0D9488"}),
            ("comp-4", "Hudson Quantum Cloud", "Technology & R&D", "Expansion", "REG-HQC-9901", "2021-02-01", "Maya Lin", "+1 212 555 0148", "hello@hudsonquantum.io", "https://hudsonquantum.io", "350 Hudson Street", "New York", "NY", "10014", "United States", "Spatial data infrastructure & edge telemetry.", 40.7279, -74.0074, {"industry_sector": "Enterprise Software", "certifications": ["ISO 27001 Security"], "employee_count": 185, "annual_revenue": 55500000, "tier_priority": "Critical", "brand_accent": "#7C3AED"}),
            ("comp-5", "Seine Mobility Retail", "Retail & Commerce", "Pending Review", "REG-SMR-331", "2019-06-25", "Camille Laurent", "+33 1 42 68 55 00", "bonjour@seinemobility.fr", "https://seinemobility.fr", "28 Rue de Rivoli", "Paris", "Île-de-France", "75004", "France", "Urban micro-EV showroom & service flagship.", 48.8562, 2.3568, {"industry_sector": "Advanced Manufacturing", "certifications": ["ISO 14001 Environmental"], "employee_count": 95, "annual_revenue": 14250000, "tier_priority": "Medium", "brand_accent": "#E11D48"}),
            ("comp-6", "Helvetia Capital Partners", "Financial Services", "Active", "REG-HCP-712", "2008-01-15", "Lukas Meier", "+41 44 580 2200", "desk@helvetiacap.ch", "https://helvetiacap.ch", "Bahnhofstrasse 42", "Zurich", "Zurich", "8001", "Switzerland", "Infrastructure & clean-tech institutional financing.", 47.3717, 8.5386, {"industry_sector": "Enterprise Software", "certifications": ["ISO 27001 Security"], "employee_count": 140, "annual_revenue": 98000000, "tier_priority": "Critical", "brand_accent": "#059669"}),
            ("comp-7", "Kanto Microelectronics", "Manufacturing", "Active", "REG-KME-419", "2016-07-08", "Kenji Takahashi", "+81 3 5550 1900", "sales@kantomicro.jp", "https://kantomicro.jp", "2-11-3 Marunouchi", "Tokyo", "Tokyo", "100-0005", "Japan", "Precision LiDAR and GNSS sensor fabrication.", 35.6812, 139.7671, {"industry_sector": "Advanced Manufacturing", "certifications": ["ISO 9001 Quality", "ISO 14001 Environmental"], "employee_count": 510, "annual_revenue": 112200000, "tier_priority": "Critical", "brand_accent": "#2563EB"}),
            ("comp-8", "Meridian Port Unlocated", "Logistics & Freight", "Pending Review", "REG-MPU-009", "2025-10-01", "Liam O'Connor", "+1 416 555 0199", "dispatch@meridianport.ca", "https://meridianport.ca", "Pending Site Survey", "Toronto", "ON", "M5J 2N8", "Canada", "New terminal awaiting verified GPS coordinates.", None, None, {"industry_sector": "Cold-Chain Logistics", "employee_count": 48, "annual_revenue": 6240000, "tier_priority": "Low"}),
        ]
        for cid, name, cat, st, reg, est, cp, tel, em, web, addr, city, regn, pc, cnt, desc, lat, lng, cf in sample_companies:
            conn.execute(
                """INSERT INTO companies VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)""",
                (cid, org_geo, form_id, name, cat, st, reg, est, cp, tel, em, web, addr, city, regn, pc, cnt, desc, lat, lng, json.dumps(cf), u_admin, u_admin, ts, ts)
            )
            conn.execute("INSERT INTO record_versions VALUES (?, ?, 'company', ?, 1, 'seed', ?)", (str(uuid.uuid4()), org_geo, cid, ts))

        # Seed 1 open sync conflict for demonstration
        conn.execute(
            """INSERT INTO conflict_records VALUES (?, ?, 'comp-2', 'Balkan Precision Robotics', 'telephone / employee_count', ?, ?, 1, 2, 'open', NULL, NULL)""",
            ("conf-1", org_geo, json.dumps({"telephone": "+359 2 812 9999", "employee_count": 280}), json.dumps({"telephone": "+359 2 812 4400", "employee_count": 265}))
        )

        # Seed Map Datasets
        conn.execute(
            "INSERT INTO map_datasets VALUES (?, ?, ?, 'mbtiles', 148500000, 1, ?, '{}', ?)",
            ("ds-1", org_geo, "Europe Vector & Terrain Pack (z0–z14)", json.dumps({"minzoom": 0, "maxzoom": 14, "bounds": [-11.0, 34.0, 32.0, 71.0], "license": "ODbL / OpenMapTiles"}), ts)
        )
        conn.execute(
            "INSERT INTO map_datasets VALUES (?, ?, ?, 'geojson', 420000, 1, ?, ?, ?)",
            ("ds-2", org_geo, "EU Logistics Corridors Overlay", json.dumps({"minzoom": 2, "maxzoom": 16, "bounds": [-5.0, 40.0, 26.0, 56.0], "license": "Internal GeoCorp"}),
             json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"name": "Berlin–Sofia Freight Corridor"}, "geometry": {"type": "LineString", "coordinates": [[13.4132, 52.5219], [23.3831, 42.6552]]}}, {"type": "Feature", "properties": {"name": "London–Paris–Zurich Corridor"}, "geometry": {"type": "LineString", "coordinates": [[-0.0195, 51.5045], [2.3568, 48.8562], [8.5386, 47.3717]]}}]}), ts)
        )

        # Saved Filter
        conn.execute("INSERT INTO saved_filters VALUES (?, ?, 'Critical Energy & Tech', 'companies', ?, ?)",
                     ("sf-1", org_geo, json.dumps({"status": "Active", "q": ""}), ts))

        write_audit(conn, org_geo, u_admin, "admin@geocorp.io", "system.seed", "organization", org_geo, {"companies": 8, "forms": 1})
