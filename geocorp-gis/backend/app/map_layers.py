import base64
import csv
import http.client
import io
import json
import math
import os
import random
import shutil
import sqlite3
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, ImageDraw
from pydantic import BaseModel

from .auth import get_auth_context, require_perm
from .data_engine import (
    geojson_to_topojson,
    inspect_pmtiles_header,
    netcdf_to_png_preview_and_bounds,
    parse_csv_geo_bytes,
    parse_gpkg_bytes,
    parse_gpx_bytes,
    parse_kml_bytes,
    parse_kmz_bytes,
    parse_osm_pbf_bytes,
    parse_shapefile_bytes,
    parse_shapefile_zip_bytes,
    raster_image_to_mbtiles,
    rasterize_vector_mbtile_fallback,
)
from .db import get_conn, now_iso, write_audit
from .providers import (
    PROVIDER_CATALOG,
    build_provider_tile_url,
    clip_natural_earth_layer,
    fetch_osm_overpass_features,
    render_terrarium_hillshade_tile,
    search_copernicus_stac,
    search_geofabrik_extracts,
    search_openaerialmap,
)

router = APIRouter(prefix="/api/v1")

LAYERS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "map_layers"))
DEFAULT_SAVE_DIR = "/home/user/geocorp-gis/downloads"
SAVE_CONFIG_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "save_path_config.json"))
os.makedirs(LAYERS_DIR, exist_ok=True)
os.makedirs(DEFAULT_SAVE_DIR, exist_ok=True)

DOWNLOAD_JOBS: dict[str, dict] = {}
DOWNLOAD_JOBS_LOCK = threading.Lock()


def get_save_dir() -> str:
    if os.path.exists(SAVE_CONFIG_PATH):
        try:
            with open(SAVE_CONFIG_PATH, encoding="utf-8") as f:
                p = json.load(f).get("save_dir")
                if isinstance(p, str) and p.strip():
                    os.makedirs(p.strip(), exist_ok=True)
                    return os.path.abspath(p.strip())
        except Exception:
            pass
    os.makedirs(DEFAULT_SAVE_DIR, exist_ok=True)
    return DEFAULT_SAVE_DIR


def set_save_dir(path: str) -> str:
    cleaned = os.path.abspath(os.path.expanduser(path.strip()))
    os.makedirs(cleaned, exist_ok=True)
    with open(SAVE_CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump({"save_dir": cleaned}, f)
    return cleaned


def _safe_filename(name: str, ext: str) -> str:
    base = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in name.strip()) or "map_layer"
    return f"{base}.{ext.lstrip('.')}"


def _unique_target_path(save_dir: str, name: str, ext: str) -> str:
    os.makedirs(save_dir, exist_ok=True)
    base = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in name.strip()) or "map_layer"
    candidate = os.path.join(save_dir, f"{base}.{ext.lstrip('.')}")
    if not os.path.exists(candidate):
        return candidate
    idx = 2
    while os.path.exists(os.path.join(save_dir, f"{base}_{idx}.{ext.lstrip('.')}")):
        idx += 1
    return os.path.join(save_dir, f"{base}_{idx}.{ext.lstrip('.')}")


def _resolve_mbtiles_path(dataset_id: str) -> str | None:
    try:
        with get_conn() as conn:
            row = conn.execute("SELECT coverage_json FROM map_datasets WHERE id = ?", (dataset_id,)).fetchone()
            if row and row["coverage_json"]:
                cov = json.loads(row["coverage_json"])
                sp = cov.get("save_path")
                if sp and os.path.exists(sp):
                    return sp
                mf = cov.get("mbtiles_file")
                if mf:
                    for base in (get_save_dir(), LAYERS_DIR):
                        p = os.path.join(base, mf)
                        if os.path.exists(p):
                            return p
    except Exception:
        pass
    for base in (get_save_dir(), LAYERS_DIR):
        p = os.path.join(base, f"{dataset_id}.mbtiles")
        if os.path.exists(p):
            return p
    return None


# ---------------------------------------------------------------------------
# Pure-Python TopoJSON -> GeoJSON (WGS84 / EPSG:4326) Converter
# ---------------------------------------------------------------------------

def _decode_arcs(topology: dict) -> list[list[list[float]]]:
    arcs = topology.get("arcs", [])
    transform = topology.get("transform")
    decoded = []
    for arc in arcs:
        pts: list[list[float]] = []
        x, y = 0, 0
        for pt in arc:
            if transform:
                x += pt[0]
                y += pt[1]
                sx, sy = transform["scale"]
                tx, ty = transform["translate"]
                pts.append([x * sx + tx, y * sy + ty])
            else:
                pts.append([float(pt[0]), float(pt[1])])
        decoded.append(pts)
    return decoded


def _stitch_arc_indices(arc_indices: list[int], decoded_arcs: list[list[list[float]]]) -> list[list[float]]:
    coords: list[list[float]] = []
    for idx in arc_indices:
        if idx >= 0:
            seg = decoded_arcs[idx]
        else:
            seg = list(reversed(decoded_arcs[~idx]))
        if coords and seg:
            coords.extend(seg[1:])
        else:
            coords.extend(seg)
    return coords


def _convert_topo_geom(geom: dict, decoded_arcs: list[list[list[float]]], transform: dict | None) -> dict | None:
    gtype = geom.get("type")
    if gtype in ("Point", "MultiPoint"):
        raw_coords = geom.get("coordinates", [])
        if transform:
            sx, sy = transform["scale"]
            tx, ty = transform["translate"]
            if gtype == "Point":
                coords = [raw_coords[0] * sx + tx, raw_coords[1] * sy + ty]
            else:
                coords = [[p[0] * sx + tx, p[1] * sy + ty] for p in raw_coords]
        else:
            coords = raw_coords
        return {"type": gtype, "coordinates": coords}
    if gtype == "LineString":
        return {"type": "LineString", "coordinates": _stitch_arc_indices(geom.get("arcs", []), decoded_arcs)}
    if gtype == "MultiLineString":
        return {"type": "MultiLineString", "coordinates": [_stitch_arc_indices(a, decoded_arcs) for a in geom.get("arcs", [])]}
    if gtype == "Polygon":
        return {"type": "Polygon", "coordinates": [_stitch_arc_indices(ring, decoded_arcs) for ring in geom.get("arcs", [])]}
    if gtype == "MultiPolygon":
        return {
            "type": "MultiPolygon",
            "coordinates": [[_stitch_arc_indices(ring, decoded_arcs) for ring in poly] for poly in geom.get("arcs", [])],
        }
    if gtype == "GeometryCollection":
        geoms = []
        for sub in geom.get("geometries", []):
            c = _convert_topo_geom(sub, decoded_arcs, transform)
            if c:
                geoms.append(c)
        return {"type": "GeometryCollection", "geometries": geoms}
    return None


def _count_geom_weight(obj: dict) -> int:
    t = obj.get("type")
    if t == "GeometryCollection":
        return sum(_count_geom_weight(g) for g in obj.get("geometries", []))
    arcs = obj.get("arcs")
    if isinstance(arcs, list):
        return max(1, len(arcs))
    return 1


def topojson_to_geojson(topology: dict) -> tuple[dict, str]:
    if topology.get("type") != "Topology" or not isinstance(topology.get("objects"), dict):
        raise ValueError("Invalid TopoJSON: missing Topology type or objects map")
    objects = topology["objects"]
    if not objects:
        raise ValueError("TopoJSON contains no objects")

    # Automatically select the largest available object
    largest_name = max(objects.keys(), key=lambda k: _count_geom_weight(objects[k]))
    target_obj = objects[largest_name]
    decoded_arcs = _decode_arcs(topology)
    transform = topology.get("transform")

    features = []
    if target_obj.get("type") == "GeometryCollection":
        for g in target_obj.get("geometries", []):
            converted = _convert_topo_geom(g, decoded_arcs, transform)
            if converted:
                features.append({
                    "type": "Feature",
                    "id": g.get("id"),
                    "properties": g.get("properties") or {},
                    "geometry": converted,
                })
    else:
        converted = _convert_topo_geom(target_obj, decoded_arcs, transform)
        if converted:
            features.append({
                "type": "Feature",
                "id": target_obj.get("id"),
                "properties": target_obj.get("properties") or {},
                "geometry": converted,
            })

    return {"type": "FeatureCollection", "features": features}, largest_name


def _normalize_geojson(data: dict) -> dict:
    t = data.get("type")
    if t == "FeatureCollection":
        return data
    if t == "Feature":
        return {"type": "FeatureCollection", "features": [data]}
    if t in ("Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"):
        return {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {}, "geometry": data}]}
    raise ValueError("Unsupported GeoJSON root type")


def _extract_coords(geom: dict, out: list[tuple[float, float]]):
    if not geom:
        return
    t = geom.get("type")
    c = geom.get("coordinates")
    if t == "Point" and isinstance(c, list) and len(c) >= 2:
        out.append((float(c[0]), float(c[1])))
    elif t in ("MultiPoint", "LineString") and isinstance(c, list):
        for p in c:
            if len(p) >= 2:
                out.append((float(p[0]), float(p[1])))
    elif t in ("Polygon", "MultiLineString") and isinstance(c, list):
        for ring in c:
            for p in ring:
                if len(p) >= 2:
                    out.append((float(p[0]), float(p[1])))
    elif t == "MultiPolygon" and isinstance(c, list):
        for poly in c:
            for ring in poly:
                for p in ring:
                    if len(p) >= 2:
                        out.append((float(p[0]), float(p[1])))
    elif t == "GeometryCollection":
        for g in geom.get("geometries", []):
            _extract_coords(g, out)


def _validate_boundary_crs(data: dict, expected_crs: str = "EPSG:4326") -> dict:
    crs_obj = data.get("crs")
    if isinstance(crs_obj, dict):
        props = crs_obj.get("properties") or {}
        cname = str(props.get("name") or "").upper()
        if cname and all(tag not in cname for tag in ("4326", "CRS84", "WGS84", "WGS_84")):
            raise ValueError(f"Unsupported boundary CRS '{props.get('name')}'. Expected {expected_crs} (WGS84 lon/lat degrees).")
    fc = _normalize_geojson(data)
    _geojson_bounds_and_validate(fc)
    return fc


def _geojson_bounds_and_validate(fc: dict) -> list[float]:
    crs_obj = fc.get("crs")
    if isinstance(crs_obj, dict):
        props = crs_obj.get("properties") or {}
        cname = str(props.get("name") or "").upper()
        if cname and all(tag not in cname for tag in ("4326", "CRS84", "WGS84", "WGS_84")):
            raise ValueError(f"GeoJSON CRS '{props.get('name')}' is not EPSG:4326 (WGS84). Please reproject to EPSG:4326.")
    pts: list[tuple[float, float]] = []
    for feat in fc.get("features", []):
        _extract_coords(feat.get("geometry"), pts)
    if not pts:
        return [-180.0, -85.0, 180.0, 85.0]
    lons = [p[0] for p in pts]
    lats = [p[1] for p in pts]
    if min(lons) < -180.1 or max(lons) > 180.1 or min(lats) < -90.1 or max(lats) > 90.1:
        if max(abs(v) for v in lons + lats) <= 20037508.5:
            raise ValueError("Coordinates appear to be projected meters (EPSG:3857) rather than WGS84 / EPSG:4326 degrees (-180..180, -90..90).")
        raise ValueError("Coordinates exceed WGS84 / EPSG:4326 bounds (-180..180, -90..90)")
    # Preserve full precision (at least 7+ decimal places) without unnecessary rounding
    return [round(min(lons), 8), round(min(lats), 8), round(max(lons), 8), round(max(lats), 8)]


# ---------------------------------------------------------------------------
# Web Mercator (EPSG:3857) & TMS Tile Math + MBTiles Helpers
# ---------------------------------------------------------------------------

def _lonlat_to_tile(lon: float, lat: float, zoom: int) -> tuple[int, int]:
    lat = max(-85.05112878, min(85.05112878, lat))
    n = 1 << zoom
    x = int((lon + 180.0) / 360.0 * n)
    lat_rad = math.radians(lat)
    y = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return max(0, min(n - 1, x)), max(0, min(n - 1, y))


def _tile_bounds_lonlat(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    n = 1 << z
    west = x / n * 360.0 - 180.0
    east = (x + 1) / n * 360.0 - 180.0
    north = math.degrees(math.atan(math.sinh(math.pi * (1.0 - 2.0 * y / n))))
    south = math.degrees(math.atan(math.sinh(math.pi * (1.0 - 2.0 * (y + 1) / n))))
    return west, south, east, north


def _point_in_ring(lon: float, lat: float, ring: list[list[float]]) -> bool:
    inside = False
    n = len(ring)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def _extract_polygon_rings(boundary: dict | None) -> list[list[list[float]]]:
    if not boundary:
        return []
    rings: list[list[list[float]]] = []
    try:
        fc = _normalize_geojson(boundary)
    except Exception:
        return []
    for feat in fc.get("features", []):
        geom = feat.get("geometry") or {}
        gt = geom.get("type")
        coords = geom.get("coordinates") or []
        if gt == "Polygon" and coords:
            rings.append(coords[0])
        elif gt == "MultiPolygon":
            for poly in coords:
                if poly:
                    rings.append(poly[0])
    return rings


def _tile_hits_rings(z: int, x: int, y: int, rings: list[list[list[float]]]) -> bool:
    if not rings:
        return True
    w, s, e, n = _tile_bounds_lonlat(z, x, y)
    cx, cy = (w + e) * 0.5, (s + n) * 0.5
    test_pts = [(cx, cy), (w, s), (w, n), (e, s), (e, n)]
    for ring in rings:
        if any(_point_in_ring(px, py, ring) for px, py in test_pts):
            return True
        if any(w <= pt[0] <= e and s <= pt[1] <= n for pt in ring):
            return True
    return False


def _effective_zooms(min_z: int, max_z: int, zoom_levels: list[int] | None) -> list[int]:
    """Zoom levels to actually fetch: the full range, or an explicit user selection."""
    if zoom_levels is None:
        return list(range(min_z, max_z + 1))
    return sorted({int(z) for z in zoom_levels if min_z <= int(z) <= max_z})


def _count_bbox_tiles(
    west: float, south: float, east: float, north: float, min_z: int, max_z: int,
    zoom_levels: list[int] | None = None,
) -> int:
    total = 0
    for z in _effective_zooms(min_z, max_z, zoom_levels):
        x1, y1 = _lonlat_to_tile(west, north, z)
        x2, y2 = _lonlat_to_tile(east, south, z)
        total += (abs(x2 - x1) + 1) * (abs(y2 - y1) + 1)
    return total


def _enumerate_xyz_tiles_by_zoom(
    west: float,
    south: float,
    east: float,
    north: float,
    min_z: int,
    max_z: int,
    boundary: dict | None = None,
) -> dict[int, list[tuple[int, int, int]]]:
    rings = _extract_polygon_rings(boundary)
    by_zoom: dict[int, list[tuple[int, int, int]]] = {}
    for z in range(min_z, max_z + 1):
        x1, y1 = _lonlat_to_tile(west, north, z)
        x2, y2 = _lonlat_to_tile(east, south, z)
        x_min, x_max = min(x1, x2), max(x1, x2)
        y_min, y_max = min(y1, y2), max(y1, y2)
        z_list: list[tuple[int, int, int]] = []
        for x in range(x_min, x_max + 1):
            for y in range(y_min, y_max + 1):
                if not rings or z <= 6 or _tile_hits_rings(z, x, y, rings):
                    z_list.append((z, x, y))
        by_zoom[z] = z_list
    return by_zoom


def _enumerate_xyz_tiles(west: float, south: float, east: float, north: float, min_z: int, max_z: int) -> list[tuple[int, int, int]]:
    tiles = []
    for z in range(min_z, max_z + 1):
        x1, y1 = _lonlat_to_tile(west, north, z)
        x2, y2 = _lonlat_to_tile(east, south, z)
        x_min, x_max = min(x1, x2), max(x1, x2)
        y_min, y_max = min(y1, y2), max(y1, y2)
        for x in range(x_min, x_max + 1):
            for y in range(y_min, y_max + 1):
                tiles.append((z, x, y))
    return tiles


def _upscale_from_parent_tile(mb_conn: sqlite3.Connection, z: int, x: int, y_xyz: int, fmt: str) -> bytes | None:
    if z <= 0:
        return None
    for delta in range(1, min(z, 6) + 1):
        pz = z - delta
        px = x >> delta
        py_xyz = y_xyz >> delta
        ptms_y = _xyz_to_tms_y(pz, py_xyz)
        row = mb_conn.execute(
            "SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?",
            (pz, px, ptms_y),
        ).fetchone()
        if row:
            try:
                pimg = Image.open(io.BytesIO(bytes(row[0]))).convert("RGB")
                scale = 1 << delta
                sub_w = 256 / scale
                ox = (x & (scale - 1)) * sub_w
                oy = (y_xyz & (scale - 1)) * sub_w
                cropped = pimg.crop((ox, oy, ox + sub_w, oy + sub_w)).resize((256, 256), Image.Resampling.LANCZOS)
                out = io.BytesIO()
                cropped.save(out, format="JPEG" if fmt == "jpg" else "PNG")
                return out.getvalue()
            except Exception:
                return None
    return None


def _xyz_to_tms_y(z: int, xyz_y: int) -> int:
    return (1 << z) - 1 - xyz_y


def _render_fallback_raster_tile(provider: str, z: int, x: int, y: int, fmt: str = "png") -> bytes:
    is_sat = "satellite" in provider or "hybrid" in provider
    is_terrain = "terrain" in provider or "topo" in provider
    bg = (22, 42, 61) if is_sat else (232, 239, 228) if is_terrain else (238, 242, 246)
    grid_col = (38, 66, 92) if is_sat else (196, 212, 188) if is_terrain else (216, 224, 234)
    text_col = (180, 210, 235) if is_sat else (84, 108, 82) if is_terrain else (100, 116, 139)

    img = Image.new("RGB", (256, 256), bg)
    draw = ImageDraw.Draw(img)
    for pos in (64, 128, 192):
        draw.line([(pos, 0), (pos, 256)], fill=grid_col, width=1)
        draw.line([(0, pos), (256, pos)], fill=grid_col, width=1)
    if is_terrain:
        for r in (40, 75, 110):
            draw.ellipse([(128 - r, 128 - r), (128 + r, 128 + r)], outline=(168, 190, 158), width=1)
    draw.rectangle([(0, 0), (255, 255)], outline=grid_col, width=1)
    draw.text((10, 10), f"{provider.upper()} z{z}/{x}/{y}", fill=text_col)
    draw.text((10, 26), "EPSG:3857 TMS MBTiles", fill=text_col)

    buf = io.BytesIO()
    pil_fmt = "JPEG" if fmt.lower() in ("jpg", "jpeg") else "PNG"
    img.save(buf, format=pil_fmt)
    return buf.getvalue()


PROVIDER_TILE_URLS = {
    "google_roadmap": "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}",
    "google_satellite": "https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}",
    "google_terrain": "https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}",
    "google_hybrid": "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
    "osm": "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    "opentopomap": "https://a.tile.opentopomap.org/{z}/{x}/{y}.png",
    "esri_satellite": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    "esri_ocean": "https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}",
    "esri_ocean_ref": "https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Reference/MapServer/tile/{z}/{y}/{x}",
    "aws_terrarium": "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
    "gebco_wms": "wms://gebco_wms/{z}/{x}/{y}",
    "terrarium_hillshade": "dem://terrarium_hillshade/{z}/{x}/{y}",
    "nasa_gibs_viirs": "wmts://nasa_gibs_viirs/{z}/{x}/{y}",
    "nasa_gibs_bluemarble": "wmts://nasa_gibs_bluemarble/{z}/{x}/{y}",
    "usgs_3dep": "arcgis://usgs_3dep/{z}/{x}/{y}",
}

TERRARIUM_CACHE: dict[tuple[int, int, int], Image.Image] = {}
TERRARIUM_CACHE_LOCK = threading.Lock()


def _get_terrarium_tile(z: int, x: int, y: int) -> Image.Image | None:
    key = (z, x, y)
    with TERRARIUM_CACHE_LOCK:
        cached = TERRARIUM_CACHE.get(key)
        if cached is not None:
            return cached
    url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "GeoCorpGIS/4.2"})
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            if resp.status == 200:
                img = Image.open(io.BytesIO(resp.read())).convert("RGB")
                with TERRARIUM_CACHE_LOCK:
                    if len(TERRARIUM_CACHE) > 256:
                        TERRARIUM_CACHE.clear()
                    TERRARIUM_CACHE[key] = img
                return img
    except Exception:
        return None
    return None


def _decode_terrarium_elev(img: Image.Image, px: int, py: int) -> float:
    r, g, b = img.getpixel((max(0, min(255, px)), max(0, min(255, py))))
    return (r * 256.0 + g + b / 256.0) - 32768.0


def _decode_terrarium_bilinear(img: Image.Image, fx: float, fy: float) -> float:
    x0 = max(0, min(254, int(math.floor(fx))))
    y0 = max(0, min(254, int(math.floor(fy))))
    wx = max(0.0, min(1.0, fx - x0))
    wy = max(0.0, min(1.0, fy - y0))
    e00 = _decode_terrarium_elev(img, x0, y0)
    e10 = _decode_terrarium_elev(img, x0 + 1, y0)
    e01 = _decode_terrarium_elev(img, x0, y0 + 1)
    e11 = _decode_terrarium_elev(img, x0 + 1, y0 + 1)
    return (
        e00 * (1.0 - wx) * (1.0 - wy)
        + e10 * wx * (1.0 - wy)
        + e01 * (1.0 - wx) * wy
        + e11 * wx * wy
    )


PROVIDER_MAX_NATIVE_ZOOM = {
    "google_satellite": 22,
    "google_roadmap": 22,
    "google_hybrid": 22,
    "google_terrain": 15,
    "esri_satellite": 19,
    "osm": 19,
    "opentopomap": 17,
    "aws_terrarium": 15,
    "terrarium_hillshade": 15,
    "esri_ocean": 13,
    "gebco_wms": 13,
    "nasa_gibs_viirs": 9,
    "nasa_gibs_bluemarble": 8,
    "usgs_3dep": 16,
}


def _is_valid_remote_tile(provider: str, raw: bytes) -> bool:
    if not raw or len(raw) < 120:
        return False
    if provider == "google_terrain" and len(raw) <= 850:
        return False
    if provider == "opentopomap" and len(raw) <= 4500:
        return False
    return True


# ---------------------------------------------------------------------------
# Optimized tile fetching: retries + exponential backoff + Google host rotation
# ---------------------------------------------------------------------------
GOOGLE_TILE_HOSTS = ("mt0.google.com", "mt1.google.com", "mt2.google.com", "mt3.google.com")

# Concurrent fetch workers. Tunable without code changes:
#   GEOCORP_DOWNLOAD_WORKERS=24 uvicorn app.main:app ...
try:
    DOWNLOAD_WORKERS = max(4, min(32, int(os.environ.get("GEOCORP_DOWNLOAD_WORKERS", "16"))))
except ValueError:
    DOWNLOAD_WORKERS = 16

# Captured before any test instrumentation replaces urllib.request.urlopen.
_REAL_URLOPEN = urllib.request.urlopen
_THREAD_CONN_POOL = threading.local()


class _PooledResponse:
    """Minimal urllib-style response returned by pooled keep-alive requests."""

    def __init__(self, status: int, data: bytes):
        self.status = status
        self._data = data

    def read(self) -> bytes:
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _tile_urlopen(req, timeout=None):
    """GET a tile through a thread-local keep-alive HTTPS connection.

    A fresh TLS handshake per tile is the single largest transport cost of a
    bulk download; pooling one connection per (thread, host) removes it
    without changing what is fetched or the bytes that come back. Non-HTTPS
    URLs — and environments where ``urllib.request.urlopen`` has been
    instrumented (tests) — delegate to plain urllib so behavior and hooks
    stay exactly as before.
    """
    url = req.full_url if hasattr(req, "full_url") else str(req)
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or urllib.request.urlopen is not _REAL_URLOPEN:
        return urllib.request.urlopen(req, timeout=timeout)

    timeout = timeout if timeout is not None else 6.0
    host, port = parts.hostname, (parts.port or 443)
    key = (host, port)
    pool = getattr(_THREAD_CONN_POOL, "conns", None)
    if pool is None:
        pool = {}
        _THREAD_CONN_POOL.conns = pool
    path = parts.path or "/"
    if parts.query:
        path = f"{path}?{parts.query}"
    headers = dict(req.header_items()) if hasattr(req, "header_items") else {}

    def _fresh(old=None):
        if old is not None:
            try:
                old.close()
            except Exception:
                pass
        conn = http.client.HTTPSConnection(host, port, timeout=timeout)
        pool[key] = conn
        return conn

    conn = pool.get(key) or _fresh()
    try:
        conn.request("GET", path, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        if resp.status == 200:
            return _PooledResponse(resp.status, data)
        # Non-200: the connection may be out of sync — rebuild it for next time.
        _fresh(conn)
        return urllib.request.urlopen(req, timeout=timeout)
    except Exception:
        # Stale pooled connection: drop it, retry once on a fresh one, then
        # fall back to plain urllib (also honors instrumented urlopen).
        pool.pop(key, None)
        try:
            conn.close()
        except Exception:
            pass
        try:
            conn = _fresh()
            conn.request("GET", path, headers=headers)
            resp = conn.getresponse()
            data = resp.read()
            if resp.status == 200:
                return _PooledResponse(resp.status, data)
        except Exception:
            pool.pop(key, None)
        return urllib.request.urlopen(req, timeout=timeout)


def _reencode_tile_bytes(tile_bytes: bytes, fmt: str) -> bytes:
    """Normalize a tile image to the requested MBTiles format (jpg/png).

    Tiles already in the target format (and pixel mode) are returned
    untouched — byte-identical to what the provider served, which is both
    faster and higher fidelity than a lossy JPEG→JPEG round-trip.
    """
    try:
        img = Image.open(io.BytesIO(tile_bytes))
        target = "JPEG" if fmt == "jpg" else "PNG"
        mode_ok = img.mode == "RGB" if fmt == "jpg" else img.mode in ("RGB", "RGBA")
        if img.format == target and mode_ok:
            return tile_bytes
        if fmt == "jpg" and img.mode != "RGB":
            img = img.convert("RGB")
        elif fmt == "png" and img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGBA")
        out_buf = io.BytesIO()
        img.save(out_buf, format=target)
        return out_buf.getvalue()
    except Exception:
        return tile_bytes


def _build_tile_url(
    provider: str,
    z: int,
    x: int,
    y_xyz: int,
    imagery_date: str = "",
    custom_tpl: str = "",
    host_idx: int = 0,
) -> str:
    if provider == "custom_xyz":
        tpl = (custom_tpl or "").strip()
        if not tpl:
            return ""
        return tpl.replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y_xyz))
    url = build_provider_tile_url(provider, z, x, y_xyz, imagery_date) or PROVIDER_TILE_URLS.get(provider, "")
    if url and "google.com" in url:
        # Rotate mt0..mt3 so concurrent downloads do not hammer a single Google tile host
        target = GOOGLE_TILE_HOSTS[host_idx % len(GOOGLE_TILE_HOSTS)]
        for host in GOOGLE_TILE_HOSTS:
            if host in url:
                url = url.replace(host, target)
                break
    return url


def _fetch_remote_tile(
    provider: str,
    z: int,
    x: int,
    y_xyz: int,
    imagery_date: str = "",
    custom_tpl: str = "",
    attempts: int = 3,
) -> bytes | None:
    """Fetch a single XYZ tile with retry, exponential backoff and jitter.

    Returns validated raw image bytes, or None when every attempt failed.
    """
    if provider == "custom_xyz" and not (custom_tpl or "").strip():
        return None
    attempts = max(1, attempts)
    for attempt in range(attempts):
        url = _build_tile_url(provider, z, x, y_xyz, imagery_date, custom_tpl, host_idx=attempt + x + y_xyz + z)
        if not url:
            return None
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "GeoCorpGIS/5.0", "Accept": "image/*,*/*;q=0.8"},
            )
            with _tile_urlopen(req, timeout=6.0) as resp:
                raw = resp.read()
                if resp.status == 200 and _is_valid_remote_tile(provider, raw):
                    return raw
        except Exception:
            pass
        if attempt < attempts - 1:
            time.sleep(min(4.0, 0.4 * (2 ** attempt)) + random.random() * 0.25)
    return None


class ExtentEstimateReq(BaseModel):
    west: float
    south: float
    east: float
    north: float
    min_zoom: int = 2
    max_zoom: int = 6
    zoom_levels: list[int] | None = None  # explicit per-zoom selection (None = full range)


class DownloadExtentReq(BaseModel):
    name: str
    provider: str = "opentopomap"
    layer_content: str = "terrain"  # satellite | bathymetry | terrain | roadmap | hybrid | boundaries | roads | buildings | labels | custom
    custom_tile_url: str = ""
    west: float
    south: float
    east: float
    north: float
    min_zoom: int = 2
    max_zoom: int = 5
    zoom_levels: list[int] | None = None  # explicit per-zoom selection (None = full range)
    tile_format: str = "png"  # png | jpg
    custom_boundary: dict | None = None
    imagery_date: str = ""
    native_only: bool = False
    update_dataset_id: str | None = None
    exact_filename: bool = False  # save as exactly {name}.mbtiles (resume into the same file on re-run)
    layer_role: str = ""
    z_index: int = 100
    opacity: float = 1.0


class ProbeMaxZoomReq(BaseModel):
    west: float
    south: float
    east: float
    north: float
    provider: str = "google_satellite"
    custom_tile_url: str = ""


@router.post("/map-datasets/probe-max-zoom")
def probe_provider_max_zoom(body: ProbeMaxZoomReq):
    center_lon = max(-180.0, min(180.0, (body.west + body.east) / 2.0))
    center_lat = max(-85.05112878, min(85.05112878, (body.south + body.north) / 2.0))
    url_tpl = body.custom_tile_url.strip() if body.provider == "custom_xyz" else PROVIDER_TILE_URLS.get(body.provider, "")
    if body.provider == "geocorp_offline":
        return {"max_native_zoom": 22, "center": [round(center_lon, 7), round(center_lat, 7)]}
    if not url_tpl and body.provider != "terrarium_hillshade":
        return {"max_native_zoom": 18, "center": [round(center_lon, 7), round(center_lat, 7)]}

    deepest = 8
    max_cap = PROVIDER_MAX_NATIVE_ZOOM.get(body.provider, 22)
    for z in range(max_cap, 4, -1):
        x, y = _lonlat_to_tile(center_lon, center_lat, z)
        if body.provider == "terrarium_hillshade":
            if z <= 15 and render_terrarium_hillshade_tile(z, x, y):
                deepest = z
                break
            continue
        tile_url = (
            url_tpl.replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y))
            if body.provider == "custom_xyz"
            else (build_provider_tile_url(body.provider, z, x, y) or url_tpl.replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y)))
        )
        if not tile_url:
            continue
        try:
            req = urllib.request.Request(tile_url, headers={"User-Agent": "GeoCorpGIS/5.0"})
            with urllib.request.urlopen(req, timeout=2.5) as resp:
                if resp.status == 200 and _is_valid_remote_tile(body.provider, resp.read()):
                    deepest = z
                    break
        except Exception:
            continue
    mpp = (156543.03392 * math.cos(math.radians(center_lat))) / (2.0 ** deepest)
    return {
        "max_native_zoom": deepest,
        "ground_resolution_m_per_px": round(mpp, 4),
        "center": [round(center_lon, 7), round(center_lat, 7)],
    }


class ProbeAllLayersReq(BaseModel):
    west: float
    south: float
    east: float
    north: float
    satellite_provider: str = "google_satellite"
    street_provider: str = "osm"
    terrain_provider: str = "opentopomap"


@router.post("/map-datasets/probe-all-layers")
def probe_core_layers_max_zoom(body: ProbeAllLayersReq):
    """Detect the highest available native image detail zoom (maximum magnification) for Satellite, Street Map, and Terrain."""
    pairs = [
        ("satellite", body.satellite_provider),
        ("street_map", body.street_provider),
        ("terrain", body.terrain_provider),
    ]
    out: dict[str, dict] = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        futs = {
            key: pool.submit(
                probe_provider_max_zoom,
                ProbeMaxZoomReq(
                    west=body.west,
                    south=body.south,
                    east=body.east,
                    north=body.north,
                    provider=prov,
                ),
            )
            for key, prov in pairs
        }
        for key, fut in futs.items():
            out[key] = fut.result()
    return out


@router.get("/map-datasets/terrain-info")
def get_terrain_info(lat: float, lon: float, zoom: float = 15.0):
    lat_c = max(-85.05112878, min(85.05112878, float(lat)))
    lon_c = max(-180.0, min(180.0, float(lon)))
    z_dem = 12
    n = 1 << z_dem
    xf = (lon_c + 180.0) / 360.0 * n
    yf = (1.0 - math.asinh(math.tan(math.radians(lat_c))) / math.pi) / 2.0 * n
    tx, ty = int(xf), int(yf)
    fx = max(1.0, min(254.0, (xf - tx) * 256.0))
    fy = max(1.0, min(254.0, (yf - ty) * 256.0))
    px, py = int(round(fx)), int(round(fy))

    utm_zone = int((lon_c + 180.0) // 6) + 1
    hemi = "N" if lat_c >= 0 else "S"
    epsg = (32600 if lat_c >= 0 else 32700) + utm_zone
    mpp = (156543.03392 * math.cos(math.radians(lat_c))) / (2.0 ** zoom)

    elev_m = None
    slope_deg = None
    slope_pct = None
    aspect_deg = None
    aspect_cardinal = None
    relief_class = "Unknown"

    img = _get_terrarium_tile(z_dem, tx, ty)
    if img is not None:
        e_c = _decode_terrarium_bilinear(img, fx, fy)
        e_w = _decode_terrarium_elev(img, max(0, px - 1), py)
        e_e = _decode_terrarium_elev(img, min(255, px + 1), py)
        e_n = _decode_terrarium_elev(img, px, max(0, py - 1))
        e_s = _decode_terrarium_elev(img, px, min(255, py + 1))

        cell_m = max(1.0, (156543.03392 * math.cos(math.radians(lat_c))) / (2.0 ** z_dem))
        dz_dx = (e_e - e_w) / (2.0 * cell_m)
        dz_dy = (e_s - e_n) / (2.0 * cell_m)
        grad = math.sqrt(dz_dx * dz_dx + dz_dy * dz_dy)
        slope_deg = round(math.degrees(math.atan(grad)), 1)
        slope_pct = round(grad * 100.0, 1)
        elev_m = round(e_c, 1)

        if grad > 0.002:
            asp = (math.degrees(math.atan2(-dz_dx, dz_dy)) + 360.0) % 360.0
            aspect_deg = round(asp, 0)
            dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
            aspect_cardinal = dirs[int((asp + 22.5) // 45) % 8]
        else:
            aspect_cardinal = "Flat"

        if elev_m < 0:
            relief_class = "Below Sea Level Basin"
        elif slope_deg < 2.0:
            relief_class = "Flat / Low Gradient"
        elif slope_deg < 8.0:
            relief_class = "Gentle Slope"
        elif slope_deg < 18.0:
            relief_class = "Moderate Hill / Ridge"
        else:
            relief_class = "Steep Escarpment"

    return {
        "lat": round(lat_c, 7),
        "lon": round(lon_c, 7),
        "elevation_m": elev_m,
        "slope_deg": slope_deg,
        "slope_pct": slope_pct,
        "aspect_deg": aspect_deg,
        "aspect_cardinal": aspect_cardinal,
        "relief_class": relief_class,
        "utm_zone": f"{utm_zone}{hemi}",
        "utm_epsg": f"EPSG:{epsg}",
        "ground_resolution_m_per_px": round(mpp, 4),
        "accuracy_metadata": {
            "coordinate_crs": "EPSG:4326",
            "map_projection_crs": "EPSG:3857",
            "coordinate_decimals": 7,
            "coordinate_increment_m": 0.011,
            "precision_vs_accuracy_note": "7 decimal places (~0.011 m numerical increment) preserved internally; ground positional accuracy depends on imagery/DEM source.",
            "elevation_source": "AWS/Mapzen Terrarium DEM (z12, ~30m grid, bilinear interpolation)",
            "visual_terrain_warning": "Visual terrain basemaps are cartographic renderings and do not substitute for numerical DEM elevation datasets.",
        },
    }


class StitchedImageReq(BaseModel):
    name: str = "Full_Scale_Map"
    provider: str = "google_satellite"
    custom_tile_url: str = ""
    west: float
    south: float
    east: float
    north: float
    zoom: int = 18
    image_format: str = "png"
    auto_fit: bool = True


def _stitch_extent_image(
    name: str,
    provider: str,
    custom_tile_url: str,
    west: float,
    south: float,
    east: float,
    north: float,
    zoom: int,
    image_format: str,
    save_dir: str,
    max_dim: int = 8192,
    auto_fit: bool = True,
) -> dict:
    def _lonlat_to_px(lon_v: float, lat_v: float, z_val: int) -> tuple[float, float]:
        n_val = 1 << z_val
        lat_clamped = max(-85.05112878, min(85.05112878, lat_v))
        px_x = ((lon_v + 180.0) / 360.0) * n_val * 256.0
        px_y = ((1.0 - math.asinh(math.tan(math.radians(lat_clamped))) / math.pi) / 2.0) * n_val * 256.0
        return px_x, px_y

    eff_zoom = max(0, min(25, int(zoom)))
    while True:
        x_left, y_top = _lonlat_to_px(west, north, eff_zoom)
        x_right, y_bottom = _lonlat_to_px(east, south, eff_zoom)
        out_w = max(1, int(round(x_right - x_left)))
        out_h = max(1, int(round(y_bottom - y_top)))
        if out_w <= max_dim and out_h <= max_dim:
            break
        if not auto_fit or eff_zoom <= 0:
            raise HTTPException(
                status_code=422,
                detail=f"Full-scale stitched image would be {out_w}×{out_h} px (max {max_dim}×{max_dim} px per image).",
            )
        eff_zoom -= 1

    tx1, ty1 = int(x_left // 256), int(y_top // 256)
    tx2, ty2 = int((x_right - 1e-6) // 256), int((y_bottom - 1e-6) // 256)
    url_tpl = custom_tile_url.strip() if provider == "custom_xyz" else PROVIDER_TILE_URLS.get(provider, "")
    coords = [(tx, ty) for tx in range(tx1, tx2 + 1) for ty in range(ty1, ty2 + 1)]
    max_delta = min(eff_zoom, 9 if eff_zoom > 22 else 6)

    def _get_tile_img(item: tuple[int, int]) -> tuple[int, int, Image.Image]:
        tx, ty = item
        if url_tpl and provider != "geocorp_offline":
            start_delta = max(0, eff_zoom - 22)
            for delta in range(start_delta, max_delta + 1):
                pz = eff_zoom - delta
                px = tx >> delta
                py = ty >> delta
                turl = url_tpl.replace("{z}", str(pz)).replace("{x}", str(px)).replace("{y}", str(py))
                try:
                    req = urllib.request.Request(turl, headers={"User-Agent": "GeoCorpGIS/4.2"})
                    with urllib.request.urlopen(req, timeout=3.0) as resp:
                        raw = resp.read()
                        if resp.status == 200 and _is_valid_remote_tile(provider, raw):
                            pimg = Image.open(io.BytesIO(raw)).convert("RGB")
                            if delta == 0:
                                return tx, ty, pimg
                            scale = 1 << delta
                            sub_w = 256 / scale
                            ox = (tx & (scale - 1)) * sub_w
                            oy = (ty & (scale - 1)) * sub_w
                            return tx, ty, pimg.crop((ox, oy, ox + sub_w, oy + sub_w)).resize((256, 256), Image.Resampling.LANCZOS)
                except Exception:
                    continue
        fb = _render_fallback_raster_tile(provider, eff_zoom, tx, ty, "png")
        return tx, ty, Image.open(io.BytesIO(fb)).convert("RGB")

    mosaic_w = (tx2 - tx1 + 1) * 256
    mosaic_h = (ty2 - ty1 + 1) * 256
    mosaic = Image.new("RGB", (mosaic_w, mosaic_h))
    with ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS) as pool:
        for tx, ty, timg in pool.map(_get_tile_img, coords):
            mosaic.paste(timg, ((tx - tx1) * 256, (ty - ty1) * 256))

    crop_x = int(round(x_left - tx1 * 256))
    crop_y = int(round(y_top - ty1 * 256))
    cropped = mosaic.crop((crop_x, crop_y, crop_x + out_w, crop_y + out_h))

    ext = "jpg" if image_format.lower() in ("jpg", "jpeg") else "png"
    target_path = _unique_target_path(save_dir, f"{name}_z{eff_zoom}", ext)
    cropped.save(target_path, format="JPEG" if ext == "jpg" else "PNG", quality=95)
    size_bytes = os.path.getsize(target_path)

    return {
        "filename": os.path.basename(target_path),
        "save_path": target_path,
        "width": out_w,
        "height": out_h,
        "zoom": eff_zoom,
        "requested_zoom": zoom,
        "format": ext,
        "size_bytes": size_bytes,
    }


@router.post("/map-datasets/export-stitched-image")
def export_stitched_full_image(body: StitchedImageReq, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    if body.zoom < 0 or body.zoom > 25:
        raise HTTPException(status_code=422, detail="Zoom level must be 0..25")
    west = max(-180.0, min(180.0, body.west))
    east = max(-180.0, min(180.0, body.east))
    south = max(-85.05112878, min(85.05112878, body.south))
    north = max(-85.05112878, min(85.05112878, body.north))
    if west >= east or south >= north:
        raise HTTPException(status_code=422, detail="Invalid extent")

    return _stitch_extent_image(
        name=body.name,
        provider=body.provider,
        custom_tile_url=body.custom_tile_url,
        west=west,
        south=south,
        east=east,
        north=north,
        zoom=body.zoom,
        image_format=body.image_format,
        save_dir=get_save_dir(),
        max_dim=8192,
        auto_fit=body.auto_fit,
    )


@router.get("/map-datasets/download-saved-file")
def download_saved_file(filename: str, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    safe = os.path.basename(filename)
    full_path = os.path.join(get_save_dir(), safe)
    if not os.path.exists(full_path):
        raise HTTPException(status_code=404, detail="Saved file not found")
    low = safe.lower()
    if low.endswith(".zip"):
        media = "application/zip"
    elif low.endswith((".jpg", ".jpeg")):
        media = "image/jpeg"
    elif low.endswith(".mbtiles"):
        media = "application/vnd.sqlite3"
    elif low.endswith(".geojson"):
        media = "application/geo+json"
    else:
        media = "image/png"
    return FileResponse(full_path, media_type=media, filename=safe, headers={"X-Save-Path": full_path})


class DownloadFullBundleReq(BaseModel):
    name: str = "GeoCorp_Full_Bundle"
    provider: str = "google_satellite"
    layer_content: str = "satellite"
    custom_tile_url: str = ""
    west: float
    south: float
    east: float
    north: float
    min_zoom: int = 0
    max_zoom: int = 25
    tile_format: str = "png"
    custom_boundary: dict | None = None
    center_lat: float | None = None
    center_lon: float | None = None


@router.post("/map-datasets/download-full-bundle")
def start_full_bundle_download(body: DownloadFullBundleReq, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    west = max(-180.0, min(180.0, float(body.west)))
    east = max(-180.0, min(180.0, float(body.east)))
    south = max(-85.05112878, min(85.05112878, float(body.south)))
    north = max(-85.05112878, min(85.05112878, float(body.north)))
    if west >= east or south >= north:
        raise HTTPException(status_code=422, detail="Invalid extent: ensure West < East and South < North")
    if body.custom_boundary:
        try:
            _validate_boundary_crs(body.custom_boundary, "EPSG:4326")
        except Exception as e:
            raise HTTPException(status_code=422, detail=f"Invalid custom boundary CRS/geometry: {e}")

    min_z = max(0, min(22, int(body.min_zoom)))
    req_max_z = max(min_z, min(25, int(body.max_zoom)))
    native_target_z = min(22, req_max_z)

    c_lat = float(body.center_lat) if body.center_lat is not None else (south + north) / 2.0
    c_lon = float(body.center_lon) if body.center_lon is not None else (west + east) / 2.0
    c_lat = max(-85.05112878, min(85.05112878, c_lat))
    c_lon = max(-180.0, min(180.0, c_lon))

    max_whole_z = min_z
    for z in range(min_z, native_target_z + 1):
        if _count_bbox_tiles(west, south, east, north, min_z, z) <= 2500:
            max_whole_z = z
        else:
            break

    whole_tiles_by_zoom = _enumerate_xyz_tiles_by_zoom(west, south, east, north, min_z, max_whole_z, body.custom_boundary)
    whole_tile_count = sum(len(v) for v in whole_tiles_by_zoom.values())

    deep_tiles_by_zoom: dict[int, list[tuple[int, int, int]]] = {}
    deep_bounds = None
    if max_whole_z < native_target_z:
        d_lat = 0.0005
        d_lon = 0.0005
        dw = max(-180.0, c_lon - d_lon)
        de = min(180.0, c_lon + d_lon)
        ds_lat = max(-85.05112878, c_lat - d_lat)
        dn = min(85.05112878, c_lat + d_lat)
        deep_bounds = (dw, ds_lat, de, dn)
        deep_tiles_by_zoom = _enumerate_xyz_tiles_by_zoom(dw, ds_lat, de, dn, min_z, native_target_z, None)
    deep_tile_count = sum(len(v) for v in deep_tiles_by_zoom.values())

    total_work_units = max(1, whole_tile_count + deep_tile_count + 20)
    save_dir = get_save_dir()
    base_name = (body.name.strip() or "GeoCorp_Full_Bundle").replace(" ", "_")
    zip_path = _unique_target_path(save_dir, f"{base_name}_Full_Bundle", "zip")
    ds_id = f"ds-{uuid.uuid4().hex[:10]}"
    mbtiles_path = _unique_target_path(save_dir, f"{base_name}_z{min_z}_z{max_whole_z}", "mbtiles")
    job_id = f"job-{uuid.uuid4().hex[:10]}"
    started_at = time.monotonic()

    combined_z_totals: dict[int, int] = {}
    for z, lst in whole_tiles_by_zoom.items():
        combined_z_totals[z] = combined_z_totals.get(z, 0) + len(lst)
    for z, lst in deep_tiles_by_zoom.items():
        combined_z_totals[z] = combined_z_totals.get(z, 0) + len(lst)

    zoom_layers = [
        {"z": z, "total": combined_z_totals[z], "completed": 0, "status": "pending"}
        for z in sorted(combined_z_totals.keys())
    ]

    with DOWNLOAD_JOBS_LOCK:
        DOWNLOAD_JOBS[job_id] = {
            "job_id": job_id,
            "dataset_id": ds_id,
            "org_id": ctx["org_id"],
            "status": "running",
            "save_path": zip_path,
            "bundle_filename": os.path.basename(zip_path),
            "bundle_save_path": zip_path,
            "total_tiles": total_work_units,
            "completed_tiles": 0,
            "downloaded_bytes": 0,
            "percent": 0.0,
            "elapsed_seconds": 0.0,
            "eta_seconds": None,
            "bytes_per_sec": 0.0,
            "current_zoom": min_z,
            "min_zoom": min_z,
            "max_zoom": native_target_z,
            "zoom_layers": zoom_layers,
            "dataset": None,
            "error": None,
        }

    def _update_job(done_units: int, dl_bytes: int, cur_z: int):
        elapsed = max(0.05, time.monotonic() - started_at)
        rate = done_units / elapsed
        rem = max(0, total_work_units - done_units)
        eta = round(rem / rate, 1) if rate > 0 else None
        with DOWNLOAD_JOBS_LOCK:
            job = DOWNLOAD_JOBS[job_id]
            job["completed_tiles"] = min(total_work_units, done_units)
            job["downloaded_bytes"] = dl_bytes
            job["percent"] = round(min(99.5, (done_units / total_work_units) * 100.0), 1)
            job["elapsed_seconds"] = round(elapsed, 1)
            job["eta_seconds"] = eta
            job["bytes_per_sec"] = round(dl_bytes / elapsed, 1)
            job["current_zoom"] = cur_z
            for zl in job["zoom_layers"]:
                if zl["z"] < cur_z:
                    zl["completed"] = zl["total"]
                    zl["status"] = "done"
                elif zl["z"] == cur_z:
                    zl["status"] = "downloading"

    def _run_bundle():
        temp_files: list[str] = []
        try:
            ext_req = DownloadExtentReq(
                name=f"{base_name} (z{min_z}–z{max_whole_z})",
                provider=body.provider,
                layer_content=body.layer_content,
                custom_tile_url=body.custom_tile_url,
                west=west,
                south=south,
                east=east,
                north=north,
                min_zoom=min_z,
                max_zoom=max_whole_z,
                tile_format=body.tile_format,
                custom_boundary=body.custom_boundary,
            )

            def _cb_whole(comp, b_dl, cz, z_done, z_tot):
                _update_job(comp, b_dl, cz)

            primary_ds = _execute_extent_download(ext_req, ctx, mbtiles_path, ds_id, whole_tiles_by_zoom, _cb_whole)
            bytes_acc = primary_ds["size_bytes"]
            done_acc = whole_tile_count

            deep_mbtiles_path = None
            deep_ds = None
            if deep_tiles_by_zoom and deep_bounds:
                dw, ds_lat, de, dn = deep_bounds
                deep_ds_id = f"ds-{uuid.uuid4().hex[:10]}"
                deep_mbtiles_path = _unique_target_path(save_dir, f"{base_name}_Center_Deep_z{min_z}_z{native_target_z}", "mbtiles")
                deep_req = DownloadExtentReq(
                    name=f"{base_name} Deep Site (z{min_z}–z{native_target_z})",
                    provider=body.provider,
                    layer_content=body.layer_content,
                    custom_tile_url=body.custom_tile_url,
                    west=dw,
                    south=ds_lat,
                    east=de,
                    north=dn,
                    min_zoom=min_z,
                    max_zoom=native_target_z,
                    tile_format=body.tile_format,
                    custom_boundary=None,
                )

                def _cb_deep(comp, b_dl, cz, z_done, z_tot):
                    _update_job(done_acc + comp, bytes_acc + b_dl, cz)

                deep_ds = _execute_extent_download(deep_req, ctx, deep_mbtiles_path, deep_ds_id, deep_tiles_by_zoom, _cb_deep)
                bytes_acc += deep_ds["size_bytes"]
                done_acc += deep_tile_count

            _update_job(done_acc + 4, bytes_acc, native_target_z)
            overview_img = _stitch_extent_image(
                name=f"{base_name}_Full_Extent",
                provider=body.provider,
                custom_tile_url=body.custom_tile_url,
                west=west,
                south=south,
                east=east,
                north=north,
                zoom=req_max_z,
                image_format=body.tile_format,
                save_dir=save_dir,
                max_dim=3072,
                auto_fit=True,
            )
            temp_files.append(overview_img["save_path"])
            bytes_acc += overview_img["size_bytes"]

            _update_job(done_acc + 8, bytes_acc, req_max_z)
            half_span_deg = 0.00016 if req_max_z >= 23 else 0.00028
            cw = max(-180.0, c_lon - half_span_deg)
            ce = min(180.0, c_lon + half_span_deg)
            cs = max(-85.05112878, c_lat - half_span_deg)
            cn = min(85.05112878, c_lat + half_span_deg)
            if (east - west) <= (ce - cw) * 1.5 and (north - south) <= (cn - cs) * 1.5:
                cw, cs, ce, cn = west, south, east, north
            detail_img = _stitch_extent_image(
                name=f"{base_name}_Deep_Zoom",
                provider=body.provider,
                custom_tile_url=body.custom_tile_url,
                west=cw,
                south=cs,
                east=ce,
                north=cn,
                zoom=req_max_z,
                image_format=body.tile_format,
                save_dir=save_dir,
                max_dim=2048,
                auto_fit=True,
            )
            if detail_img["save_path"] != overview_img["save_path"]:
                temp_files.append(detail_img["save_path"])
                bytes_acc += detail_img["size_bytes"]

            _update_job(done_acc + 12, bytes_acc, req_max_z)
            center_terrain = get_terrain_info(c_lat, c_lon, float(req_max_z))
            grid_rows = []
            steps = 8
            for r_i in range(steps):
                g_lat = south + (north - south) * (r_i / max(1, steps - 1))
                for c_i in range(steps):
                    g_lon = west + (east - west) * (c_i / max(1, steps - 1))
                    row_ti = get_terrain_info(g_lat, g_lon, float(req_max_z))
                    row_ti.pop("accuracy_metadata", None)
                    grid_rows.append(row_ti)

            terrain_csv_buf = io.StringIO()
            if grid_rows:
                writer = csv.DictWriter(terrain_csv_buf, fieldnames=list(grid_rows[0].keys()))
                writer.writeheader()
                writer.writerows(grid_rows)

            _update_job(done_acc + 16, bytes_acc, req_max_z)
            with get_conn() as conn:
                comp_rows = conn.execute(
                    "SELECT id, name, category, status, registration_number, contact_person, telephone, email, website, address, city, region, postal_code, country, description, latitude, longitude, custom_fields_json, updated_at FROM companies WHERE organization_id = ? AND is_archived = 0",
                    (ctx["org_id"],),
                ).fetchall()

            features = []
            comp_csv_buf = io.StringIO()
            comp_writer = csv.writer(comp_csv_buf)
            comp_writer.writerow(["id", "name", "category", "status", "in_extent", "latitude", "longitude", "city", "country", "address", "telephone", "email", "website"])
            for r in comp_rows:
                lat_v = r["latitude"]
                lon_v = r["longitude"]
                in_ext = bool(lat_v is not None and lon_v is not None and south <= lat_v <= north and west <= lon_v <= east)
                comp_writer.writerow([
                    r["id"], r["name"], r["category"], r["status"], in_ext,
                    lat_v, lon_v, r["city"], r["country"], r["address"], r["telephone"], r["email"], r["website"],
                ])
                if lat_v is not None and lon_v is not None:
                    features.append({
                        "type": "Feature",
                        "properties": {
                            "id": r["id"], "name": r["name"], "category": r["category"],
                            "status": r["status"], "in_extent": in_ext, "city": r["city"], "country": r["country"],
                        },
                        "geometry": {"type": "Point", "coordinates": [lon_v, lat_v]},
                    })

            companies_fc = {"type": "FeatureCollection", "features": features}
            boundary_fc = _normalize_geojson(body.custom_boundary) if body.custom_boundary else {
                "type": "FeatureCollection",
                "features": [{
                    "type": "Feature",
                    "properties": {"name": base_name, "crs": "EPSG:4326"},
                    "geometry": {"type": "Polygon", "coordinates": [[[west, south], [east, south], [east, north], [west, north], [west, south]]]},
                }],
            }

            manifest = {
                "bundle_name": base_name,
                "created_at": now_iso(),
                "provider": body.provider,
                "extent": {"west": round(west, 7), "south": round(south, 7), "east": round(east, 7), "north": round(north, 7)},
                "center": {"lat": round(c_lat, 7), "lon": round(c_lon, 7), "zoom": req_max_z},
                "spatial_accuracy": {
                    "coordinate_crs": "EPSG:4326",
                    "map_projection_crs": "EPSG:3857",
                    "internal_coordinate_precision": ">= 7 decimal places (~0.011 m numerical increment in latitude)",
                    "satellite_imagery": "Resolution and positional accuracy depend on tile provider and coverage.",
                    "terrain_vs_dem": "Visual terrain basemaps are cartographic only; elevation/slope/aspect in terrain/ come from AWS Terrarium DEM (~30m, bilinear).",
                    "geojson_topojson": "Original coordinates and properties preserved in EPSG:4326.",
                    "mbtiles": "Tile resolution depends on original source and zoom levels (EPSG:3857 TMS).",
                    "boundary_crs_validated": True,
                },
                "images": {
                    "full_extent": {k: v for k, v in overview_img.items() if k != "save_path"},
                    "deep_zoom_closeup": {k: v for k, v in detail_img.items() if k != "save_path"},
                },
                "mbtiles": {
                    "whole_extent": {"file": os.path.basename(mbtiles_path), "min_zoom": min_z, "max_zoom": max_whole_z, "tiles": whole_tile_count},
                    "deep_site_z0_z22": {"file": os.path.basename(deep_mbtiles_path), "min_zoom": min_z, "max_zoom": native_target_z, "tiles": deep_tile_count} if deep_mbtiles_path else None,
                },
                "terrain": center_terrain,
                "companies_total": len(comp_rows),
                "companies_in_extent": sum(1 for f in features if f["properties"]["in_extent"]),
            }

            _update_job(done_acc + 18, bytes_acc, req_max_z)
            with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.write(overview_img["save_path"], arcname=f"images/{overview_img['filename']}")
                if detail_img["save_path"] != overview_img["save_path"]:
                    zf.write(detail_img["save_path"], arcname=f"images/{detail_img['filename']}")
                zf.write(mbtiles_path, arcname=f"tiles/{os.path.basename(mbtiles_path)}")
                if deep_mbtiles_path and os.path.exists(deep_mbtiles_path):
                    zf.write(deep_mbtiles_path, arcname=f"tiles/{os.path.basename(deep_mbtiles_path)}")
                zf.writestr("terrain/terrain_center.json", json.dumps(center_terrain, indent=2))
                zf.writestr("terrain/terrain_grid.csv", terrain_csv_buf.getvalue())
                zf.writestr("data/companies.geojson", json.dumps(companies_fc, indent=2))
                zf.writestr("data/companies.csv", comp_csv_buf.getvalue())
                zf.writestr("data/boundary.geojson", json.dumps(boundary_fc, indent=2))
                zf.writestr("manifest.json", json.dumps(manifest, indent=2))

            for tf in temp_files:
                if os.path.exists(tf):
                    try:
                        os.remove(tf)
                    except Exception:
                        pass

            zip_size = os.path.getsize(zip_path)
            elapsed = round(time.monotonic() - started_at, 1)
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "completed"
                job["completed_tiles"] = total_work_units
                job["downloaded_bytes"] = zip_size
                job["percent"] = 100.0
                job["elapsed_seconds"] = elapsed
                job["eta_seconds"] = 0.0
                job["current_zoom"] = native_target_z
                for zl in job["zoom_layers"]:
                    zl["completed"] = zl["total"]
                    zl["status"] = "done"
                job["dataset"] = deep_ds or primary_ds
                job["manifest"] = manifest
        except Exception as exc:
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "failed"
                job["error"] = str(exc)

    threading.Thread(target=_run_bundle, daemon=True).start()
    with DOWNLOAD_JOBS_LOCK:
        return dict(DOWNLOAD_JOBS[job_id])


class LookupPlaceReq(BaseModel):
    query: str


def _simplify_ring(ring: list, max_pts: int = 120) -> list:
    if len(ring) <= max_pts:
        return ring
    step = max(1, len(ring) // max_pts)
    out = ring[::step]
    if out[-1] != ring[-1]:
        out.append(ring[-1])
    return out


def _simplify_geojson_geom(geom: dict) -> dict:
    gt = geom.get("type")
    coords = geom.get("coordinates")
    if gt == "Polygon" and isinstance(coords, list):
        return {"type": "Polygon", "coordinates": [_simplify_ring(r) for r in coords[:4]]}
    if gt == "MultiPolygon" and isinstance(coords, list):
        # Keep up to 12 largest polygons simplified for fast boundary clipping
        polys = sorted(coords, key=lambda p: len(p[0]) if p else 0, reverse=True)[:12]
        return {"type": "MultiPolygon", "coordinates": [[_simplify_ring(r, 80) for r in p[:2]] for p in polys]}
    return geom


@router.post("/map-datasets/lookup-place")
def lookup_country_or_place(body: LookupPlaceReq):
    q = body.query.strip()
    if not q:
        raise HTTPException(status_code=422, detail="Please enter a country, region, or city name")
    import urllib.parse
    url = f"https://nominatim.openstreetmap.org/search?q={urllib.parse.quote(q)}&format=json&polygon_geojson=1&limit=5"
    results = []
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "GeoCorpGIS/4.2 (contact@geocorp.io)"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            results = json.loads(resp.read().decode("utf-8"))
    except Exception:
        results = []

    if not results:
        # Offline / rate-limit fallback: match against cached Natural Earth 50m countries GeoJSON
        try:
            from .providers import _load_natural_earth_dataset
            ne_countries = _load_natural_earth_dataset("countries")
            ql = q.lower()
            for feat in ne_countries.get("features", []):
                props = feat.get("properties") or {}
                names = [str(props.get(k) or "").lower() for k in ("NAME", "NAME_LONG", "ADMIN", "SOVEREIGNT", "ISO_A2", "ISO_A3")]
                if ql in names or any(ql == n for n in names):
                    fc = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"name": props.get("NAME", q)}, "geometry": feat["geometry"]}]}
                    b = _geojson_bounds_and_validate(fc)
                    return {
                        "name": q,
                        "display_name": props.get("NAME_LONG") or props.get("NAME") or q,
                        "west": round(b[0], 7),
                        "south": round(b[1], 7),
                        "east": round(b[2], 7),
                        "north": round(b[3], 7),
                        "boundary_geojson": fc,
                    }
        except Exception:
            pass
        raise HTTPException(status_code=404, detail=f"No country or location found for '{q}'")

    # Prefer administrative boundary / Polygon / MultiPolygon over point nodes
    poly_matches = [
        r for r in results
        if isinstance(r.get("geojson"), dict) and r["geojson"].get("type") in ("Polygon", "MultiPolygon")
    ]
    boundary_matches = [r for r in poly_matches if r.get("class") == "boundary"]
    item = (boundary_matches or poly_matches or results)[0]
    bb = item.get("boundingbox") or []
    if len(bb) < 4:
        raise HTTPException(status_code=422, detail="Location has no bounding box")
    south = max(-85.0511, float(bb[0]))
    north = min(85.0511, float(bb[1]))
    west = max(-180.0, float(bb[2]))
    east = min(180.0, float(bb[3]))

    geom = item.get("geojson")
    boundary_fc = None
    if isinstance(geom, dict) and geom.get("type") in ("Polygon", "MultiPolygon"):
        boundary_fc = {
            "type": "FeatureCollection",
            "features": [{
                "type": "Feature",
                "properties": {"name": item.get("display_name", q)},
                "geometry": _simplify_geojson_geom(geom),
            }],
        }

    return {
        "name": q,
        "display_name": item.get("display_name", q),
        "west": round(west, 7),
        "south": round(south, 7),
        "east": round(east, 7),
        "north": round(north, 7),
        "boundary_geojson": boundary_fc,
    }


class CountryPlanReq(BaseModel):
    west: float
    south: float
    east: float
    north: float
    min_zoom: int = 0
    max_zoom: int = 22
    max_tiles_per_part: int = 50000


@router.post("/map-datasets/country-plan")
def plan_country_download(body: CountryPlanReq):
    if body.min_zoom < 0 or body.max_zoom > 22 or body.min_zoom > body.max_zoom:
        raise HTTPException(status_code=422, detail="Zoom levels must be 0..22")
    west = max(-180.0, min(180.0, body.west))
    east = max(-180.0, min(180.0, body.east))
    south = max(-85.05112878, min(85.05112878, body.south))
    north = max(-85.05112878, min(85.05112878, body.north))
    if west >= east or south >= north:
        raise HTTPException(status_code=422, detail="Invalid extent")

    total_tiles = _count_bbox_tiles(west, south, east, north, body.min_zoom, body.max_zoom)
    est_bytes = total_tiles * 14000

    # Find deepest zoom level that fits in a single batch (<= 250,000 tiles)
    max_single_file_zoom = body.min_zoom
    for z in range(body.min_zoom, 23):
        if _count_bbox_tiles(west, south, east, north, body.min_zoom, z) <= 250000:
            max_single_file_zoom = z
        else:
            break

    # Partition grid into manageable parts at body.max_zoom
    part_cap = max(1000, min(250000, body.max_tiles_per_part))
    total_parts = max(1, math.ceil(total_tiles / part_cap))
    cols = max(1, math.ceil(math.sqrt(total_parts)))
    rows = max(1, math.ceil(total_parts / cols))

    parts = []
    if total_parts <= 400:
        lon_step = (east - west) / cols
        lat_step = (north - south) / rows
        idx = 1
        for r in range(rows):
            for c in range(cols):
                pw = round(west + c * lon_step, 7)
                pe = round(west + (c + 1) * lon_step, 7) if c < cols - 1 else round(east, 7)
                ps = round(south + r * lat_step, 7)
                pn = round(south + (r + 1) * lat_step, 7) if r < rows - 1 else round(north, 7)
                p_tiles = _count_bbox_tiles(pw, ps, pe, pn, body.min_zoom, body.max_zoom)
                parts.append({
                    "part_index": idx,
                    "west": pw,
                    "south": ps,
                    "east": pe,
                    "north": pn,
                    "tile_count": p_tiles,
                })
                idx += 1

    return {
        "total_tiles": total_tiles,
        "estimated_bytes": est_bytes,
        "fits_single_file": total_tiles <= 250000,
        "max_single_file_zoom": max_single_file_zoom,
        "total_parts": len(parts) if parts else total_parts,
        "grid_cols": cols,
        "grid_rows": rows,
        "parts": parts[:64],
    }


@router.post("/map-datasets/extent-estimate")
def estimate_extent(body: ExtentEstimateReq):
    if body.min_zoom < 0 or body.max_zoom > 22 or body.min_zoom > body.max_zoom:
        raise HTTPException(status_code=422, detail="Zoom levels must be 0..22 and min_zoom <= max_zoom")
    if body.zoom_levels is not None and any(int(z) < 0 or int(z) > 22 for z in body.zoom_levels):
        raise HTTPException(status_code=422, detail="Zoom levels must be 0..22")
    # An empty zoom_levels list is allowed here: totals become 0 while per-level counts
    # still come back so the UI can render the chips. (Downloads reject empty selections.)
    west = max(-180.0, min(180.0, body.west))
    east = max(-180.0, min(180.0, body.east))
    south = max(-85.05112878, min(85.05112878, body.south))
    north = max(-85.05112878, min(85.05112878, body.north))
    if west >= east or south >= north:
        raise HTTPException(status_code=422, detail="Invalid geographic extent: ensure West < East and South < North")

    enabled = _effective_zooms(body.min_zoom, body.max_zoom, body.zoom_levels)
    # Per-level counts cover the FULL range (so the UI can show counts on excluded levels too);
    # the total only sums the enabled selection.
    per_zoom = [
        {"zoom": z, "tile_count": _count_bbox_tiles(west, south, east, north, z, z)}
        for z in range(body.min_zoom, body.max_zoom + 1)
    ]
    total = sum(row["tile_count"] for row in per_zoom if row["zoom"] in set(enabled))
    max_single_zoom = body.min_zoom
    for z in range(body.min_zoom, 23) if enabled else []:
        if _count_bbox_tiles(west, south, east, north, body.min_zoom, z, body.zoom_levels) <= 250000:
            max_single_zoom = z
        else:
            break
    return {
        "tile_count": total,
        "estimated_bytes": total * 14000,
        "free_disk_bytes": shutil.disk_usage(get_save_dir()).free,
        "crs": "EPSG:3857",
        "tms_ordering": True,
        "within_limit": total * 14000 < shutil.disk_usage(get_save_dir()).free,
        "max_single_file_zoom": max_single_zoom,
        "per_zoom": per_zoom,
        "enabled_zooms": enabled,
    }


class SavePathReq(BaseModel):
    save_dir: str


@router.get("/map-datasets/save-path")
def read_save_path(ctx: dict = Depends(get_auth_context)):
    return {"save_dir": get_save_dir()}


@router.put("/map-datasets/save-path")
def update_save_path(body: SavePathReq, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    if not body.save_dir.strip():
        raise HTTPException(status_code=422, detail="Save path cannot be empty")
    try:
        saved = set_save_dir(body.save_dir)
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Cannot create or access save path: {e}")
    return {"save_dir": saved}


def _execute_extent_download(
    body: DownloadExtentReq,
    ctx: dict,
    mbtiles_path: str,
    ds_id: str,
    tiles_by_zoom: dict[int, list[tuple[int, int, int]]],
    progress_cb=None,
    control_state: dict | None = None,
) -> dict:
    west = max(-180.0, min(180.0, body.west))
    east = max(-180.0, min(180.0, body.east))
    south = max(-85.05112878, min(85.05112878, body.south))
    north = max(-85.05112878, min(85.05112878, body.north))
    fmt = "jpg" if body.tile_format.lower() in ("jpg", "jpeg") else "png"

    # Check disk capacity dynamically instead of arbitrary tile caps
    free_bytes = shutil.disk_usage(os.path.dirname(mbtiles_path) or get_save_dir()).free
    if free_bytes < 50 * 1024 * 1024:
        raise HTTPException(status_code=507, detail="Insufficient disk space (< 50 MB free)")

    mb_conn = sqlite3.connect(mbtiles_path)
    try:
        mb_conn.executescript("""
            CREATE TABLE IF NOT EXISTS metadata (name TEXT, value TEXT);
            CREATE TABLE IF NOT EXISTS tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
            CREATE UNIQUE INDEX IF NOT EXISTS tile_index ON tiles (zoom_level, tile_column, tile_row);
        """)
        attr_map = {p["id"]: p["attribution"] for p in PROVIDER_CATALOG}
        attribution = attr_map.get(body.provider, f"GeoCorp GIS ({body.provider})")
        mb_conn.execute("DELETE FROM metadata")
        meta_rows = [
            ("name", body.name),
            ("type", "baselayer"),
            ("version", "1.2"),
            ("description", f"{body.layer_content} layer from {body.provider}"),
            ("format", fmt),
            ("bounds", f"{west},{south},{east},{north}"),
            ("minzoom", str(body.min_zoom)),
            ("maxzoom", str(body.max_zoom)),
            ("crs", "EPSG:3857"),
            ("scheme", "tms"),
            ("attribution", attribution),
        ]
        mb_conn.executemany("INSERT INTO metadata VALUES (?, ?)", meta_rows)

        # Resume after an outage: rows the previous run could only fill with a
        # fallback (parent upscale / placeholder) are deleted so this run
        # refetches them as real provider tiles.
        prior_fallback: set[tuple[int, int, int]] = set()
        try:
            with get_conn() as dconn:
                prow = dconn.execute("SELECT coverage_json FROM map_datasets WHERE id = ?", (ds_id,)).fetchone()
            if prow:
                for k in (json.loads(prow[0] or "{}").get("fallback_tiles") or [])[:50000]:
                    try:
                        prior_fallback.add((int(k[0]), int(k[1]), int(k[2])))
                    except Exception:
                        continue
        except Exception:
            prior_fallback = set()
        if prior_fallback:
            mb_conn.executemany(
                "DELETE FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?",
                [(tz, tx, _xyz_to_tms_y(tz, ty)) for tz, tx, ty in prior_fallback],
            )
            mb_conn.commit()

        # Duplicate detection: load existing (z, x, tms_y) keys so incremental updates / resumes skip already-downloaded tiles
        existing_keys = set(mb_conn.execute("SELECT zoom_level, tile_column, tile_row FROM tiles").fetchall())

        fetched_live = 0
        upscaled_from_parent = 0
        rendered_fallback = 0
        duplicate_skipped = 0
        completed = 0
        downloaded_bytes = 0
        repaired_tiles = 0
        expected_tiles = sum(len(v) for v in tiles_by_zoom.values())
        # Tiles whose live fetch failed are deferred to the repair phase below
        pending_retry: list[tuple[int, int, int]] = []
        # XYZ keys currently filled with fallback content (recorded in coverage
        # so a later run refetches them for real).
        fallback_keys: set[tuple[int, int, int]] = set()

        # Tiles land in the MBTiles file almost immediately: commit every 20
        # inserts or 1 second, whichever comes first (plus zoom/final flushes).
        last_commit_n = 0
        last_commit_t = time.monotonic()

        def _maybe_commit(force: bool = False) -> None:
            nonlocal last_commit_n, last_commit_t
            if force or (completed - last_commit_n >= 20) or (time.monotonic() - last_commit_t >= 1.0):
                mb_conn.commit()
                last_commit_n = completed
                last_commit_t = time.monotonic()

        # Progress is throttled: the job API is polled by clients anyway, and
        # skipping most per-tile callbacks removes lock contention between the
        # 16+ worker threads (does not affect what is downloaded).
        last_prog = 0.0

        def _report(tz: int, z_done: int, z_total: int) -> None:
            nonlocal last_prog
            if not progress_cb:
                return
            now_t = time.monotonic()
            if now_t - last_prog >= 0.1 or completed >= expected_tiles:
                last_prog = now_t
                progress_cb(completed, downloaded_bytes, tz, z_done, z_total)

        def _insert_tile(tz: int, x: int, y_xyz: int, tile_bytes: bytes) -> None:
            tms_y = _xyz_to_tms_y(tz, y_xyz)
            mb_conn.execute(
                "INSERT OR IGNORE INTO tiles (zoom_level, tile_column, tile_row, tile_data) VALUES (?, ?, ?, ?)",
                (tz, x, tms_y, sqlite3.Binary(tile_bytes)),
            )

        def _apply_fallback_policy(tz: int, x: int, y_xyz: int) -> bytes | None:
            """Last resort for tiles the provider never served: parent upscale or procedural placeholder."""
            nonlocal upscaled_from_parent, rendered_fallback
            if body.native_only:
                return None
            upscaled = _upscale_from_parent_tile(mb_conn, tz, x, y_xyz, fmt)
            if upscaled:
                upscaled_from_parent += 1
                fallback_keys.add((tz, x, y_xyz))
                return upscaled
            rendered_fallback += 1
            fallback_keys.add((tz, x, y_xyz))
            return _render_fallback_raster_tile(body.provider, tz, x, y_xyz, fmt)

        def _fetch_one(item: tuple[int, int, int]) -> tuple[int, int, int, bytes | None, bool, bool, bool]:
            """Returns (z, x, y, tile_bytes, was_live, was_dup, needs_retry)."""
            z, x, y_xyz = item
            tms_y = _xyz_to_tms_y(z, y_xyz)
            if (z, x, tms_y) in existing_keys:
                return z, x, y_xyz, None, False, True, False

            if body.provider == "terrarium_hillshade":
                raw_hs = render_terrarium_hillshade_tile(z, x, y_xyz)
                if raw_hs:
                    return z, x, y_xyz, raw_hs, True, False, False
                return z, x, y_xyz, None, False, False, True

            if body.provider == "geocorp_offline":
                # Procedural offline raster — no network involved; fallback policy applies directly
                return z, x, y_xyz, None, False, False, False

            raw = _fetch_remote_tile(
                body.provider,
                z,
                x,
                y_xyz,
                imagery_date=body.imagery_date or "",
                custom_tpl=body.custom_tile_url if body.provider == "custom_xyz" else "",
                attempts=2,
            )
            if raw:
                # Re-encode inside the worker so the main thread only inserts
                # rows (parallelizes CPU work; same output bytes as before).
                if body.provider != "terrarium_hillshade":
                    raw = _reencode_tile_bytes(raw, fmt)
                return z, x, y_xyz, raw, True, False, False
            return z, x, y_xyz, None, False, False, True

        with ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS) as pool:
            for z in sorted(tiles_by_zoom.keys()):
                z_tiles = tiles_by_zoom[z]
                z_completed = 0
                # Process in chunks for cooperative pause/cancel & low memory footprint
                chunk_size = 64
                for start_i in range(0, len(z_tiles), chunk_size):
                    while control_state and control_state.get("paused") and not control_state.get("cancelled"):
                        time.sleep(0.25)
                    if control_state and control_state.get("cancelled"):
                        mb_conn.commit()
                        raise InterruptedError("Download cancelled by user")

                    chunk = z_tiles[start_i:start_i + chunk_size]
                    for tz, x, y_xyz, tile_bytes, was_live, was_dup, needs_retry in pool.map(_fetch_one, chunk):
                        if was_dup:
                            duplicate_skipped += 1
                            completed += 1
                            z_completed += 1
                            _report(tz, z_completed, len(z_tiles))
                            continue

                        if needs_retry:
                            # Defer to the multi-round repair phase so no tile is silently dropped
                            pending_retry.append((tz, x, y_xyz))
                            continue

                        if was_live and tile_bytes:
                            fetched_live += 1
                        else:
                            tile_bytes = _apply_fallback_policy(tz, x, y_xyz)
                            if tile_bytes is None:
                                completed += 1
                                z_completed += 1
                                _report(tz, z_completed, len(z_tiles))
                                continue

                        completed += 1
                        z_completed += 1
                        downloaded_bytes += len(tile_bytes)
                        _insert_tile(tz, x, y_xyz, tile_bytes)
                        _maybe_commit()
                        _report(tz, z_completed, len(z_tiles))
                _maybe_commit(force=True)

            # ------------------------------------------------------------------
            # Repair phase: re-fetch every failed tile in multiple rounds with
            # backoff until the pyramid is complete (nothing silently missing).
            # ------------------------------------------------------------------
            max_repair_rounds = 3
            outage_mode = False
            still_pending = pending_retry
            for rnd in range(max_repair_rounds):
                if not still_pending:
                    break
                while control_state and control_state.get("paused") and not control_state.get("cancelled"):
                    time.sleep(0.25)
                if control_state and control_state.get("cancelled"):
                    mb_conn.commit()
                    raise InterruptedError("Download cancelled by user")

                def _retry_one(item: tuple[int, int, int]) -> tuple[int, int, int, bytes | None]:
                    tz, x, y_xyz = item
                    raw = _fetch_remote_tile(
                        body.provider,
                        tz,
                        x,
                        y_xyz,
                        imagery_date=body.imagery_date or "",
                        custom_tpl=body.custom_tile_url if body.provider == "custom_xyz" else "",
                        attempts=2,
                    )
                    if raw and body.provider != "terrarium_hillshade":
                        raw = _reencode_tile_bytes(raw, fmt)
                    return tz, x, y_xyz, raw

                round_failed: list[tuple[int, int, int]] = []
                for tz, x, y_xyz, raw in pool.map(_retry_one, still_pending):
                    if raw:
                        fetched_live += 1
                        repaired_tiles += 1
                        completed += 1
                        downloaded_bytes += len(raw)
                        _insert_tile(tz, x, y_xyz, raw)
                        _maybe_commit()
                    else:
                        round_failed.append((tz, x, y_xyz))
                    _report(body.max_zoom, completed, expected_tiles)
                _maybe_commit(force=True)
                all_failed_round = len(round_failed) == len(still_pending)
                still_pending = round_failed
                if still_pending and all_failed_round and len(still_pending) >= 10 and not outage_mode:
                    # Everything still pending failed this round — almost certainly a
                    # connectivity outage, not bad tiles. Keep the job alive with
                    # longer backoff so it resumes by itself when the internet returns.
                    outage_mode = True
                    max_repair_rounds = 8
                if still_pending and rnd < max_repair_rounds - 1:
                    if outage_mode:
                        time.sleep(min(30.0, 2.0 * (2 ** rnd)))
                    else:
                        time.sleep(0.75 * (rnd + 1))

            # Tiles the provider never served after all repair rounds: upscale or placeholder
            # (native-only mode intentionally leaves them absent so gaps stay visible).
            for tz, x, y_xyz in still_pending:
                tile_bytes = _apply_fallback_policy(tz, x, y_xyz)
                if tile_bytes is None:
                    continue
                completed += 1
                downloaded_bytes += len(tile_bytes)
                _insert_tile(tz, x, y_xyz, tile_bytes)
            _maybe_commit(force=True)

        actual_tile_count = mb_conn.execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
        missing_tiles = max(0, expected_tiles - actual_tile_count)
    finally:
        mb_conn.close()

    size_bytes = os.path.getsize(mbtiles_path)
    role = body.layer_role or body.layer_content or "custom"
    coverage = {
        "minzoom": body.min_zoom,
        "maxzoom": body.max_zoom,
        "zoom_levels": body.zoom_levels,  # None = full range; else the user's per-zoom selection
        # XYZ keys filled with fallback content this run — the next run deletes
        # and refetches them so an interrupted download resumes with real tiles.
        "fallback_tiles": [[z, x, y] for z, x, y in sorted(fallback_keys)][:50000],
        "bounds": [west, south, east, north],
        "crs": "EPSG:3857",
        "tile_format": fmt,
        "tms_ordering": True,
        "pyramid_ordered": True,
        "provider": body.provider,
        "attribution": attribution,
        "imagery_date": body.imagery_date or None,
        "layer_content": body.layer_content,
        "layer_role": role,
        "z_index": body.z_index,
        "opacity": body.opacity,
        "tile_count": actual_tile_count,
        "expected_tiles": expected_tiles,
        "missing_tiles": missing_tiles,
        "repaired_tiles": repaired_tiles,
        "fetched_live": fetched_live,
        "duplicate_skipped": duplicate_skipped,
        "upscaled_from_parent": upscaled_from_parent,
        "rendered_fallback": rendered_fallback,
        "native_only": body.native_only,
        "mbtiles_file": os.path.basename(mbtiles_path),
        "save_path": mbtiles_path,
        "accuracy_note": "MBTiles resolution & positional accuracy depend on original tile source and zoom levels (EPSG:3857 TMS).",
    }
    boundary_fc = _normalize_geojson(body.custom_boundary) if body.custom_boundary else {}

    ts = now_iso()
    with get_conn() as conn:
        existing_ds = conn.execute("SELECT id FROM map_datasets WHERE id = ? AND organization_id = ?", (ds_id, ctx["org_id"])).fetchone()
        if existing_ds:
            conn.execute(
                "UPDATE map_datasets SET size_bytes = ?, coverage_json = ?, geojson_data = ? WHERE id = ?",
                (size_bytes, json.dumps(coverage), json.dumps(boundary_fc), ds_id),
            )
            write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.update_extent", "map_dataset", ds_id, coverage)
        else:
            conn.execute(
                "INSERT INTO map_datasets VALUES (?, ?, ?, 'mbtiles', ?, 1, ?, ?, ?)",
                (ds_id, ctx["org_id"], body.name, size_bytes, json.dumps(coverage), json.dumps(boundary_fc), ts),
            )
            write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.download_extent", "map_dataset", ds_id, coverage)

    return {
        "id": ds_id,
        "name": body.name,
        "format": "mbtiles",
        "size_bytes": size_bytes,
        "is_active": True,
        "coverage": coverage,
        "geojson_data": boundary_fc,
    }


def _persist_job(job: dict, job_type: str = "extent_download", payload: dict | None = None):
    try:
        state_copy = {k: v for k, v in job.items() if k != "_control"}
        ts = now_iso()
        with get_conn() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO download_jobs
                (job_id, organization_id, dataset_id, job_type, status, payload_json, state_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM download_jobs WHERE job_id = ?), ?), ?)
                """,
                (
                    job["job_id"],
                    job["org_id"],
                    job.get("dataset_id"),
                    job_type,
                    job["status"],
                    json.dumps(payload or {}),
                    json.dumps(state_copy),
                    job["job_id"],
                    ts,
                    ts,
                ),
            )
    except Exception:
        pass


def _sanitize_pack_name(name: str) -> str:
    return "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in (name or "").strip()) or "Offline_Map_Pack"


def _resolve_download_target(body: "DownloadExtentReq", save_dir: str) -> tuple[str, str]:
    """Resolve (dataset_id, target_mbtiles_path) for an extent download.

    With ``exact_filename=True`` the file name is fixed (e.g. 02_Satellite_Imagery.mbtiles),
    so repeated runs resume into the same file and fill any missing tiles; the dataset id
    is deterministic so the registered layer is updated instead of duplicated.
    """
    if body.update_dataset_id:
        ds_id = body.update_dataset_id
        existing_path = _resolve_mbtiles_path(ds_id)
        if existing_path and os.path.exists(existing_path):
            return ds_id, existing_path
        if body.exact_filename:
            return ds_id, os.path.join(save_dir, f"{_sanitize_pack_name(body.name)}.mbtiles")
        return ds_id, _unique_target_path(save_dir, body.name or "Offline_Map_Pack", "mbtiles")
    if body.exact_filename:
        base = _sanitize_pack_name(body.name)
        ds_id = f"ds-{uuid.uuid5(uuid.NAMESPACE_URL, f'geocorp-exact:{base}')}"
        return ds_id, os.path.join(save_dir, f"{base}.mbtiles")
    ds_id = f"ds-{uuid.uuid4().hex[:10]}"
    return ds_id, _unique_target_path(save_dir, body.name or "Offline_Map_Pack", "mbtiles")


@router.post("/map-datasets/download-jobs")
def start_download_job(body: DownloadExtentReq, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    if body.min_zoom < 0 or body.max_zoom > 22 or body.min_zoom > body.max_zoom:
        raise HTTPException(status_code=422, detail="Invalid zoom range (0..22)")
    west = max(-180.0, min(180.0, body.west))
    east = max(-180.0, min(180.0, body.east))
    south = max(-85.05112878, min(85.05112878, body.south))
    north = max(-85.05112878, min(85.05112878, body.north))
    if west >= east or south >= north:
        raise HTTPException(status_code=422, detail="Invalid bounds: ensure West < East and South < North")
    if body.custom_boundary:
        try:
            _validate_boundary_crs(body.custom_boundary, "EPSG:4326")
        except Exception as e:
            raise HTTPException(status_code=422, detail=f"Invalid custom boundary CRS/geometry: {e}")

    tiles_by_zoom = _enumerate_xyz_tiles_by_zoom(west, south, east, north, body.min_zoom, body.max_zoom, body.custom_boundary)
    if body.zoom_levels is not None:
        if not body.zoom_levels:
            raise HTTPException(status_code=422, detail="No zoom levels selected — include at least one level")
        enabled_z = set(_effective_zooms(body.min_zoom, body.max_zoom, body.zoom_levels))
        tiles_by_zoom = {z: lst for z, lst in tiles_by_zoom.items() if z in enabled_z}
        if not tiles_by_zoom:
            raise HTTPException(status_code=422, detail="Selected zoom levels fall outside the min/max range")
    total_tiles = sum(len(v) for v in tiles_by_zoom.values())
    save_dir = get_save_dir()
    free_bytes = shutil.disk_usage(save_dir).free
    if total_tiles * 14000 > free_bytes:
        raise HTTPException(status_code=507, detail=f"Estimated download size ({(total_tiles * 14000) / 1e9:.2f} GB) exceeds free disk space ({free_bytes / 1e9:.2f} GB)")

    ds_id, target_path = _resolve_download_target(body, save_dir)
    job_id = f"job-{uuid.uuid4().hex[:10]}"
    started_at = time.monotonic()

    zoom_layers = [
        {"z": z, "total": len(tiles_by_zoom[z]), "completed": 0, "status": "pending"}
        for z in sorted(tiles_by_zoom.keys())
    ]
    control_state = {"paused": False, "cancelled": False}

    with DOWNLOAD_JOBS_LOCK:
        DOWNLOAD_JOBS[job_id] = {
            "job_id": job_id,
            "dataset_id": ds_id,
            "org_id": ctx["org_id"],
            "name": body.name,
            "status": "running",
            "save_path": target_path,
            "total_tiles": total_tiles,
            "completed_tiles": 0,
            "downloaded_bytes": 0,
            "percent": 0.0,
            "elapsed_seconds": 0.0,
            "eta_seconds": None,
            "bytes_per_sec": 0.0,
            "current_zoom": body.min_zoom,
            "min_zoom": body.min_zoom,
            "max_zoom": body.max_zoom,
            "zoom_levels": body.zoom_levels,
            "zoom_layers": zoom_layers,
            "dataset": None,
            "error": None,
            "_control": control_state,
        }
        _persist_job(DOWNLOAD_JOBS[job_id], "extent_download", body.model_dump())

    def _run():
        def _on_progress(completed: int, dl_bytes: int, cur_z: int, z_done: int, z_total: int):
            elapsed = max(0.05, time.monotonic() - started_at)
            rate_tiles = completed / elapsed
            remaining_tiles = max(0, total_tiles - completed)
            eta = round(remaining_tiles / rate_tiles, 1) if rate_tiles > 0 else None
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["completed_tiles"] = completed
                job["downloaded_bytes"] = dl_bytes
                job["percent"] = round((completed / max(1, total_tiles)) * 100.0, 1)
                job["elapsed_seconds"] = round(elapsed, 1)
                job["eta_seconds"] = eta
                job["bytes_per_sec"] = round(dl_bytes / elapsed, 1)
                job["current_zoom"] = cur_z
                for zl in job["zoom_layers"]:
                    if zl["z"] < cur_z:
                        zl["completed"] = zl["total"]
                        zl["status"] = "done"
                    elif zl["z"] == cur_z:
                        zl["completed"] = z_done
                        zl["status"] = "done" if z_done >= z_total else "downloading"

        try:
            ds = _execute_extent_download(body, ctx, target_path, ds_id, tiles_by_zoom, _on_progress, control_state)
            elapsed = round(time.monotonic() - started_at, 1)
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "completed"
                job["completed_tiles"] = total_tiles
                job["downloaded_bytes"] = ds["size_bytes"]
                job["percent"] = 100.0
                job["elapsed_seconds"] = elapsed
                job["eta_seconds"] = 0.0
                job["current_zoom"] = body.max_zoom
                for zl in job["zoom_layers"]:
                    zl["completed"] = zl["total"]
                    zl["status"] = "done"
                job["dataset"] = ds
                job["repair"] = {
                    "expected_tiles": ds["coverage"].get("expected_tiles"),
                    "missing_tiles": ds["coverage"].get("missing_tiles", 0),
                    "repaired_tiles": ds["coverage"].get("repaired_tiles", 0),
                    "placeholder_tiles": ds["coverage"].get("rendered_fallback", 0),
                }
                _persist_job(job, "extent_download")
        except InterruptedError as exc:
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "cancelled"
                job["error"] = str(exc)
                _persist_job(job, "extent_download")
        except Exception as exc:
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "failed"
                job["error"] = str(exc)
                _persist_job(job, "extent_download")

    threading.Thread(target=_run, daemon=True).start()
    with DOWNLOAD_JOBS_LOCK:
        return {k: v for k, v in DOWNLOAD_JOBS[job_id].items() if k != "_control"}


@router.get("/map-datasets/download-jobs")
def list_download_jobs(ctx: dict = Depends(get_auth_context)):
    """Active jobs for this organization — used to re-attach the progress UI after a page refresh."""
    jobs: list[dict] = []
    with DOWNLOAD_JOBS_LOCK:
        for job in DOWNLOAD_JOBS.values():
            if job.get("org_id") == ctx["org_id"] and job.get("status") in ("running", "paused"):
                jobs.append({k: v for k, v in job.items() if k != "_control"})
    live_ids = {j["job_id"] for j in jobs}
    # Jobs persisted as running/paused whose thread is gone (server restarted).
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT job_id, state_json, payload_json FROM download_jobs WHERE organization_id = ? AND status IN ('running','paused')",
            (ctx["org_id"],),
        ).fetchall()
    for row in rows:
        if row[0] in live_ids:
            continue
        state = json.loads(row[1] or "{}")
        payload = json.loads(row[2] or "{}")
        state["status"] = "interrupted"
        state["name"] = state.get("name") or payload.get("name") or "Download"
        state["error"] = (
            "The server restarted while this download was running. "
            "Click Download again to resume — already-downloaded tiles are kept."
        )
        jobs.append(state)
        # Persist the transition so a dead row surfaces once, not forever.
        try:
            with get_conn() as conn:
                conn.execute(
                    "UPDATE download_jobs SET status = 'interrupted', updated_at = ? WHERE job_id = ?",
                    (now_iso(), row[0]),
                )
        except Exception:
            pass
    return {"jobs": jobs}


@router.get("/map-datasets/download-jobs/{job_id}")
def get_download_job(job_id: str, ctx: dict = Depends(get_auth_context)):
    with DOWNLOAD_JOBS_LOCK:
        job = DOWNLOAD_JOBS.get(job_id)
        if job and job["org_id"] == ctx["org_id"]:
            return {
                **{k: v for k, v in job.items() if k != "_control"},
                "zoom_layers": [dict(zl) for zl in job.get("zoom_layers", [])],
            }
    with get_conn() as conn:
        row = conn.execute("SELECT state_json FROM download_jobs WHERE job_id = ? AND organization_id = ?", (job_id, ctx["org_id"])).fetchone()
    if row:
        return json.loads(row["state_json"])
    raise HTTPException(status_code=404, detail="Download job not found")


@router.post("/map-datasets/download-jobs/{job_id}/pause")
def pause_download_job(job_id: str, ctx: dict = Depends(get_auth_context)):
    with DOWNLOAD_JOBS_LOCK:
        job = DOWNLOAD_JOBS.get(job_id)
        if not job or job["org_id"] != ctx["org_id"]:
            raise HTTPException(status_code=404, detail="Active download job not found")
        ctrl = job.get("_control")
        if ctrl is not None:
            ctrl["paused"] = True
        job["status"] = "paused"
        _persist_job(job)
        return {k: v for k, v in job.items() if k != "_control"}


@router.post("/map-datasets/download-jobs/{job_id}/resume")
def resume_download_job(job_id: str, ctx: dict = Depends(get_auth_context)):
    with DOWNLOAD_JOBS_LOCK:
        job = DOWNLOAD_JOBS.get(job_id)
        if job and job["org_id"] == ctx["org_id"]:
            ctrl = job.get("_control")
            if ctrl is not None:
                ctrl["paused"] = False
            if job["status"] == "paused":
                job["status"] = "running"
            _persist_job(job)
            return {k: v for k, v in job.items() if k != "_control"}
    raise HTTPException(status_code=404, detail="Paused download job not found in active worker")


@router.post("/map-datasets/download-jobs/{job_id}/cancel")
def cancel_download_job(job_id: str, ctx: dict = Depends(get_auth_context)):
    with DOWNLOAD_JOBS_LOCK:
        job = DOWNLOAD_JOBS.get(job_id)
        if not job or job["org_id"] != ctx["org_id"]:
            raise HTTPException(status_code=404, detail="Download job not found")
        ctrl = job.get("_control")
        if ctrl is not None:
            ctrl["cancelled"] = True
            ctrl["paused"] = False
        job["status"] = "cancelled"
        _persist_job(job)
        return {k: v for k, v in job.items() if k != "_control"}


@router.post("/map-datasets/download-extent")
def download_extent_to_mbtiles(body: DownloadExtentReq, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    if body.min_zoom < 0 or body.max_zoom > 22 or body.min_zoom > body.max_zoom:
        raise HTTPException(status_code=422, detail="Invalid zoom range (0..22)")
    west = max(-180.0, min(180.0, body.west))
    east = max(-180.0, min(180.0, body.east))
    south = max(-85.05112878, min(85.05112878, body.south))
    north = max(-85.05112878, min(85.05112878, body.north))
    if west >= east or south >= north:
        raise HTTPException(status_code=422, detail="Invalid bounds: ensure West < East and South < North")
    if body.custom_boundary:
        try:
            _validate_boundary_crs(body.custom_boundary, "EPSG:4326")
        except Exception as e:
            raise HTTPException(status_code=422, detail=f"Invalid custom boundary CRS/geometry: {e}")

    tiles_by_zoom = _enumerate_xyz_tiles_by_zoom(west, south, east, north, body.min_zoom, body.max_zoom, body.custom_boundary)
    if body.zoom_levels is not None:
        if not body.zoom_levels:
            raise HTTPException(status_code=422, detail="No zoom levels selected — include at least one level")
        enabled_z = set(_effective_zooms(body.min_zoom, body.max_zoom, body.zoom_levels))
        tiles_by_zoom = {z: lst for z, lst in tiles_by_zoom.items() if z in enabled_z}
        if not tiles_by_zoom:
            raise HTTPException(status_code=422, detail="Selected zoom levels fall outside the min/max range")
    ds_id, target_path = _resolve_download_target(body, get_save_dir())
    return _execute_extent_download(body, ctx, target_path, ds_id, tiles_by_zoom)


class CompleteMbtilesReq(BaseModel):
    dataset_id: str
    provider: str = ""  # optional override for imported files without a recorded provider
    custom_tile_url: str = ""
    imagery_date: str = ""
    max_rounds: int = 3


def _finalize_complete_mbtiles(dataset_id: str, ctx: dict, mbtiles_path: str, coverage: dict, report: dict) -> dict:
    """Persist refreshed coverage/size after a complete-missing-tiles pass."""
    size_bytes = os.path.getsize(mbtiles_path)
    cov = dict(coverage)
    cov.update({
        "tile_count": report["tile_count"],
        "missing_tiles": report["still_missing"],
        "expected_tiles": report["expected"],
        "repaired_tiles": (cov.get("repaired_tiles") or 0) + report["filled"],
        "last_complete_pass": now_iso(),
        "save_path": mbtiles_path,
        "mbtiles_file": os.path.basename(mbtiles_path),
    })
    with get_conn() as conn:
        conn.execute(
            "UPDATE map_datasets SET size_bytes = ?, coverage_json = ? WHERE id = ? AND organization_id = ?",
            (size_bytes, json.dumps(cov), dataset_id, ctx["org_id"]),
        )
        write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.complete_mbtiles", "map_dataset", dataset_id, report)
    return cov


def _dataset_out(row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "format": row["format"],
        "size_bytes": row["size_bytes"],
        "is_active": bool(row["is_active"]),
        "coverage": json.loads(row["coverage_json"] or "{}"),
        "geojson_data": json.loads(row["geojson_data"] or "{}"),
    }


@router.post("/map-datasets/complete-mbtiles")
def start_complete_mbtiles(body: CompleteMbtilesReq, ctx: dict = Depends(get_auth_context)):
    """Verify an existing raster MBTiles against its bounds/zoom pyramid and
    download every tile that is missing (multi-round retry with backoff)."""
    require_perm(ctx, "maps.download")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM map_datasets WHERE id = ? AND organization_id = ?",
            (body.dataset_id, ctx["org_id"]),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Map dataset not found")
    coverage = json.loads(row["coverage_json"] or "{}")
    boundary = json.loads(row["geojson_data"] or "{}")
    tile_format = str(coverage.get("tile_format") or "").lower()
    if coverage.get("mbtiles_kind") == "vector_mvt" or tile_format in ("pbf", "mvt"):
        raise HTTPException(status_code=422, detail="Complete-missing-tiles applies to raster MBTiles (PNG/JPEG) only")

    mbtiles_path = coverage.get("save_path") or _resolve_mbtiles_path(body.dataset_id)
    if not mbtiles_path or not os.path.exists(mbtiles_path):
        raise HTTPException(status_code=404, detail="MBTiles file not found on server")
    mbtiles_path = os.path.abspath(mbtiles_path)

    try:
        west, south, east, north = [float(v) for v in coverage.get("bounds", [])[:4]]
        min_zoom = int(coverage.get("minzoom", 0))
        max_zoom = int(coverage.get("maxzoom", 18))
    except Exception:
        raise HTTPException(status_code=422, detail="Dataset coverage is missing bounds/zoom metadata required to verify tiles")
    if min_zoom < 0 or max_zoom > 22 or min_zoom > max_zoom:
        raise HTTPException(status_code=422, detail="Invalid zoom range in dataset coverage")

    fmt = "jpg" if tile_format in ("jpg", "jpeg") else "png"
    provider = (body.provider or coverage.get("provider") or "").strip()
    custom_tpl = (body.custom_tile_url or "").strip()
    if not provider and custom_tpl:
        provider = "custom_xyz"
    if not provider:
        # Imported files carry no provider — infer a Google layer from the content
        # class (default: Google Satellite imagery, per the standard offline pack).
        lc = str(coverage.get("layer_content") or "").lower()
        provider = {
            "terrain": "google_terrain",
            "roadmap": "google_roadmap",
            "hybrid": "google_hybrid",
            "bathymetry": "esri_ocean",
        }.get(lc, "google_satellite")

    tiles_by_zoom = _enumerate_xyz_tiles_by_zoom(west, south, east, north, min_zoom, max_zoom, boundary or None)
    # Respect the original per-zoom selection: never fetch levels the user excluded.
    cov_zoom_levels = coverage.get("zoom_levels")
    if isinstance(cov_zoom_levels, list) and cov_zoom_levels:
        enabled_z = set(_effective_zooms(min_zoom, max_zoom, [int(z) for z in cov_zoom_levels]))
        tiles_by_zoom = {z: lst for z, lst in tiles_by_zoom.items() if z in enabled_z}
    expected_tiles = sum(len(v) for v in tiles_by_zoom.values())

    try:
        mb_conn = sqlite3.connect(mbtiles_path)
        # Resume after an outage: rows the previous run could only fill with a
        # fallback (upscale / placeholder) are deleted so they get refetched.
        prior_fb: set[tuple[int, int, int]] = set()
        for k in (coverage.get("fallback_tiles") or [])[:50000]:
            try:
                prior_fb.add((int(k[0]), int(k[1]), int(k[2])))
            except Exception:
                continue
        if prior_fb:
            mb_conn.executemany(
                "DELETE FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?",
                [(tz, tx, _xyz_to_tms_y(tz, ty)) for tz, tx, ty in prior_fb],
            )
            mb_conn.commit()
        existing = set(mb_conn.execute("SELECT zoom_level, tile_column, tile_row FROM tiles").fetchall())
        mb_conn.close()
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Cannot read MBTiles file: {e}")

    missing: list[tuple[int, int, int]] = []
    for z, z_tiles in tiles_by_zoom.items():
        for _z, tx, ty_xyz in z_tiles:
            if (z, tx, _xyz_to_tms_y(z, ty_xyz)) not in existing:
                missing.append((z, tx, ty_xyz))

    report = {
        "expected": expected_tiles,
        "present_before": expected_tiles - len(missing),
        "missing_before": len(missing),
        "filled": 0,
        "still_missing": len(missing),
        "tile_count": len(existing),
        "provider": provider,
    }

    job_id = f"job-complete-{uuid.uuid4().hex[:8]}"
    started_at = time.monotonic()
    control_state = {"paused": False, "cancelled": False}
    with DOWNLOAD_JOBS_LOCK:
        DOWNLOAD_JOBS[job_id] = {
            "job_id": job_id,
            "dataset_id": body.dataset_id,
            "org_id": ctx["org_id"],
            "status": "running" if missing else "completed",
            "save_path": mbtiles_path,
            "total_tiles": max(1, len(missing)),
            "completed_tiles": 0,
            "downloaded_bytes": 0,
            "percent": 0.0 if missing else 100.0,
            "elapsed_seconds": 0.0,
            "eta_seconds": None,
            "bytes_per_sec": 0.0,
            "current_zoom": min_zoom,
            "min_zoom": min_zoom,
            "max_zoom": max_zoom,
            "zoom_layers": [],
            "dataset": None,
            "repair_report": report,
            "error": None,
            "_control": control_state,
        }
        _persist_job(DOWNLOAD_JOBS[job_id], "complete_mbtiles", body.model_dump())

    if not missing:
        # Everything already present — refresh coverage stats and finish immediately.
        _finalize_complete_mbtiles(body.dataset_id, ctx, mbtiles_path, coverage, report)
        with get_conn() as conn:
            row2 = conn.execute("SELECT * FROM map_datasets WHERE id = ? AND organization_id = ?", (body.dataset_id, ctx["org_id"])).fetchone()
        with DOWNLOAD_JOBS_LOCK:
            job = DOWNLOAD_JOBS[job_id]
            job["dataset"] = _dataset_out(row2) if row2 else None
            job["repair_report"] = report
            _persist_job(job, "complete_mbtiles", body.model_dump())
            return {k: v for k, v in job.items() if k != "_control"}

    def _run():
        filled = 0
        bytes_acc = 0
        filled_keys: set[tuple[int, int, int]] = set()
        try:
            pending = list(missing)
            mb_conn = sqlite3.connect(mbtiles_path)
            try:
                max_rounds = max(1, min(6, int(body.max_rounds)))
                for rnd in range(max_rounds):
                    if not pending:
                        break
                    while control_state.get("paused") and not control_state.get("cancelled"):
                        time.sleep(0.25)
                    if control_state.get("cancelled"):
                        raise InterruptedError("Tile completion cancelled by user")

                    def _retry_one(item: tuple[int, int, int]) -> tuple[int, int, int, bytes | None]:
                        tz, tx, ty_xyz = item
                        raw = _fetch_remote_tile(
                            provider,
                            tz,
                            tx,
                            ty_xyz,
                            imagery_date=body.imagery_date or "",
                            custom_tpl=custom_tpl,
                            attempts=2,
                        )
                        return tz, tx, ty_xyz, raw

                    round_failed: list[tuple[int, int, int]] = []
                    with ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS) as pool:
                        for tz, tx, ty_xyz, raw in pool.map(_retry_one, pending):
                            if raw:
                                if provider != "terrarium_hillshade":
                                    raw = _reencode_tile_bytes(raw, fmt)
                                mb_conn.execute(
                                    "INSERT OR IGNORE INTO tiles (zoom_level, tile_column, tile_row, tile_data) VALUES (?, ?, ?, ?)",
                                    (tz, tx, _xyz_to_tms_y(tz, ty_xyz), sqlite3.Binary(raw)),
                                )
                                filled += 1
                                filled_keys.add((tz, tx, ty_xyz))
                                bytes_acc += len(raw)
                                if filled % 100 == 0:
                                    mb_conn.commit()
                            else:
                                round_failed.append((tz, tx, ty_xyz))
                    mb_conn.commit()
                    pending = round_failed
                    resolved = report["missing_before"] - len(pending)
                    elapsed = max(0.05, time.monotonic() - started_at)
                    rate = resolved / elapsed
                    with DOWNLOAD_JOBS_LOCK:
                        job = DOWNLOAD_JOBS[job_id]
                        job["completed_tiles"] = resolved
                        job["downloaded_bytes"] = bytes_acc
                        job["percent"] = round((resolved / max(1, report["missing_before"])) * 100.0, 1)
                        job["elapsed_seconds"] = round(elapsed, 1)
                        job["eta_seconds"] = round((report["missing_before"] - resolved) / rate, 1) if rate > 0 else None
                        job["bytes_per_sec"] = round(bytes_acc / elapsed, 1)
                        job["current_zoom"] = max_zoom
                    if pending and rnd < max_rounds - 1:
                        time.sleep(0.75 * (rnd + 1))

                actual = mb_conn.execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
            finally:
                mb_conn.close()

            report["filled"] = filled
            report["still_missing"] = len(pending)
            report["tile_count"] = actual
            if prior_fb:
                # Drop fallback keys this run successfully refetched; keep the rest
                # so a later pass keeps trying them.
                coverage["fallback_tiles"] = [[z, x, y] for z, x, y in sorted(prior_fb - filled_keys)][:50000]
            _finalize_complete_mbtiles(body.dataset_id, ctx, mbtiles_path, coverage, report)
            with get_conn() as conn:
                row2 = conn.execute("SELECT * FROM map_datasets WHERE id = ? AND organization_id = ?", (body.dataset_id, ctx["org_id"])).fetchone()
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "completed"
                job["percent"] = 100.0
                job["completed_tiles"] = report["missing_before"]
                job["eta_seconds"] = 0.0
                job["repair_report"] = report
                job["dataset"] = _dataset_out(row2) if row2 else None
                _persist_job(job, "complete_mbtiles", body.model_dump())
        except InterruptedError as exc:
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "cancelled"
                job["error"] = str(exc)
                job["repair_report"] = report
                _persist_job(job, "complete_mbtiles", body.model_dump())
        except Exception as exc:
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "failed"
                job["error"] = str(exc)
                job["repair_report"] = report
                _persist_job(job, "complete_mbtiles", body.model_dump())

    threading.Thread(target=_run, daemon=True).start()
    with DOWNLOAD_JOBS_LOCK:
        return {k: v for k, v in DOWNLOAD_JOBS[job_id].items() if k != "_control"}


@router.post("/map-datasets/import")
async def import_map_layer(
    file: UploadFile = File(...),
    name: str = Form(default=""),
    layer_content: str = Form(default="custom"),
    west: float | None = Form(default=None),
    south: float | None = Form(default=None),
    east: float | None = Form(default=None),
    north: float | None = Form(default=None),
    layer_role: str = Form(default=""),
    z_index: int = Form(default=450),
    opacity: float = Form(default=1.0),
    ctx: dict = Depends(get_auth_context),
):
    require_perm(ctx, "maps.import")
    fname = (file.filename or "layer").lower()
    raw = await file.read()
    ds_id = f"ds-{uuid.uuid4().hex[:10]}"
    display_name = name.strip() or (file.filename or "Imported Map Layer")
    ts = now_iso()

    def _save_vector_fc(fc: dict, fmt_label: str, converted_from: str | None = None, extra_cov: dict | None = None) -> dict:
        bounds = _geojson_bounds_and_validate(fc)
        target_vec_path = _unique_target_path(get_save_dir(), display_name, "geojson")
        with open(target_vec_path, "w", encoding="utf-8") as vf:
            json.dump(fc, vf)
        cov = {
            "minzoom": 0,
            "maxzoom": 22,
            "bounds": bounds,
            "crs": "EPSG:4326",
            "feature_count": len(fc.get("features", [])),
            "converted_from": converted_from,
            "coordinates_preserved": True,
            "properties_preserved": True,
            "coordinate_precision": "Full IEEE-754 (>= 7 decimal places)",
            "layer_content": layer_content,
            "layer_role": layer_role or layer_content or "vector",
            "z_index": z_index,
            "opacity": opacity,
            "save_path": target_vec_path,
        }
        if extra_cov:
            cov.update(extra_cov)
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO map_datasets VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)",
                (ds_id, ctx["org_id"], display_name, fmt_label, len(raw), json.dumps(cov), json.dumps(fc), ts),
            )
            write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.import.vector", "map_dataset", ds_id, cov)
        return {
            "id": ds_id,
            "name": display_name,
            "format": fmt_label,
            "size_bytes": len(raw),
            "is_active": True,
            "coverage": cov,
            "geojson_data": fc,
        }

    # 1. MBTiles (Raster PNG/JPG or Vector MVT/PBF)
    if fname.endswith(".mbtiles"):
        mbtiles_path = _unique_target_path(get_save_dir(), display_name, "mbtiles")
        with open(mbtiles_path, "wb") as f:
            f.write(raw)
        try:
            mb_conn = sqlite3.connect(mbtiles_path)
            tables = {r[0] for r in mb_conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            if "tiles" not in tables or "metadata" not in tables:
                raise ValueError("SQLite database missing required 'tiles' and 'metadata' tables")
            meta = dict(mb_conn.execute("SELECT name, value FROM metadata").fetchall())
            tile_count = mb_conn.execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
            z_stats = mb_conn.execute("SELECT MIN(zoom_level), MAX(zoom_level) FROM tiles").fetchone()
            mb_conn.close()
        except Exception as e:
            if os.path.exists(mbtiles_path):
                os.remove(mbtiles_path)
            raise HTTPException(status_code=422, detail=f"Invalid MBTiles file: {e}")

        bounds = [-180.0, -85.0, 180.0, 85.0]
        if meta.get("bounds"):
            try:
                bounds = [float(v) for v in meta["bounds"].split(",")[:4]]
            except Exception:
                pass
        fmt = meta.get("format", "png").lower()
        is_vector_mbtiles = fmt in ("pbf", "mvt")
        coverage = {
            "minzoom": int(meta.get("minzoom", z_stats[0] if z_stats[0] is not None else 0)),
            "maxzoom": int(meta.get("maxzoom", z_stats[1] if z_stats[1] is not None else 14)),
            "bounds": bounds,
            "crs": "EPSG:3857",
            "tile_format": fmt,
            "mbtiles_kind": "vector_mvt" if is_vector_mbtiles else "raster",
            "tms_ordering": True,
            "layer_content": layer_content,
            "layer_role": layer_role or layer_content or "custom",
            "z_index": z_index,
            "opacity": opacity,
            "tile_count": tile_count,
            "mbtiles_file": os.path.basename(mbtiles_path),
            "save_path": mbtiles_path,
        }
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO map_datasets VALUES (?, ?, ?, 'mbtiles', ?, 1, ?, '{}', ?)",
                (ds_id, ctx["org_id"], display_name, len(raw), json.dumps(coverage), ts),
            )
            write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.import.mbtiles", "map_dataset", ds_id, coverage)
        return {"id": ds_id, "name": display_name, "format": "mbtiles", "size_bytes": len(raw), "is_active": True, "coverage": coverage}

    # 2. PMTiles v3 archive
    if fname.endswith(".pmtiles"):
        try:
            header = inspect_pmtiles_header(raw)
        except Exception as e:
            raise HTTPException(status_code=422, detail=f"Invalid PMTiles archive: {e}")
        pm_path = _unique_target_path(get_save_dir(), display_name, "pmtiles")
        with open(pm_path, "wb") as f:
            f.write(raw)
        coverage = {
            **header,
            "crs": "EPSG:3857",
            "layer_content": layer_content,
            "layer_role": layer_role or layer_content or "pmtiles",
            "z_index": z_index,
            "opacity": opacity,
            "save_path": pm_path,
        }
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO map_datasets VALUES (?, ?, ?, 'pmtiles', ?, 1, ?, '{}', ?)",
                (ds_id, ctx["org_id"], display_name, len(raw), json.dumps(coverage), ts),
            )
            write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.import.pmtiles", "map_dataset", ds_id, coverage)
        return {"id": ds_id, "name": display_name, "format": "pmtiles", "size_bytes": len(raw), "is_active": True, "coverage": coverage}

    # 3. Vector JSON formats: GeoJSON / TopoJSON
    if fname.endswith((".topojson", ".geojson", ".json")):
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception as e:
            raise HTTPException(status_code=422, detail=f"Invalid JSON encoding: {e}")
        converted_from = None
        if parsed.get("type") == "Topology":
            try:
                fc, largest_obj = topojson_to_geojson(parsed)
                converted_from = f"topojson (largest object: {largest_obj})"
                fmt_label = "topojson->geojson"
            except Exception as e:
                raise HTTPException(status_code=422, detail=f"TopoJSON conversion failed: {e}")
        else:
            try:
                fc = _normalize_geojson(parsed)
                fmt_label = "geojson"
            except Exception as e:
                raise HTTPException(status_code=422, detail=f"Invalid GeoJSON: {e}")
        try:
            return _save_vector_fc(fc, fmt_label, converted_from)
        except Exception as e:
            raise HTTPException(status_code=422, detail=str(e))

    # 4. KML / KMZ / GPX / CSV / GeoPackage / Shapefile / OSM PBF -> converted to GeoJSON
    try:
        if fname.endswith(".kml"):
            return _save_vector_fc(parse_kml_bytes(raw), "kml->geojson", "kml")
        if fname.endswith(".kmz"):
            return _save_vector_fc(parse_kmz_bytes(raw), "kmz->geojson", "kmz")
        if fname.endswith(".gpx"):
            return _save_vector_fc(parse_gpx_bytes(raw), "gpx->geojson", "gpx")
        if fname.endswith(".csv"):
            return _save_vector_fc(parse_csv_geo_bytes(raw), "csv->geojson", "csv")
        if fname.endswith(".gpkg"):
            return _save_vector_fc(parse_gpkg_bytes(raw), "gpkg->geojson", "geopackage")
        if fname.endswith(".shp"):
            return _save_vector_fc(parse_shapefile_bytes(raw), "shp->geojson", "shapefile")
        if fname.endswith(".zip"):
            return _save_vector_fc(parse_shapefile_zip_bytes(raw), "shp.zip->geojson", "shapefile-zip")
        if fname.endswith((".osm.pbf", ".pbf")):
            return _save_vector_fc(parse_osm_pbf_bytes(raw), "osm.pbf->geojson", "osm-pbf")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Vector import/conversion failed: {e}")

    # 5. Raster GeoTIFF / COG / PNG / JPEG / NetCDF -> converted to 256x256 EPSG:3857 TMS MBTiles
    if fname.endswith((".tif", ".tiff", ".png", ".jpg", ".jpeg", ".nc")):
        try:
            b_tuple = (west, south, east, north) if None not in (west, south, east, north) else None
            if fname.endswith(".nc"):
                png_bytes, nc_bounds = netcdf_to_png_preview_and_bounds(raw)
                raw_for_tile = png_bytes
                b_tuple = b_tuple or nc_bounds
                conv_src = "netcdf->mbtiles"
            else:
                raw_for_tile = raw
                conv_src = f"{fname.rsplit('.', 1)[-1]}->mbtiles"

            mbtiles_path = _unique_target_path(get_save_dir(), display_name, "mbtiles")
            conv_info = raster_image_to_mbtiles(
                raw_for_tile,
                display_name,
                mbtiles_path,
                bounds=b_tuple or (-180.0, -85.05112878, 180.0, 85.05112878),
                min_zoom=0,
                max_zoom=5,
            )
            coverage = {
                **conv_info,
                "layer_content": layer_content,
                "layer_role": layer_role or layer_content or "raster",
                "z_index": z_index,
                "opacity": opacity,
                "converted_from": conv_src,
                "mbtiles_file": os.path.basename(mbtiles_path),
                "save_path": mbtiles_path,
            }
            size_b = os.path.getsize(mbtiles_path)
            with get_conn() as conn:
                conn.execute(
                    "INSERT INTO map_datasets VALUES (?, ?, ?, 'mbtiles', ?, 1, ?, '{}', ?)",
                    (ds_id, ctx["org_id"], display_name, size_b, json.dumps(coverage), ts),
                )
                write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.import.raster", "map_dataset", ds_id, coverage)
            return {"id": ds_id, "name": display_name, "format": "mbtiles", "size_bytes": size_b, "is_active": True, "coverage": coverage}
        except Exception as e:
            raise HTTPException(status_code=422, detail=f"Raster import/conversion failed: {e}")

    raise HTTPException(
        status_code=422,
        detail="Unsupported format. Supported: .geojson, .topojson, .kml, .kmz, .gpx, .csv, .gpkg, .shp, .zip, .osm.pbf, .tif/.tiff, .png, .jpg, .nc, .mbtiles, .pmtiles",
    )


@router.get("/map-datasets/live-tile/{provider}/{z}/{x}/{y}")
def serve_resilient_live_tile(provider: str, z: int, x: int, y: int, date: str = ""):
    if provider == "terrarium_hillshade":
        raw = render_terrarium_hillshade_tile(z, x, y)
        if raw:
            return Response(content=raw, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})
        raise HTTPException(status_code=404, detail="Hillshade tile unavailable")

    url_tpl = PROVIDER_TILE_URLS.get(provider)
    if not url_tpl:
        raise HTTPException(status_code=404, detail="Unknown provider")
    for delta in range(min(z, 6) + 1):
        pz = z - delta
        px = x >> delta
        py = y >> delta
        tile_url = build_provider_tile_url(provider, pz, px, py, date) or url_tpl.replace("{z}", str(pz)).replace("{x}", str(px)).replace("{y}", str(py))
        try:
            req = urllib.request.Request(tile_url, headers={"User-Agent": "GeoCorpGIS/5.0"})
            with urllib.request.urlopen(req, timeout=3.5) as resp:
                if resp.status == 200:
                    raw = resp.read()
                    if not _is_valid_remote_tile(provider, raw):
                        continue
                    if delta == 0:
                        media = "image/jpeg" if raw[:2] == b"\xff\xd8" else "image/png"
                        return Response(content=raw, media_type=media, headers={"Cache-Control": "public, max-age=86400"})
                    pimg = Image.open(io.BytesIO(raw)).convert("RGB")
                    scale = 1 << delta
                    sub_w = 256 / scale
                    ox = (x & (scale - 1)) * sub_w
                    oy = (y & (scale - 1)) * sub_w
                    cropped = pimg.crop((ox, oy, ox + sub_w, oy + sub_w)).resize((256, 256), Image.Resampling.LANCZOS)
                    out = io.BytesIO()
                    cropped.save(out, format="PNG")
                    return Response(content=out.getvalue(), media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})
        except Exception:
            continue
    raise HTTPException(status_code=404, detail="Live tile unavailable")


@router.get("/map-datasets/{dataset_id}/tiles/{z}/{x}/{y}")
def serve_mbtiles_tile(dataset_id: str, z: int, x: int, y: int, preview: int = 0):
    mbtiles_path = _resolve_mbtiles_path(dataset_id)
    if not mbtiles_path or not os.path.exists(mbtiles_path):
        raise HTTPException(status_code=404, detail="MBTiles file not found on disk")
    tms_y = _xyz_to_tms_y(z, y)
    mb_conn = sqlite3.connect(mbtiles_path)
    try:
        meta = dict(mb_conn.execute("SELECT name, value FROM metadata").fetchall())
        fmt = meta.get("format", "png").lower()
        row = mb_conn.execute(
            "SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?",
            (z, x, tms_y),
        ).fetchone()
        if fmt in ("pbf", "mvt"):
            if not row:
                raise HTTPException(status_code=404, detail="Vector tile not in MBTiles extent")
            raw_v = bytes(row[0])
            if preview:
                return Response(
                    content=rasterize_vector_mbtile_fallback(z, x, y, f"{meta.get('name', 'MVT')} ({len(raw_v)}B)"),
                    media_type="image/png",
                    headers={"Cache-Control": "public, max-age=86400"},
                )
            hdrs = {"Cache-Control": "public, max-age=86400"}
            if raw_v[:2] == b"\x1f\x8b":
                hdrs["Content-Encoding"] = "gzip"
            return Response(content=raw_v, media_type="application/vnd.mapbox-vector-tile", headers=hdrs)
        blob = bytes(row[0]) if row else _upscale_from_parent_tile(mb_conn, z, x, y, fmt)
    finally:
        mb_conn.close()
    if not blob:
        raise HTTPException(status_code=404, detail="Tile not in MBTiles extent")
    if blob[:2] == b"\xff\xd8":
        media = "image/jpeg"
    elif blob[:4] == b"\x89PNG":
        media = "image/png"
    else:
        media = "image/jpeg" if fmt in ("jpg", "jpeg") else "image/png"
    return Response(content=blob, media_type=media, headers={"Cache-Control": "public, max-age=86400"})


@router.get("/map-datasets/{dataset_id}/tile-pack")
def export_tile_pack_for_offline(dataset_id: str, offset: int = 0, limit: int = 50000, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    mbtiles_path = _resolve_mbtiles_path(dataset_id)
    if not mbtiles_path or not os.path.exists(mbtiles_path):
        raise HTTPException(status_code=404, detail="MBTiles file not found on disk")
    mb_conn = sqlite3.connect(mbtiles_path)
    try:
        meta = dict(mb_conn.execute("SELECT name, value FROM metadata").fetchall())
        fmt = meta.get("format", "png").lower()
        total_tiles = mb_conn.execute("SELECT COUNT(*) FROM tiles").fetchone()[0]
        rows = mb_conn.execute(
            "SELECT zoom_level, tile_column, tile_row, tile_data FROM tiles LIMIT ? OFFSET ?",
            (limit, offset),
        ).fetchall()
    finally:
        mb_conn.close()

    mime = "application/vnd.mapbox-vector-tile" if fmt in ("pbf", "mvt") else ("image/jpeg" if fmt in ("jpg", "jpeg") else "image/png")
    tiles_out = []
    for z, x, tms_y, blob in rows:
        xyz_y = (1 << z) - 1 - tms_y
        tiles_out.append({
            "z": z,
            "x": x,
            "y": xyz_y,
            "data_b64": base64.b64encode(bytes(blob)).decode("ascii"),
        })
    return {
        "dataset_id": dataset_id,
        "mime": mime,
        "total_tiles": total_tiles,
        "offset": offset,
        "has_more": (offset + len(tiles_out)) < total_tiles,
        "tile_count": len(tiles_out),
        "tiles": tiles_out,
    }


@router.get("/map-datasets/{dataset_id}/export-topojson")
def export_dataset_topojson(dataset_id: str, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    with get_conn() as conn:
        row = conn.execute("SELECT name, geojson_data FROM map_datasets WHERE id = ? AND organization_id = ?", (dataset_id, ctx["org_id"])).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Map dataset not found")
    fc = json.loads(row["geojson_data"] or "{}")
    if not fc or not fc.get("features"):
        raise HTTPException(status_code=422, detail="Dataset does not contain vector features for TopoJSON export")
    topo = geojson_to_topojson(fc, object_name="features")
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in row["name"])
    topo_bytes = json.dumps(topo).encode("utf-8")
    return Response(
        content=topo_bytes,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.topojson"'},
    )


class LayerSettingsReq(BaseModel):
    is_active: bool | None = None
    opacity: float | None = None
    z_index: int | None = None


@router.patch("/map-datasets/{dataset_id}/layer-settings")
def update_layer_settings(dataset_id: str, body: LayerSettingsReq, ctx: dict = Depends(get_auth_context)):
    with get_conn() as conn:
        row = conn.execute("SELECT is_active, coverage_json FROM map_datasets WHERE id = ? AND organization_id = ?", (dataset_id, ctx["org_id"])).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Map dataset not found")
        cov = json.loads(row["coverage_json"] or "{}")
        new_active = row["is_active"] if body.is_active is None else (1 if body.is_active else 0)
        if body.opacity is not None:
            cov["opacity"] = max(0.0, min(1.0, float(body.opacity)))
        if body.z_index is not None:
            cov["z_index"] = int(body.z_index)
        conn.execute(
            "UPDATE map_datasets SET is_active = ?, coverage_json = ? WHERE id = ? AND organization_id = ?",
            (new_active, json.dumps(cov), dataset_id, ctx["org_id"]),
        )
    return {"id": dataset_id, "is_active": bool(new_active), "coverage": cov}


@router.get("/map-datasets/providers")
def list_map_providers():
    return {"providers": PROVIDER_CATALOG}


class CopernicusSearchReq(BaseModel):
    west: float
    south: float
    east: float
    north: float
    start_date: str = ""
    end_date: str = ""
    max_cloud_cover: float = 20.0
    limit: int = 12


@router.post("/map-datasets/providers/copernicus/search")
def search_copernicus_scenes(body: CopernicusSearchReq):
    try:
        return search_copernicus_stac(
            west=body.west,
            south=body.south,
            east=body.east,
            north=body.north,
            start_date=body.start_date,
            end_date=body.end_date,
            max_cloud_cover=body.max_cloud_cover,
            limit=body.limit,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Copernicus STAC lookup failed: {e}")


class OpenAerialSearchReq(BaseModel):
    west: float
    south: float
    east: float
    north: float
    limit: int = 12


@router.post("/map-datasets/providers/openaerialmap/search")
def search_openaerialmap_scenes(body: OpenAerialSearchReq):
    try:
        return search_openaerialmap(body.west, body.south, body.east, body.north, body.limit)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"OpenAerialMap lookup failed: {e}")


@router.get("/map-datasets/providers/geofabrik/search")
def search_geofabrik(query: str = ""):
    try:
        return search_geofabrik_extracts(query)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Geofabrik index lookup failed: {e}")


class MultiPlaceLookupReq(BaseModel):
    queries: list[str]


@router.post("/map-datasets/lookup-places")
def lookup_multiple_places(body: MultiPlaceLookupReq):
    if not body.queries:
        raise HTTPException(status_code=422, detail="Provide at least one country or place name")
    results = []
    features = []
    min_w, min_s, max_e, max_n = 180.0, 85.05112878, -180.0, -85.05112878
    for raw_q in body.queries:
        q = raw_q.strip()
        if not q:
            continue
        try:
            res = lookup_country_or_place(LookupPlaceReq(query=q))
            results.append({
                "query": q,
                "display_name": res["display_name"],
                "west": res["west"],
                "south": res["south"],
                "east": res["east"],
                "north": res["north"],
            })
            min_w = min(min_w, res["west"])
            min_s = min(min_s, res["south"])
            max_e = max(max_e, res["east"])
            max_n = max(max_n, res["north"])
            for feat in (res.get("boundary_geojson", {}) or {}).get("features", []):
                features.append(feat)
        except Exception as e:
            results.append({"query": q, "error": str(e)})

    if min_w >= max_e or min_s >= max_n:
        raise HTTPException(status_code=404, detail="No matching places found")
    return {
        "queries": body.queries,
        "matched": results,
        "west": round(min_w, 7),
        "south": round(min_s, 7),
        "east": round(max_e, 7),
        "north": round(max_n, 7),
        "geojson": {"type": "FeatureCollection", "features": features},
    }


class HybridSuiteReq(BaseModel):
    name: str = "Europe_Mediterranean_Hybrid"
    west: float = -12.0
    south: float = 28.0
    east: float = 38.0
    north: float = 60.0
    min_zoom: int = 2
    max_zoom: int = 5
    satellite_provider: str = "esri_satellite"  # esri_satellite | google_satellite | nasa_gibs_viirs | nasa_gibs_bluemarble | custom_xyz
    bathymetry_provider: str = "gebco_wms"      # gebco_wms | esri_ocean
    terrain_provider: str = "terrarium_hillshade"  # terrarium_hillshade | usgs_3dep
    imagery_date: str = ""
    custom_tile_url: str = ""
    custom_boundary: dict | None = None
    layers: list[str] = ["bathymetry", "satellite", "terrain", "boundaries", "admin", "roads", "labels"]
    native_only: bool = True
    export_topojson: bool = True


@router.post("/map-datasets/generate-hybrid-suite")
def generate_hybrid_suite(body: HybridSuiteReq, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    if body.min_zoom < 0 or body.max_zoom > 22 or body.min_zoom > body.max_zoom:
        raise HTTPException(status_code=422, detail="Invalid zoom range (0..22)")
    west = max(-180.0, min(180.0, body.west))
    east = max(-180.0, min(180.0, body.east))
    south = max(-85.05112878, min(85.05112878, body.south))
    north = max(-85.05112878, min(85.05112878, body.north))
    if west >= east or south >= north:
        raise HTTPException(status_code=422, detail="Invalid bounds")
    if body.custom_boundary:
        _validate_boundary_crs(body.custom_boundary, "EPSG:4326")

    save_dir = get_save_dir()
    base = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in (body.name or "Hybrid_Suite")).strip("_") or "Hybrid_Suite"
    job_id = f"job-suite-{uuid.uuid4().hex[:8]}"
    started_at = time.monotonic()

    # Build layer task descriptors
    requested = set(body.layers or ["bathymetry", "satellite", "terrain", "boundaries", "admin", "roads", "labels"])
    raster_specs = []
    if "bathymetry" in requested:
        raster_specs.append(("bathymetry", f"{base}_01_Ocean_Bathymetry", body.bathymetry_provider, "bathymetry", 100, 1.0, "png"))
    if "satellite" in requested:
        raster_specs.append(("satellite", f"{base}_02_Satellite_Imagery", body.satellite_provider, "satellite", 200, 0.88, "jpg" if body.satellite_provider in ("esri_satellite", "google_satellite") else "png"))
    if "terrain" in requested:
        raster_specs.append(("terrain", f"{base}_03_Terrain_Relief", body.terrain_provider, "terrain", 300, 0.45, "png"))

    vector_specs = []
    if "boundaries" in requested:
        vector_specs.append(("boundaries", f"{base}_04_Borders_Coastlines", ["countries", "coastlines"], 400))
    if "admin" in requested:
        vector_specs.append(("admin", f"{base}_05_Admin_Regions", ["admin_boundaries"], 450))
    if "roads" in requested:
        vector_specs.append(("roads", f"{base}_06_Roads_Infrastructure", ["roads", "railroads"], 500))
    if "labels" in requested:
        vector_specs.append(("labels", f"{base}_07_Places_Buildings_Water", ["places", "rivers"], 700))

    tiles_by_zoom = _enumerate_xyz_tiles_by_zoom(west, south, east, north, body.min_zoom, body.max_zoom, body.custom_boundary)
    per_raster_tiles = sum(len(v) for v in tiles_by_zoom.values())
    total_units = max(1, per_raster_tiles * len(raster_specs) + len(vector_specs) * 20)
    control_state = {"paused": False, "cancelled": False}

    with DOWNLOAD_JOBS_LOCK:
        DOWNLOAD_JOBS[job_id] = {
            "job_id": job_id,
            "dataset_id": None,
            "org_id": ctx["org_id"],
            "status": "running",
            "save_path": save_dir,
            "total_tiles": total_units,
            "completed_tiles": 0,
            "downloaded_bytes": 0,
            "percent": 0.0,
            "elapsed_seconds": 0.0,
            "eta_seconds": None,
            "bytes_per_sec": 0.0,
            "current_zoom": body.min_zoom,
            "min_zoom": body.min_zoom,
            "max_zoom": body.max_zoom,
            "zoom_layers": [],
            "datasets": [],
            "dataset": None,
            "error": None,
            "_control": control_state,
        }
        _persist_job(DOWNLOAD_JOBS[job_id], "hybrid_suite", body.model_dump())

    def _run_suite():
        created_datasets = []
        done_units = 0
        bytes_acc = 0
        try:
            for role, ds_name, prov, content_type, z_idx, op, fmt in raster_specs:
                ds_id = f"ds-{uuid.uuid4().hex[:10]}"
                target_path = _unique_target_path(save_dir, ds_name, "mbtiles")
                req = DownloadExtentReq(
                    name=ds_name,
                    provider=prov,
                    layer_content=content_type,
                    custom_tile_url=body.custom_tile_url if prov == "custom_xyz" else "",
                    west=west,
                    south=south,
                    east=east,
                    north=north,
                    min_zoom=body.min_zoom,
                    max_zoom=body.max_zoom,
                    tile_format=fmt,
                    custom_boundary=body.custom_boundary,
                    imagery_date=body.imagery_date,
                    native_only=body.native_only,
                    layer_role=role,
                    z_index=z_idx,
                    opacity=op,
                )

                def _cb(completed: int, dl_bytes: int, cur_z: int, z_done: int, z_total: int):
                    cur_done = done_units + completed
                    elapsed = max(0.05, time.monotonic() - started_at)
                    rate = cur_done / elapsed
                    eta = round(max(0, total_units - cur_done) / rate, 1) if rate > 0 else None
                    with DOWNLOAD_JOBS_LOCK:
                        job = DOWNLOAD_JOBS[job_id]
                        job["completed_tiles"] = cur_done
                        job["downloaded_bytes"] = bytes_acc + dl_bytes
                        job["percent"] = min(99.0, round((cur_done / total_units) * 100.0, 1))
                        job["elapsed_seconds"] = round(elapsed, 1)
                        job["eta_seconds"] = eta
                        job["current_zoom"] = cur_z

                ds = _execute_extent_download(req, ctx, target_path, ds_id, tiles_by_zoom, _cb, control_state)
                done_units += per_raster_tiles
                bytes_acc += ds["size_bytes"]
                created_datasets.append(ds)

            # Vector layers (Natural Earth + small-area Overpass streets/buildings)
            for role, ds_name, ne_keys, z_idx in vector_specs:
                while control_state.get("paused") and not control_state.get("cancelled"):
                    time.sleep(0.25)
                if control_state.get("cancelled"):
                    raise InterruptedError("Hybrid suite generation cancelled")

                feats = []
                for nk in ne_keys:
                    try:
                        sub_fc = clip_natural_earth_layer(nk, west, south, east, north)
                        for f in sub_fc.get("features", []):
                            props = dict(f.get("properties") or {})
                            props["_ne_layer"] = nk
                            feats.append({"type": "Feature", "properties": props, "geometry": f["geometry"]})
                    except Exception:
                        pass

                # For small local areas, also enrich roads / buildings from Overpass when available
                if role in ("roads", "labels") and (east - west) <= 0.35 and (north - south) <= 0.35:
                    kind = "roads" if role == "roads" else "buildings"
                    osm_fc = fetch_osm_overpass_features(west, south, east, north, kind=kind)
                    feats.extend(osm_fc.get("features", []))

                fc = {"type": "FeatureCollection", "features": feats}
                ds_id = f"ds-{uuid.uuid4().hex[:10]}"
                vec_path = _unique_target_path(save_dir, ds_name, "geojson")
                with open(vec_path, "w", encoding="utf-8") as vf:
                    json.dump(fc, vf)

                topo_path = None
                if body.export_topojson and feats:
                    try:
                        topo_obj = geojson_to_topojson(fc, object_name=role)
                        topo_path = _unique_target_path(save_dir, ds_name, "topojson")
                        with open(topo_path, "w", encoding="utf-8") as tf:
                            json.dump(topo_obj, tf)
                    except Exception:
                        topo_path = None

                size_b = os.path.getsize(vec_path)
                cov = {
                    "minzoom": 0,
                    "maxzoom": 22,
                    "bounds": [west, south, east, north],
                    "crs": "EPSG:4326",
                    "feature_count": len(feats),
                    "coordinates_preserved": True,
                    "properties_preserved": True,
                    "layer_content": role,
                    "layer_role": role,
                    "z_index": z_idx,
                    "opacity": 1.0,
                    "provider": "natural_earth+osm",
                    "attribution": "Natural Earth (Public Domain) & OpenStreetMap (ODbL)",
                    "save_path": vec_path,
                    "topojson_path": topo_path,
                }
                ts = now_iso()
                with get_conn() as conn:
                    conn.execute(
                        "INSERT INTO map_datasets VALUES (?, ?, ?, 'geojson', ?, 1, ?, ?, ?)",
                        (ds_id, ctx["org_id"], ds_name, size_b, json.dumps(cov), json.dumps(fc), ts),
                    )
                    write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.generate_hybrid_vector", "map_dataset", ds_id, cov)

                created_datasets.append({
                    "id": ds_id,
                    "name": ds_name,
                    "format": "geojson",
                    "size_bytes": size_b,
                    "is_active": True,
                    "coverage": cov,
                    "geojson_data": fc,
                })
                done_units += 20
                bytes_acc += size_b
                with DOWNLOAD_JOBS_LOCK:
                    job = DOWNLOAD_JOBS[job_id]
                    job["completed_tiles"] = done_units
                    job["downloaded_bytes"] = bytes_acc
                    job["percent"] = min(99.0, round((done_units / total_units) * 100.0, 1))

            elapsed = round(time.monotonic() - started_at, 1)
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "completed"
                job["completed_tiles"] = total_units
                job["downloaded_bytes"] = bytes_acc
                job["percent"] = 100.0
                job["elapsed_seconds"] = elapsed
                job["eta_seconds"] = 0.0
                job["datasets"] = created_datasets
                job["dataset"] = created_datasets[0] if created_datasets else None
                raster_ds = [d for d in created_datasets if d.get("format") == "mbtiles"]
                job["repair"] = {
                    "expected_tiles": sum((d["coverage"].get("expected_tiles") or 0) for d in raster_ds),
                    "missing_tiles": sum((d["coverage"].get("missing_tiles") or 0) for d in raster_ds),
                    "repaired_tiles": sum((d["coverage"].get("repaired_tiles") or 0) for d in raster_ds),
                    "placeholder_tiles": sum((d["coverage"].get("rendered_fallback") or 0) for d in raster_ds),
                }
                _persist_job(job, "hybrid_suite")
        except InterruptedError as exc:
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "cancelled"
                job["error"] = str(exc)
                job["datasets"] = created_datasets
                _persist_job(job, "hybrid_suite")
        except Exception as exc:
            with DOWNLOAD_JOBS_LOCK:
                job = DOWNLOAD_JOBS[job_id]
                job["status"] = "failed"
                job["error"] = str(exc)
                job["datasets"] = created_datasets
                _persist_job(job, "hybrid_suite")

    threading.Thread(target=_run_suite, daemon=True).start()
    with DOWNLOAD_JOBS_LOCK:
        return {k: v for k, v in DOWNLOAD_JOBS[job_id].items() if k != "_control"}


class CompleteMapReq(BaseModel):
    name: str = "GeoCorp_Complete_Map"
    west: float
    south: float
    east: float
    north: float
    min_zoom: int = 0
    max_zoom: int = 18
    tile_format: str = "png"
    custom_boundary: dict | None = None
    center_lat: float | None = None
    center_lon: float | None = None


def _build_mbtiles_to_file(
    mbtiles_path: str,
    name: str,
    provider: str,
    layer_content: str,
    west: float,
    south: float,
    east: float,
    north: float,
    tiles_by_zoom: dict[int, list[tuple[int, int, int]]],
    fmt: str = "png",
) -> dict:
    min_z = min(tiles_by_zoom.keys()) if tiles_by_zoom else 0
    max_z = max(tiles_by_zoom.keys()) if tiles_by_zoom else 0
    mb_conn = sqlite3.connect(mbtiles_path)
    live_count = 0
    fallback_count = 0
    try:
        mb_conn.executescript("""
            CREATE TABLE IF NOT EXISTS metadata (name TEXT, value TEXT);
            CREATE TABLE IF NOT EXISTS tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
            CREATE UNIQUE INDEX IF NOT EXISTS tile_index ON tiles (zoom_level, tile_column, tile_row);
        """)
        attr_map = {p["id"]: p["attribution"] for p in PROVIDER_CATALOG}
        attribution = attr_map.get(provider, f"GeoCorp GIS ({provider})")
        mb_conn.execute("DELETE FROM metadata")
        mb_conn.executemany(
            "INSERT INTO metadata VALUES (?, ?)",
            [
                ("name", name),
                ("type", "baselayer"),
                ("version", "1.2"),
                ("description", f"{layer_content} layer ({provider})"),
                ("format", fmt),
                ("bounds", f"{west},{south},{east},{north}"),
                ("minzoom", str(min_z)),
                ("maxzoom", str(max_z)),
                ("crs", "EPSG:3857"),
                ("scheme", "tms"),
                ("attribution", attribution),
            ],
        )

        def _fetch_one(item: tuple[int, int, int]):
            z, x, y_xyz = item
            tile_bytes = None
            was_live = False
            if provider == "terrarium_hillshade":
                raw_hs = render_terrarium_hillshade_tile(z, x, y_xyz)
                if raw_hs:
                    tile_bytes = raw_hs
                    was_live = True
            else:
                raw = _fetch_remote_tile(provider, z, x, y_xyz, attempts=2)
                if raw:
                    tile_bytes = _reencode_tile_bytes(raw, fmt)
                    was_live = True
            return z, x, y_xyz, tile_bytes, was_live

        with ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS) as pool:
            for z in sorted(tiles_by_zoom.keys()):
                for tz, x, y_xyz, tile_bytes, was_live in pool.map(_fetch_one, tiles_by_zoom[z]):
                    if was_live and tile_bytes:
                        live_count += 1
                    else:
                        tile_bytes = _render_fallback_raster_tile(provider, tz, x, y_xyz, fmt)
                        fallback_count += 1
                    mb_conn.execute(
                        "INSERT OR REPLACE INTO tiles (zoom_level, tile_column, tile_row, tile_data) VALUES (?, ?, ?, ?)",
                        (tz, x, _xyz_to_tms_y(tz, y_xyz), tile_bytes),
                    )
        mb_conn.commit()
    finally:
        mb_conn.close()
    return {
        "file": os.path.basename(mbtiles_path),
        "provider": provider,
        "layer_content": layer_content,
        "format": fmt,
        "crs": "EPSG:3857",
        "scheme": "tms",
        "min_zoom": min_z,
        "max_zoom": max_z,
        "tiles": live_count + fallback_count,
        "live_tiles": live_count,
        "size_bytes": os.path.getsize(mbtiles_path),
    }


@router.post("/map-datasets/download-complete-map")
def download_complete_map_single_file(body: CompleteMapReq, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    west = max(-180.0, min(180.0, float(body.west)))
    east = max(-180.0, min(180.0, float(body.east)))
    south = max(-85.05112878, min(85.05112878, float(body.south)))
    north = max(-85.05112878, min(85.05112878, float(body.north)))
    if west >= east or south >= north:
        raise HTTPException(status_code=422, detail="Invalid extent: ensure West < East and South < North")
    if body.custom_boundary:
        try:
            _validate_boundary_crs(body.custom_boundary, "EPSG:4326")
        except Exception as e:
            raise HTTPException(status_code=422, detail=f"Invalid custom boundary CRS/geometry: {e}")

    min_z = max(0, min(20, int(body.min_zoom)))
    req_max_z = max(min_z, min(22, int(body.max_zoom)))
    # Fit extent tiles inside a fast, reliable one-click budget (~120 tiles per layer)
    eff_max_z = min_z
    for z in range(min_z, req_max_z + 1):
        if _count_bbox_tiles(west, south, east, north, min_z, z) <= 120:
            eff_max_z = z
        else:
            break

    c_lat = float(body.center_lat) if body.center_lat is not None else (south + north) / 2.0
    c_lon = float(body.center_lon) if body.center_lon is not None else (west + east) / 2.0
    tiles_by_zoom = _enumerate_xyz_tiles_by_zoom(west, south, east, north, min_z, eff_max_z, body.custom_boundary)
    # Always ensure center high-detail close-up tiles up to min(req_max_z, provider_cap) when bbox had to cap lower
    if eff_max_z < min(req_max_z, 19):
        deep_z = min(req_max_z, 19)
        for z in range(eff_max_z + 1, deep_z + 1):
            tx, ty = _lonlat_to_tile(c_lon, c_lat, z)
            tiles_by_zoom[z] = [(z, tx, ty)]

    save_dir = get_save_dir()
    base_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in (body.name or "GeoCorp_Complete_Map")).strip("_") or "GeoCorp_Complete_Map"
    zip_path = _unique_target_path(save_dir, f"{base_name}_Complete_Map", "zip")
    fmt = "jpg" if body.tile_format == "jpg" else "png"

    tmp_dir = tempfile.mkdtemp(prefix="geocorp_complete_")
    try:
        # 1) Raster MBTiles layers (SQLite, EPSG:3857, PNG/JPEG, TMS row ordering)
        raster_specs = [
            ("01_satellite_imagery.mbtiles", "Satellite Imagery", "google_satellite", "satellite", fmt),
            ("02_roads_buildings_street.mbtiles", "Roads & Buildings Street Map", "osm", "roadmap", "png"),
            ("03_terrain_relief.mbtiles", "Terrain & Elevation", "opentopomap", "terrain", "png"),
            ("04_hybrid_composite.mbtiles", "Hybrid Composite", "google_hybrid", "hybrid", fmt),
        ]
        mbtiles_meta = []
        for fname, label, prov, content_t, layer_fmt in raster_specs:
            cap_z = PROVIDER_MAX_NATIVE_ZOOM.get(prov, 19)
            layer_tiles = {z: lst for z, lst in tiles_by_zoom.items() if z <= cap_z}
            if not layer_tiles:
                tx, ty = _lonlat_to_tile(c_lon, c_lat, min(cap_z, eff_max_z))
                layer_tiles = {min(cap_z, eff_max_z): [(min(cap_z, eff_max_z), tx, ty)]}
            mb_file = os.path.join(tmp_dir, fname)
            meta = _build_mbtiles_to_file(mb_file, f"{base_name} - {label}", prov, content_t, west, south, east, north, layer_tiles, layer_fmt)
            meta["archive_path"] = f"tiles/{fname}"
            mbtiles_meta.append(meta)

        # 2) Vector layers in WGS84 / EPSG:4326 (GeoJSON, JSON, TopoJSON)
        boundary_feats = []
        if body.custom_boundary:
            norm_b = _normalize_geojson(body.custom_boundary)
            for f in norm_b.get("features", []):
                props = dict(f.get("properties") or {})
                props.setdefault("layer", "boundaries")
                props.setdefault("crs", "EPSG:4326")
                boundary_feats.append({"type": "Feature", "properties": props, "geometry": f["geometry"]})
        else:
            boundary_feats.append({
                "type": "Feature",
                "properties": {"name": base_name, "layer": "extent_boundary", "crs": "EPSG:4326"},
                "geometry": {"type": "Polygon", "coordinates": [[[west, south], [east, south], [east, north], [west, north], [west, south]]]},
            })
        for ne_key in ("countries", "coastlines", "admin_boundaries"):
            try:
                sub = clip_natural_earth_layer(ne_key, west, south, east, north)
                for f in sub.get("features", []):
                    props = dict(f.get("properties") or {})
                    props["layer"] = ne_key
                    boundary_feats.append({"type": "Feature", "properties": props, "geometry": f["geometry"]})
            except Exception:
                pass
        boundaries_fc = {"type": "FeatureCollection", "features": boundary_feats}
        boundaries_topo = geojson_to_topojson(boundaries_fc, object_name="boundaries")

        roads_buildings_feats = []
        for ne_key in ("roads", "railroads", "places", "rivers"):
            try:
                sub = clip_natural_earth_layer(ne_key, west, south, east, north)
                for f in sub.get("features", []):
                    props = dict(f.get("properties") or {})
                    props["layer"] = ne_key
                    roads_buildings_feats.append({"type": "Feature", "properties": props, "geometry": f["geometry"]})
            except Exception:
                pass
        if (east - west) <= 0.12 and (north - south) <= 0.12:
            for kind in ("roads", "buildings"):
                try:
                    osm_fc = fetch_osm_overpass_features(west, south, east, north, kind=kind)
                    for f in osm_fc.get("features", []):
                        props = dict(f.get("properties") or {})
                        props["layer"] = kind
                        roads_buildings_feats.append({"type": "Feature", "properties": props, "geometry": f["geometry"]})
                except Exception:
                    pass

        with get_conn() as conn:
            comp_rows = conn.execute(
                "SELECT id, name, category, status, city, country, latitude, longitude FROM companies WHERE organization_id = ? AND is_archived = 0 AND latitude IS NOT NULL AND longitude IS NOT NULL",
                (ctx["org_id"],),
            ).fetchall()
        for r in comp_rows:
            if south <= r["latitude"] <= north and west <= r["longitude"] <= east:
                roads_buildings_feats.append({
                    "type": "Feature",
                    "properties": {"id": r["id"], "name": r["name"], "category": r["category"], "status": r["status"], "city": r["city"], "country": r["country"], "layer": "companies"},
                    "geometry": {"type": "Point", "coordinates": [r["longitude"], r["latitude"]]},
                })
        if not roads_buildings_feats:
            roads_buildings_feats = list(boundary_feats[:1])
        roads_buildings_fc = {"type": "FeatureCollection", "features": roads_buildings_feats}
        roads_buildings_topo = geojson_to_topojson(roads_buildings_fc, object_name="roads_and_buildings")

        combined_fc = {"type": "FeatureCollection", "features": boundary_feats + roads_buildings_feats}
        combined_topo = geojson_to_topojson(combined_fc, object_name="map_layers")

        manifest = {
            "package_name": base_name,
            "created_at": now_iso(),
            "extent_epsg4326": {"west": round(west, 7), "south": round(south, 7), "east": round(east, 7), "north": round(north, 7)},
            "specification": {
                "layers": ["roads", "buildings", "terrain", "satellite_imagery", "boundaries"],
                "vector_maps": {
                    "formats": [".geojson", ".json", ".topojson"],
                    "crs": "WGS84 / EPSG:4326",
                    "topojson_import_rule": "Automatically converted to GeoJSON using largest available object",
                },
                "raster_maps": {
                    "format": "MBTiles (.mbtiles)",
                    "engine": "SQLite",
                    "crs": "Web Mercator (EPSG:3857)",
                    "tile_image_format": [fmt.upper(), "PNG"],
                    "tile_row_ordering": "Standard TMS",
                },
            },
            "raster_mbtiles": mbtiles_meta,
            "vector_files": {
                "boundaries_geojson": {"path": "vectors/boundaries.geojson", "features": len(boundary_feats), "crs": "EPSG:4326"},
                "boundaries_json": {"path": "vectors/boundaries.json", "features": len(boundary_feats), "crs": "EPSG:4326"},
                "boundaries_topojson": {"path": "vectors/boundaries.topojson", "largest_object": "boundaries", "crs": "EPSG:4326"},
                "roads_buildings_geojson": {"path": "vectors/roads_and_buildings.geojson", "features": len(roads_buildings_feats), "crs": "EPSG:4326"},
                "roads_buildings_topojson": {"path": "vectors/roads_and_buildings.topojson", "largest_object": "roads_and_buildings", "crs": "EPSG:4326"},
                "all_layers_geojson": {"path": "vectors/all_layers_combined.geojson", "features": len(combined_fc["features"]), "crs": "EPSG:4326"},
                "all_layers_topojson": {"path": "vectors/all_layers_combined.topojson", "largest_object": "map_layers", "crs": "EPSG:4326"},
            },
        }

        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for m in mbtiles_meta:
                zf.write(os.path.join(tmp_dir, m["file"]), arcname=m["archive_path"])
            zf.writestr("vectors/boundaries.geojson", json.dumps(boundaries_fc, ensure_ascii=False, indent=2))
            zf.writestr("vectors/boundaries.json", json.dumps(boundaries_fc, ensure_ascii=False, indent=2))
            zf.writestr("vectors/boundaries.topojson", json.dumps(boundaries_topo, ensure_ascii=False))
            zf.writestr("vectors/roads_and_buildings.geojson", json.dumps(roads_buildings_fc, ensure_ascii=False, indent=2))
            zf.writestr("vectors/roads_and_buildings.topojson", json.dumps(roads_buildings_topo, ensure_ascii=False))
            zf.writestr("vectors/all_layers_combined.geojson", json.dumps(combined_fc, ensure_ascii=False, indent=2))
            zf.writestr("vectors/all_layers_combined.topojson", json.dumps(combined_topo, ensure_ascii=False))
            zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    filename = os.path.basename(zip_path)
    return {
        "filename": filename,
        "save_path": zip_path,
        "size_bytes": os.path.getsize(zip_path),
        "download_url": f"/api/v1/map-datasets/download-saved-file?filename={filename}",
        "manifest": manifest,
    }


@router.get("/map-datasets/{dataset_id}/download")
def download_map_dataset(dataset_id: str, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.download")
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM map_datasets WHERE id = ? AND organization_id = ?", (dataset_id, ctx["org_id"])).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Map dataset not found")

    cov = json.loads(row["coverage_json"] or "{}")
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in row["name"])
    mbtiles_path = _resolve_mbtiles_path(dataset_id)
    if mbtiles_path and os.path.exists(mbtiles_path):
        return FileResponse(
            mbtiles_path,
            media_type="application/vnd.sqlite3",
            filename=os.path.basename(mbtiles_path),
            headers={"X-Save-Path": mbtiles_path},
        )
    vec_path = cov.get("save_path") or _unique_target_path(get_save_dir(), row["name"], "geojson")
    fc_bytes = (row["geojson_data"] or "{}").encode("utf-8")
    if not os.path.exists(vec_path):
        os.makedirs(os.path.dirname(vec_path), exist_ok=True)
        with open(vec_path, "wb") as f:
            f.write(fc_bytes)
    return Response(
        content=fc_bytes,
        media_type="application/geo+json",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}.geojson"',
            "Content-Length": str(len(fc_bytes)),
            "X-Save-Path": vec_path,
        },
    )


@router.delete("/map-datasets/{dataset_id}")
def delete_map_dataset(dataset_id: str, ctx: dict = Depends(get_auth_context)):
    require_perm(ctx, "maps.delete")
    mbtiles_path = _resolve_mbtiles_path(dataset_id)
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM map_datasets WHERE id = ? AND organization_id = ?", (dataset_id, ctx["org_id"])).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Map dataset not found")
        conn.execute("DELETE FROM map_datasets WHERE id = ? AND organization_id = ?", (dataset_id, ctx["org_id"]))
        write_audit(conn, ctx["org_id"], ctx["user_id"], ctx["email"], "map.delete", "map_dataset", dataset_id, {})
    if mbtiles_path and os.path.exists(mbtiles_path):
        os.remove(mbtiles_path)
    return {"deleted": True}
