import io
import json
import math
import os
import threading
import urllib.parse
import urllib.request
from PIL import Image

PROVIDER_CACHE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".cache", "providers"))
NE_CACHE_DIR = os.path.join(PROVIDER_CACHE_DIR, "natural_earth")
os.makedirs(NE_CACHE_DIR, exist_ok=True)
_NE_LOCK = threading.Lock()

WEBMERCATOR_HALF = 20037508.342789244

PROVIDER_CATALOG = [
    {
        "id": "esri_satellite",
        "name": "Esri World Imagery",
        "layer_role": "satellite",
        "interface": "XYZ",
        "license": "Esri Master License / ArcGIS Online Terms",
        "attribution": "Esri, Maxar, Earthstar Geographics, and the GIS User Community",
        "max_native_zoom": 19,
        "supports_date": False,
        "description": "High-resolution global natural-color satellite & aerial imagery.",
    },
    {
        "id": "google_satellite",
        "name": "Google Maps — Satellite Imagery",
        "layer_role": "satellite",
        "interface": "XYZ",
        "license": "Subject to Google Maps Platform Terms of Service",
        "attribution": "Google Satellite Imagery",
        "max_native_zoom": 22,
        "supports_date": False,
        "description": "Ultra-high-detail satellite and aerial imagery up to z22 where available.",
    },
    {
        "id": "nasa_gibs_viirs",
        "name": "NASA Earthdata / GIBS (VIIRS TrueColor)",
        "layer_role": "satellite",
        "interface": "WMTS",
        "license": "NASA Open Data Policy (Public Domain)",
        "attribution": "NASA EOSDIS Global Imagery Browse Services (GIBS)",
        "max_native_zoom": 9,
        "supports_date": True,
        "description": "Daily cloud-contextual global satellite true-color imagery with historical date selection.",
    },
    {
        "id": "nasa_gibs_bluemarble",
        "name": "NASA GIBS Blue Marble Next Generation",
        "layer_role": "satellite",
        "interface": "WMTS",
        "license": "NASA Open Data Policy (Public Domain)",
        "attribution": "NASA Earth Observatory Blue Marble",
        "max_native_zoom": 8,
        "supports_date": False,
        "description": "Cloud-free global natural-color composite satellite mosaic.",
    },
    {
        "id": "copernicus_stac",
        "name": "Copernicus Data Space (Sentinel-2 L2A)",
        "layer_role": "satellite",
        "interface": "STAC",
        "license": "Copernicus Sentinel Data Terms (Free & Open)",
        "attribution": "Contains modified Copernicus Sentinel data",
        "max_native_zoom": 14,
        "supports_date": True,
        "description": "Scene search with cloud-cover filtering and date range via official Copernicus STAC API.",
    },
    {
        "id": "openaerialmap",
        "name": "OpenAerialMap (Open Aerial Photography)",
        "layer_role": "satellite",
        "interface": "REST / TMS",
        "license": "CC-BY 4.0 / ODbL (per scene)",
        "attribution": "OpenAerialMap contributors",
        "max_native_zoom": 21,
        "supports_date": True,
        "description": "High-resolution community & drone aerial photography indexed by bounding box.",
    },
    {
        "id": "gebco_wms",
        "name": "GEBCO Latest Ocean Bathymetry",
        "layer_role": "bathymetry",
        "interface": "WMS 1.3.0",
        "license": "GEBCO Terms of Use (Public Domain / Attribution)",
        "attribution": "GEBCO Compilation Group (www.gebco.net)",
        "max_native_zoom": 12,
        "supports_date": False,
        "description": "Official ocean bathymetry, underwater mountains, ridges, continental shelves, and trenches.",
    },
    {
        "id": "esri_ocean",
        "name": "Esri World Ocean Bathymetry Base",
        "layer_role": "bathymetry",
        "interface": "XYZ",
        "license": "Esri / GEBCO / NOAA",
        "attribution": "Esri, GEBCO, NOAA, Garmin",
        "max_native_zoom": 13,
        "supports_date": False,
        "description": "Shaded blue ocean-floor relief showing underwater ridges, shelves, and deep-sea basins.",
    },
    {
        "id": "terrarium_hillshade",
        "name": "Terrain Shaded Relief (Terrarium DEM Hillshade)",
        "layer_role": "terrain",
        "interface": "XYZ + DEM Shader",
        "license": "Mapzen / AWS Terrain Tiles Open License",
        "attribution": "AWS Open Data / Mapzen Terrarium DEM",
        "max_native_zoom": 15,
        "supports_date": False,
        "description": "Computed shaded terrain relief and slope illumination from 30m digital elevation data.",
    },
    {
        "id": "aws_terrarium",
        "name": "Elevation DEM (Terrarium RGB 30m)",
        "layer_role": "terrain",
        "interface": "XYZ",
        "license": "Mapzen / AWS Terrain Tiles Open License",
        "attribution": "AWS Open Data / Mapzen Terrarium DEM",
        "max_native_zoom": 15,
        "supports_date": False,
        "description": "Numerical elevation raster (meters) for terrain analysis, slope, and contours.",
    },
    {
        "id": "usgs_3dep",
        "name": "USGS 3DEP Elevation & Shaded Relief",
        "layer_role": "terrain",
        "interface": "ArcGIS ImageServer",
        "license": "USGS Public Domain",
        "attribution": "U.S. Geological Survey (USGS) The National Map",
        "max_native_zoom": 15,
        "supports_date": False,
        "description": "Official USGS elevation and shaded relief service.",
    },
    {
        "id": "opentopomap",
        "name": "OpenTopoMap (Terrain & Contours)",
        "layer_role": "terrain",
        "interface": "XYZ",
        "license": "CC-BY-SA",
        "attribution": "© OpenTopoMap (CC-BY-SA)",
        "max_native_zoom": 17,
        "supports_date": False,
        "description": "Topographic terrain shading with elevation contours.",
    },
    {
        "id": "osm",
        "name": "OpenStreetMap / Geofabrik Roads & Features",
        "layer_role": "roads",
        "interface": "XYZ / PBF / Overpass",
        "license": "Open Database License (ODbL)",
        "attribution": "© OpenStreetMap contributors",
        "max_native_zoom": 19,
        "supports_date": False,
        "description": "Global roads, highways, railways, buildings, rivers, and geographic labels.",
    },
    {
        "id": "natural_earth",
        "name": "Natural Earth (Borders, Coastlines, Places, Rivers)",
        "layer_role": "boundaries",
        "interface": "GeoJSON",
        "license": "Public Domain",
        "attribution": "Made with Natural Earth",
        "max_native_zoom": 12,
        "supports_date": False,
        "description": "International borders, administrative regions, coastlines, islands, rivers, and populated places.",
    },
]


def tile_xyz_to_mercator_bbox(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    n = 1 << z
    tile_span = (2.0 * WEBMERCATOR_HALF) / n
    min_x = -WEBMERCATOR_HALF + x * tile_span
    max_x = min_x + tile_span
    max_y = WEBMERCATOR_HALF - y * tile_span
    min_y = max_y - tile_span
    return min_x, min_y, max_x, max_y


def build_provider_tile_url(provider: str, z: int, x: int, y: int, imagery_date: str = "") -> str:
    if provider == "gebco_wms":
        mx1, my1, mx2, my2 = tile_xyz_to_mercator_bbox(z, x, y)
        return (
            "https://wms.gebco.net/mapserv?request=GetMap&service=WMS&version=1.3.0"
            f"&layers=GEBCO_LATEST&styles=&crs=EPSG:3857&bbox={mx1},{my1},{mx2},{my2}"
            "&width=256&height=256&format=image/png"
        )
    if provider == "esri_ocean":
        return f"https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}"
    if provider == "esri_ocean_ref":
        return f"https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Reference/MapServer/tile/{z}/{y}/{x}"
    if provider == "esri_satellite":
        return f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
    if provider == "nasa_gibs_viirs":
        date_str = imagery_date.strip() or "2026-10-01"
        zz = min(9, z)
        return (
            "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/"
            f"VIIRS_SNPP_CorrectedReflectance_TrueColor/default/{date_str}/"
            f"GoogleMapsCompatible_Level9/{zz}/{y}/{x}.jpg"
        )
    if provider == "nasa_gibs_bluemarble":
        zz = min(8, z)
        return (
            "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/"
            "BlueMarble_NextGeneration/default/2004-08-01/"
            f"GoogleMapsCompatible_Level8/{zz}/{y}/{x}.jpg"
        )
    if provider == "usgs_3dep":
        mx1, my1, mx2, my2 = tile_xyz_to_mercator_bbox(z, x, y)
        return (
            "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
            f"?bbox={mx1},{my1},{mx2},{my2}&bboxSR=3857&size=256,256&f=image&format=png"
        )
    if provider == "google_roadmap":
        return f"https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"
    if provider == "google_satellite":
        return f"https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}"
    if provider == "google_terrain":
        return f"https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}"
    if provider == "google_hybrid":
        return f"https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
    if provider == "osm":
        return f"https://tile.openstreetmap.org/{z}/{x}/{y}.png"
    if provider == "opentopomap":
        return f"https://a.tile.opentopomap.org/{z}/{x}/{y}.png"
    if provider == "aws_terrarium":
        return f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
    return ""


def render_terrarium_hillshade_tile(z: int, x: int, y: int) -> bytes | None:
    """Compute a real shaded terrain relief tile from AWS Terrarium DEM."""
    dem_z = min(15, z)
    delta = z - dem_z
    dx = x >> delta
    dy = y >> delta
    url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{dem_z}/{dx}/{dy}.png"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "GeoCorpGIS/5.0"})
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            if resp.status != 200:
                return None
            src = Image.open(io.BytesIO(resp.read())).convert("RGB")
    except Exception:
        return None

    if delta > 0:
        scale = 1 << delta
        sub_w = 256 / scale
        ox = (x & (scale - 1)) * sub_w
        oy = (y & (scale - 1)) * sub_w
        src = src.crop((ox, oy, ox + sub_w, oy + sub_w)).resize((256, 256), Image.Resampling.BILINEAR)

    px = src.load()
    out = Image.new("RGBA", (256, 256))
    opx = out.load()

    # Pre-decode elevation grid
    elev = [[0.0] * 256 for _ in range(256)]
    for j in range(256):
        for i in range(256):
            r, g, b = px[i, j]
            elev[j][i] = (r * 256.0 + g + b / 256.0) - 32768.0

    # Horn hillshade constants (NW sun: azimuth 315 deg, altitude 45 deg)
    zenith = math.radians(45.0)
    azimuth = math.radians(315.0)
    cos_z = math.cos(zenith)
    sin_z = math.sin(zenith)
    cell_m = max(15.0, 156543.03 * 0.7 / (2 ** min(15, z)))

    for j in range(256):
        jm = max(0, j - 1)
        jp = min(255, j + 1)
        for i in range(256):
            im = max(0, i - 1)
            ip = min(255, i + 1)
            dz_dx = (elev[j][ip] - elev[j][im]) / (2.0 * cell_m)
            dz_dy = (elev[jp][i] - elev[jm][i]) / (2.0 * cell_m)
            slope = math.atan(math.sqrt(dz_dx * dz_dx + dz_dy * dz_dy))
            aspect = math.atan2(dz_dy, -dz_dx) if (dz_dx != 0 or dz_dy != 0) else 0.0
            hs = cos_z * math.cos(slope) + sin_z * math.sin(slope) * math.cos(azimuth - aspect)
            shade = max(0, min(255, int(hs * 255)))
            e_val = elev[j][i]
            # Subtle transparent tint over ocean (<=0m) vs warm/green terrain relief on land
            if e_val <= 0.1:
                opx[i, j] = (shade, shade, min(255, shade + 12), 40)
            else:
                opx[i, j] = (shade, shade, shade, 150)

    buf = io.BytesIO()
    out.save(buf, format="PNG")
    return buf.getvalue()


def search_copernicus_stac(
    west: float,
    south: float,
    east: float,
    north: float,
    start_date: str = "2026-09-01",
    end_date: str = "2026-11-22",
    max_cloud_cover: float = 20.0,
    limit: int = 12,
) -> dict:
    payload = {
        "collections": ["sentinel-2-l2a"],
        "bbox": [west, south, east, north],
        "datetime": f"{start_date}T00:00:00Z/{end_date}T23:59:59Z",
        "limit": max(1, min(30, limit)),
    }
    req = urllib.request.Request(
        "https://catalogue.dataspace.copernicus.eu/stac/search",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "GeoCorpGIS/5.0"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    scenes = []
    for feat in data.get("features", []):
        props = feat.get("properties") or {}
        cloud = props.get("eo:cloud_cover")
        if cloud is not None and float(cloud) > max_cloud_cover:
            continue
        assets = feat.get("assets") or {}
        thumb = (assets.get("thumbnail") or assets.get("rendered_preview") or {}).get("href")
        scenes.append({
            "id": feat.get("id"),
            "datetime": props.get("datetime"),
            "cloud_cover": cloud,
            "platform": props.get("platform"),
            "bbox": feat.get("bbox"),
            "geometry": feat.get("geometry"),
            "thumbnail_url": thumb,
            "stac_collection": "sentinel-2-l2a",
        })
    return {
        "provider": "Copernicus Data Space Ecosystem",
        "collection": "sentinel-2-l2a",
        "license": "Copernicus Free & Open Data",
        "count": len(scenes),
        "matched_count": len(scenes),
        "scenes": scenes,
    }


def search_openaerialmap(west: float, south: float, east: float, north: float, limit: int = 12) -> dict:
    bbox_str = f"{west},{south},{east},{north}"
    url = f"https://api.openaerialmap.org/meta?bbox={urllib.parse.quote(bbox_str)}&limit={max(1, min(25, limit))}"
    req = urllib.request.Request(url, headers={"User-Agent": "GeoCorpGIS/5.0"})
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    results = []
    for item in data.get("results", []):
        props = item.get("properties") or {}
        tms = props.get("tms") or item.get("uuid")
        results.append({
            "id": item.get("_id") or item.get("uuid"),
            "title": item.get("title") or "OpenAerialMap Scene",
            "acquisition_start": item.get("acquisition_start"),
            "gsd_m": item.get("gsd"),
            "platform": item.get("platform"),
            "provider": item.get("provider"),
            "license": item.get("license") or "CC-BY 4.0",
            "tms_url": props.get("tms"),
            "thumbnail_url": props.get("thumbnail"),
            "bbox": item.get("bbox"),
        })
    return {
        "provider": "OpenAerialMap",
        "count": len(results),
        "matched_count": len(results),
        "scenes": results,
    }


def search_geofabrik_extracts(query: str = "") -> dict:
    cache_file = os.path.join(PROVIDER_CACHE_DIR, "geofabrik_index.json")
    if not os.path.exists(cache_file):
        req = urllib.request.Request("https://download.geofabrik.de/index-v1.json", headers={"User-Agent": "GeoCorpGIS/5.0"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read()
        with open(cache_file, "wb") as f:
            f.write(raw)
    with open(cache_file, "r", encoding="utf-8") as f:
        idx = json.load(f)

    q = query.strip().lower()
    matches = []
    for feat in idx.get("features", []):
        props = feat.get("properties") or {}
        name = str(props.get("name") or "")
        pid = str(props.get("id") or "")
        if q and q not in name.lower() and q not in pid.lower():
            continue
        urls = props.get("urls") or {}
        matches.append({
            "id": pid,
            "name": name,
            "parent": props.get("parent"),
            "pbf_url": urls.get("pbf"),
            "shp_zip_url": urls.get("shp"),
        })
    return {
        "provider": "Geofabrik / OpenStreetMap",
        "license": "Open Database License (ODbL)",
        "total": len(matches),
        "extracts": matches[:40],
    }


NE_URLS = {
    "countries": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson",
    "admin_boundaries": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_1_states_provinces_lines.geojson",
    "coastlines": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_coastline.geojson",
    "places": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_populated_places.geojson",
    "rivers": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_rivers_lake_centerlines.geojson",
    "roads": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_roads.geojson",
    "railroads": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_railroads.geojson",
}


def _load_natural_earth_dataset(dataset_key: str) -> dict:
    url = NE_URLS.get(dataset_key)
    if not url:
        raise ValueError(f"Unknown Natural Earth dataset '{dataset_key}'")
    local_path = os.path.join(NE_CACHE_DIR, f"{dataset_key}.geojson")
    with _NE_LOCK:
        if not os.path.exists(local_path):
            req = urllib.request.Request(url, headers={"User-Agent": "GeoCorpGIS/5.0"})
            with urllib.request.urlopen(req, timeout=25) as resp:
                raw = resp.read()
            with open(local_path, "wb") as f:
                f.write(raw)
    with open(local_path, "r", encoding="utf-8") as f:
        return json.load(f)


def _geom_intersects_bbox(geom: dict, west: float, south: float, east: float, north: float) -> bool:
    if not geom:
        return False
    gt = geom.get("type")
    coords = geom.get("coordinates")
    pts: list[tuple[float, float]] = []

    def _collect(c, depth):
        if depth == 0:
            if isinstance(c, (list, tuple)) and len(c) >= 2:
                pts.append((float(c[0]), float(c[1])))
        elif isinstance(c, list):
            for sub in c:
                _collect(sub, depth - 1)

    depth_map = {"Point": 0, "MultiPoint": 1, "LineString": 1, "MultiLineString": 2, "Polygon": 2, "MultiPolygon": 3}
    if gt in depth_map:
        _collect(coords, depth_map[gt])
    elif gt == "GeometryCollection":
        return any(_geom_intersects_bbox(g, west, south, east, north) for g in geom.get("geometries", []))

    if not pts:
        return False
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    if max(xs) < west or min(xs) > east or max(ys) < south or min(ys) > north:
        return False
    return True


def clip_natural_earth_layer(dataset_key: str, west: float, south: float, east: float, north: float, max_features: int = 3000) -> dict:
    fc = _load_natural_earth_dataset(dataset_key)
    clipped = []
    for feat in fc.get("features", []):
        if _geom_intersects_bbox(feat.get("geometry"), west, south, east, north):
            clipped.append(feat)
            if len(clipped) >= max_features:
                break
    return {
        "type": "FeatureCollection",
        "features": clipped,
    }


def fetch_osm_overpass_features(kind: str, west: float, south: float, east: float, north: float) -> dict | None:
    """Best-effort fast Overpass query for small/city extents; returns None on timeout so caller falls back cleanly."""
    if (east - west) > 0.35 or (north - south) > 0.35:
        return None
    if kind == "roads":
        q = f'[out:json][timeout:6];(way["highway"]({south},{west},{north},{east});way["railway"]({south},{west},{north},{east}););out geom 800;'
    elif kind == "buildings":
        q = f'[out:json][timeout:6];way["building"]({south},{west},{north},{east});out geom 800;'
    else:
        q = f'[out:json][timeout:6];(node["place"]({south},{west},{north},{east});way["waterway"]({south},{west},{north},{east}););out geom 400;'

    for endpoint in ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"):
        try:
            req = urllib.request.Request(
                endpoint,
                data=urllib.parse.urlencode({"data": q}).encode("utf-8"),
                headers={"User-Agent": "GeoCorpGIS/5.0"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=7) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            feats = []
            for el in data.get("elements", []):
                tags = el.get("tags") or {}
                if el.get("type") == "node" and "lat" in el and "lon" in el:
                    feats.append({
                        "type": "Feature",
                        "properties": {"osm_id": el.get("id"), **tags},
                        "geometry": {"type": "Point", "coordinates": [el["lon"], el["lat"]]},
                    })
                elif el.get("type") == "way" and el.get("geometry"):
                    coords = [[pt["lon"], pt["lat"]] for pt in el["geometry"]]
                    is_poly = bool(tags.get("building") or tags.get("natural") == "water") and len(coords) >= 4
                    if is_poly:
                        if coords[0] != coords[-1]:
                            coords.append(coords[0])
                        geom = {"type": "Polygon", "coordinates": [coords]}
                    else:
                        geom = {"type": "LineString", "coordinates": coords}
                    feats.append({
                        "type": "Feature",
                        "properties": {"osm_id": el.get("id"), **tags},
                        "geometry": geom,
                    })
            return {"type": "FeatureCollection", "features": feats}
        except Exception:
            continue
    return None
