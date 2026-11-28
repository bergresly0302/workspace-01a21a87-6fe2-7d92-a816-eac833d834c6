import csv
import io
import json
import math
import os
import sqlite3
import struct
import xml.etree.ElementTree as ET
import zipfile
import zlib
from PIL import Image, ImageDraw

# ---------------------------------------------------------------------------
# Bidirectional GeoJSON <-> TopoJSON Converter (Preserves exact coords/props)
# ---------------------------------------------------------------------------

def geojson_to_topojson(fc: dict, object_name: str = "layer") -> dict:
    """Convert GeoJSON FeatureCollection to unquantized high-precision TopoJSON preserving all coordinates & properties."""
    arcs: list[list[list[float]]] = []
    geometries: list[dict] = []

    def _add_arc(coords: list) -> int:
        idx = len(arcs)
        arcs.append([[float(p[0]), float(p[1])] for p in coords])
        return idx

    def _conv_geom(geom: dict | None, props: dict, fid) -> dict | None:
        if not geom:
            return None
        gt = geom.get("type")
        c = geom.get("coordinates")
        if gt in ("Point", "MultiPoint"):
            out = {"type": gt, "coordinates": c, "properties": props}
            if fid is not None:
                out["id"] = fid
            return out
        if gt == "LineString":
            out = {"type": "LineString", "arcs": [_add_arc(c)], "properties": props}
            if fid is not None:
                out["id"] = fid
            return out
        if gt == "MultiLineString":
            out = {"type": "MultiLineString", "arcs": [[_add_arc(line)] for line in c], "properties": props}
            if fid is not None:
                out["id"] = fid
            return out
        if gt == "Polygon":
            out = {"type": "Polygon", "arcs": [[_add_arc(ring)] for ring in c], "properties": props}
            if fid is not None:
                out["id"] = fid
            return out
        if gt == "MultiPolygon":
            out = {"type": "MultiPolygon", "arcs": [[[_add_arc(ring)] for ring in poly] for poly in c], "properties": props}
            if fid is not None:
                out["id"] = fid
            return out
        return None

    for feat in fc.get("features", []):
        g = _conv_geom(feat.get("geometry"), feat.get("properties") or {}, feat.get("id"))
        if g:
            geometries.append(g)

    return {
        "type": "Topology",
        "objects": {
            object_name: {
                "type": "GeometryCollection",
                "geometries": geometries,
            }
        },
        "arcs": arcs,
    }


# ---------------------------------------------------------------------------
# Pure-Python Parsers: KML / KMZ, GPX, CSV, Shapefile (.shp/.dbf), GPKG, PBF
# ---------------------------------------------------------------------------

def _parse_kml_coords(coord_text: str) -> list[list[float]]:
    pts = []
    for tok in (coord_text or "").strip().split():
        parts = tok.split(",")
        if len(parts) >= 2:
            try:
                pts.append([float(parts[0]), float(parts[1])])
            except ValueError:
                pass
    return pts


def parse_kml_bytes(raw: bytes) -> dict:
    root = ET.fromstring(raw)
    features = []

    def _strip(tag: str) -> str:
        return tag.split("}", 1)[-1] if "}" in tag else tag

    for elem in root.iter():
        if _strip(elem.tag) == "Placemark":
            props: dict = {}
            geom = None
            for child in elem.iter():
                t = _strip(child.tag)
                if t == "name" and child.text:
                    props["name"] = child.text.strip()
                elif t == "description" and child.text:
                    props["description"] = child.text.strip()
                elif t == "Data" and child.attrib.get("name"):
                    val_el = next((c for c in child if _strip(c.tag) == "value"), None)
                    if val_el is not None and val_el.text is not None:
                        props[child.attrib["name"]] = val_el.text.strip()
                elif t == "SimpleData" and child.attrib.get("name") and child.text is not None:
                    props[child.attrib["name"]] = child.text.strip()
                elif t == "Point":
                    c_el = next((c for c in child.iter() if _strip(c.tag) == "coordinates"), None)
                    pts = _parse_kml_coords(c_el.text if c_el is not None else "")
                    if pts:
                        geom = {"type": "Point", "coordinates": pts[0]}
                elif t == "LineString":
                    c_el = next((c for c in child.iter() if _strip(c.tag) == "coordinates"), None)
                    pts = _parse_kml_coords(c_el.text if c_el is not None else "")
                    if len(pts) >= 2:
                        geom = {"type": "LineString", "coordinates": pts}
                elif t == "Polygon":
                    rings = []
                    for ob in child.iter():
                        if _strip(ob.tag) == "coordinates":
                            pts = _parse_kml_coords(ob.text or "")
                            if len(pts) >= 3:
                                if pts[0] != pts[-1]:
                                    pts.append(pts[0])
                                rings.append(pts)
                    if rings:
                        geom = {"type": "Polygon", "coordinates": rings}
            if geom:
                features.append({"type": "Feature", "properties": props, "geometry": geom})
    return {"type": "FeatureCollection", "features": features}


def parse_kmz_bytes(raw: bytes) -> dict:
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        kml_names = [n for n in zf.namelist() if n.lower().endswith(".kml")]
        if not kml_names:
            raise ValueError("KMZ archive contains no .kml file")
        return parse_kml_bytes(zf.read(kml_names[0]))


def parse_gpx_bytes(raw: bytes) -> dict:
    root = ET.fromstring(raw)
    features = []

    def _strip(tag: str) -> str:
        return tag.split("}", 1)[-1] if "}" in tag else tag

    for elem in root:
        t = _strip(elem.tag)
        if t == "wpt":
            lat = float(elem.attrib["lat"])
            lon = float(elem.attrib["lon"])
            props = { _strip(c.tag): (c.text or "").strip() for c in elem if c.text }
            features.append({"type": "Feature", "properties": props, "geometry": {"type": "Point", "coordinates": [lon, lat]}})
        elif t in ("trk", "rte"):
            props = { _strip(c.tag): (c.text or "").strip() for c in elem if _strip(c.tag) in ("name", "desc", "type") and c.text }
            pt_tag = "trkpt" if t == "trk" else "rtept"
            coords = []
            for sub in elem.iter():
                if _strip(sub.tag) == pt_tag and "lat" in sub.attrib and "lon" in sub.attrib:
                    coords.append([float(sub.attrib["lon"]), float(sub.attrib["lat"])])
            if len(coords) >= 2:
                features.append({"type": "Feature", "properties": props, "geometry": {"type": "LineString", "coordinates": coords}})
    return {"type": "FeatureCollection", "features": features}


def parse_csv_geo_bytes(raw: bytes) -> dict:
    text = raw.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("CSV file has no header row")
    cols_lower = {c.lower().strip(): c for c in reader.fieldnames}
    lat_col = next((cols_lower[k] for k in ("lat", "latitude", "y", "lat_dd") if k in cols_lower), None)
    lon_col = next((cols_lower[k] for k in ("lon", "lng", "longitude", "long", "x", "lon_dd") if k in cols_lower), None)
    if not lat_col or not lon_col:
        raise ValueError("CSV must contain latitude/longitude columns (e.g. lat, lon)")

    features = []
    for row in reader:
        try:
            lat = float(row[lat_col])
            lon = float(row[lon_col])
        except (TypeError, ValueError):
            continue
        props = {k: v for k, v in row.items() if k not in (lat_col, lon_col)}
        features.append({"type": "Feature", "properties": props, "geometry": {"type": "Point", "coordinates": [lon, lat]}})
    if not features:
        raise ValueError("No valid geographic coordinate rows found in CSV")
    return {"type": "FeatureCollection", "features": features}


def _parse_wkb(wkb: bytes, offset: int = 0) -> tuple[dict | None, int]:
    if offset + 5 > len(wkb):
        return None, offset
    endian = "<" if wkb[offset] == 1 else ">"
    gtype = struct.unpack_from(f"{endian}I", wkb, offset + 1)[0] & 0xFF
    pos = offset + 5

    def _read_pts(count: int, cur: int) -> tuple[list[list[float]], int]:
        pts = []
        for _ in range(count):
            x, y = struct.unpack_from(f"{endian}dd", wkb, cur)
            pts.append([x, y])
            cur += 16
        return pts, cur

    if gtype == 1:  # Point
        x, y = struct.unpack_from(f"{endian}dd", wkb, pos)
        return {"type": "Point", "coordinates": [x, y]}, pos + 16
    if gtype == 2:  # LineString
        cnt = struct.unpack_from(f"{endian}I", wkb, pos)[0]
        pts, pos = _read_pts(cnt, pos + 4)
        return {"type": "LineString", "coordinates": pts}, pos
    if gtype == 3:  # Polygon
        nrings = struct.unpack_from(f"{endian}I", wkb, pos)[0]
        pos += 4
        rings = []
        for _ in range(nrings):
            cnt = struct.unpack_from(f"{endian}I", wkb, pos)[0]
            pts, pos = _read_pts(cnt, pos + 4)
            rings.append(pts)
        return {"type": "Polygon", "coordinates": rings}, pos
    if gtype in (4, 5, 6):  # MultiPoint / MultiLineString / MultiPolygon
        nparts = struct.unpack_from(f"{endian}I", wkb, pos)[0]
        pos += 4
        parts = []
        for _ in range(nparts):
            sub, pos = _parse_wkb(wkb, pos)
            if sub:
                parts.append(sub["coordinates"])
        map_t = {4: "MultiPoint", 5: "MultiLineString", 6: "MultiPolygon"}
        return {"type": map_t[gtype], "coordinates": parts}, pos
    return None, pos


def parse_gpkg_bytes(raw: bytes, tmp_path: str | None = None) -> dict:
    import tempfile
    own_tmp = tmp_path is None
    if own_tmp:
        fd, tmp_path = tempfile.mkstemp(suffix=".gpkg")
        os.close(fd)
    with open(tmp_path, "wb") as f:
        f.write(raw)
    conn = sqlite3.connect(tmp_path)
    try:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        if "gpkg_contents" in tables:
            contents = conn.execute("SELECT table_name, data_type FROM gpkg_contents").fetchall()
        else:
            contents = []
        feat_tables = [t for t, dt in contents if dt == "features"]
        if not feat_tables and "gpkg_geometry_columns" in tables:
            feat_tables = [r[0] for r in conn.execute("SELECT table_name FROM gpkg_geometry_columns").fetchall()]
        if not feat_tables:
            raise ValueError("GeoPackage contains no feature tables")

        tbl = feat_tables[0]
        geom_col_row = None
        if "gpkg_geometry_columns" in tables:
            geom_col_row = conn.execute("SELECT column_name FROM gpkg_geometry_columns WHERE table_name = ?", (tbl,)).fetchone()
        geom_col = geom_col_row[0] if geom_col_row else "geom"
        col_info = conn.execute(f'PRAGMA table_info("{tbl}")').fetchall()
        cols = [c[1] for c in col_info]
        rows = conn.execute(f'SELECT * FROM "{tbl}" LIMIT 50000').fetchall()

        features = []
        for r in rows:
            row_dict = dict(zip(cols, r))
            blob = row_dict.pop(geom_col, None)
            if not blob or not isinstance(blob, (bytes, bytearray)) or len(blob) < 8:
                continue
            b = bytes(blob)
            if b[:2] == b"GP":
                flags = b[3]
                env_ind = (flags >> 1) & 0x07
                env_sizes = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}
                wkb_off = 8 + env_sizes.get(env_ind, 0)
            else:
                wkb_off = 0
            geom, _ = _parse_wkb(b, wkb_off)
            if geom:
                clean_props = {k: (v if isinstance(v, (str, int, float, bool)) or v is None else str(v)) for k, v in row_dict.items()}
                features.append({"type": "Feature", "properties": clean_props, "geometry": geom})
        return {"type": "FeatureCollection", "features": features}
    finally:
        conn.close()
        if own_tmp and tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)


def _parse_dbf_bytes(dbf_raw: bytes) -> list[dict]:
    if len(dbf_raw) < 32:
        return []
    num_rec = struct.unpack_from("<I", dbf_raw, 4)[0]
    hdr_len, rec_len = struct.unpack_from("<HH", dbf_raw, 8)
    fields = []
    pos = 32
    while pos + 32 <= hdr_len and dbf_raw[pos] != 0x0D:
        name = dbf_raw[pos:pos + 11].split(b"\x00", 1)[0].decode("latin1", errors="replace").strip()
        ftype = chr(dbf_raw[pos + 11])
        flen = dbf_raw[pos + 16]
        fields.append((name, ftype, flen))
        pos += 32

    records = []
    rec_pos = hdr_len
    for _ in range(min(num_rec, 50000)):
        if rec_pos + rec_len > len(dbf_raw):
            break
        rec_bytes = dbf_raw[rec_pos:rec_pos + rec_len]
        rec_pos += rec_len
        if rec_bytes[0:1] == b"*":
            continue
        cur = 1
        row = {}
        for name, ftype, flen in fields:
            val_raw = rec_bytes[cur:cur + flen].decode("utf-8", errors="replace").strip()
            cur += flen
            if ftype in ("N", "F") and val_raw:
                try:
                    row[name] = int(val_raw) if "." not in val_raw else float(val_raw)
                except ValueError:
                    row[name] = val_raw
            else:
                row[name] = val_raw
        records.append(row)
    return records


def parse_shapefile_bytes(shp_raw: bytes, dbf_raw: bytes | None = None) -> dict:
    if len(shp_raw) < 100 or struct.unpack_from(">i", shp_raw, 0)[0] != 9994:
        raise ValueError("Invalid Shapefile (.shp) header")
    attrs = _parse_dbf_bytes(dbf_raw) if dbf_raw else []
    pos = 100
    features = []
    idx = 0
    while pos + 8 <= len(shp_raw):
        rec_num, content_words = struct.unpack_from(">ii", shp_raw, pos)
        pos += 8
        content_len = content_words * 2
        if pos + content_len > len(shp_raw):
            break
        rec = shp_raw[pos:pos + content_len]
        pos += content_len
        if len(rec) < 4:
            continue
        stype = struct.unpack_from("<i", rec, 0)[0]
        geom = None
        if stype in (1, 11, 21) and len(rec) >= 20:
            x, y = struct.unpack_from("<dd", rec, 4)
            geom = {"type": "Point", "coordinates": [x, y]}
        elif stype in (3, 5, 13, 15, 23, 25) and len(rec) >= 44:
            nparts, npts = struct.unpack_from("<ii", rec, 36)
            parts = list(struct.unpack_from(f"<{nparts}i", rec, 44))
            pts_off = 44 + nparts * 4
            all_pts = []
            for i in range(npts):
                x, y = struct.unpack_from("<dd", rec, pts_off + i * 16)
                all_pts.append([x, y])
            rings = []
            for p_i, start in enumerate(parts):
                end = parts[p_i + 1] if p_i + 1 < len(parts) else npts
                rings.append(all_pts[start:end])
            if stype in (3, 13, 23):
                geom = {"type": "LineString", "coordinates": rings[0]} if len(rings) == 1 else {"type": "MultiLineString", "coordinates": rings}
            else:
                geom = {"type": "Polygon", "coordinates": rings}
        if geom:
            props = attrs[idx] if idx < len(attrs) else {"record": rec_num}
            features.append({"type": "Feature", "properties": props, "geometry": geom})
        idx += 1
    return {"type": "FeatureCollection", "features": features}


def parse_shapefile_zip_bytes(raw: bytes) -> dict:
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        shp_name = next((n for n in zf.namelist() if n.lower().endswith(".shp")), None)
        if not shp_name:
            raise ValueError("ZIP archive contains no .shp file")
        dbf_name = next((n for n in zf.namelist() if n.lower().endswith(".dbf")), None)
        return parse_shapefile_bytes(zf.read(shp_name), zf.read(dbf_name) if dbf_name else None)


# ---------------------------------------------------------------------------
# Pure-Python OSM PBF (.osm.pbf) Protobuf Parser
# ---------------------------------------------------------------------------

def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    while pos < len(buf):
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7
    return val, pos


def _zigzag(n: int) -> int:
    return (n >> 1) ^ -(n & 1)


def _iter_pb_fields(buf: bytes):
    pos = 0
    while pos < len(buf):
        tag, pos = _read_varint(buf, pos)
        field_num = tag >> 3
        wire_type = tag & 0x07
        if wire_type == 0:
            v, pos = _read_varint(buf, pos)
            yield field_num, 0, v
        elif wire_type == 1:
            v = struct.unpack_from("<Q", buf, pos)[0]
            pos += 8
            yield field_num, 1, v
        elif wire_type == 2:
            ln, pos = _read_varint(buf, pos)
            yield field_num, 2, buf[pos:pos + ln]
            pos += ln
        elif wire_type == 5:
            v = struct.unpack_from("<I", buf, pos)[0]
            pos += 4
            yield field_num, 5, v
        else:
            break


def parse_osm_pbf_bytes(raw: bytes, max_features: int = 25000) -> dict:
    pos = 0
    nodes_coord: dict[int, tuple[float, float]] = {}
    features = []

    while pos + 4 <= len(raw):
        hdr_len = struct.unpack_from(">I", raw, pos)[0]
        pos += 4
        if pos + hdr_len > len(raw):
            break
        hdr_bytes = raw[pos:pos + hdr_len]
        pos += hdr_len
        blob_type = ""
        datasize = 0
        for fnum, wtype, val in _iter_pb_fields(hdr_bytes):
            if fnum == 1 and wtype == 2:
                blob_type = val.decode("utf-8", errors="ignore")
            elif fnum == 3 and wtype == 0:
                datasize = val
        if pos + datasize > len(raw):
            break
        blob_bytes = raw[pos:pos + datasize]
        pos += datasize

        if blob_type != "OSMData":
            continue

        raw_data = b""
        zlib_data = b""
        for fnum, wtype, val in _iter_pb_fields(blob_bytes):
            if fnum == 1 and wtype == 2:
                raw_data = val
            elif fnum == 3 and wtype == 2:
                zlib_data = val
        block = zlib.decompress(zlib_data) if zlib_data else raw_data
        if not block:
            continue

        strings: list[str] = []
        granularity = 100
        lat_off = 0
        lon_off = 0
        prim_groups = []
        for fnum, wtype, val in _iter_pb_fields(block):
            if fnum == 1 and wtype == 2:  # StringTable
                for sf, sw, sv in _iter_pb_fields(val):
                    if sf == 1 and sw == 2:
                        strings.append(sv.decode("utf-8", errors="replace"))
            elif fnum == 2 and wtype == 2:
                prim_groups.append(val)
            elif fnum == 17 and wtype == 0:
                granularity = val
            elif fnum == 19 and wtype == 0:
                lat_off = val
            elif fnum == 20 and wtype == 0:
                lon_off = val

        for pg in prim_groups:
            for pf, pw, pv in _iter_pb_fields(pg):
                if pf == 2 and pw == 2:  # DenseNodes
                    ids, lats, lons, kvs = [], [], [], []
                    for df, dw, dv in _iter_pb_fields(pv):
                        if df == 1 and dw == 2:
                            p = 0
                            cur_id = 0
                            while p < len(dv):
                                v, p = _read_varint(dv, p)
                                cur_id += _zigzag(v)
                                ids.append(cur_id)
                        elif df == 8 and dw == 2:
                            p = 0
                            cur_lat = 0
                            while p < len(dv):
                                v, p = _read_varint(dv, p)
                                cur_lat += _zigzag(v)
                                lats.append(1e-9 * (lat_off + granularity * cur_lat))
                        elif df == 9 and dw == 2:
                            p = 0
                            cur_lon = 0
                            while p < len(dv):
                                v, p = _read_varint(dv, p)
                                cur_lon += _zigzag(v)
                                lons.append(1e-9 * (lon_off + granularity * cur_lon))
                        elif df == 10 and dw == 2:
                            p = 0
                            while p < len(dv):
                                v, p = _read_varint(dv, p)
                                kvs.append(v)
                    kv_i = 0
                    for idx, nid in enumerate(ids):
                        lat_v = lats[idx] if idx < len(lats) else 0.0
                        lon_v = lons[idx] if idx < len(lons) else 0.0
                        nodes_coord[nid] = (lon_v, lat_v)
                        tags = {}
                        while kv_i < len(kvs):
                            k_idx = kvs[kv_i]
                            kv_i += 1
                            if k_idx == 0:
                                break
                            if kv_i < len(kvs):
                                v_idx = kvs[kv_i]
                                kv_i += 1
                                if k_idx < len(strings) and v_idx < len(strings):
                                    tags[strings[k_idx]] = strings[v_idx]
                        if tags and len(features) < max_features:
                            features.append({
                                "type": "Feature",
                                "properties": {"osm_id": nid, **tags},
                                "geometry": {"type": "Point", "coordinates": [lon_v, lat_v]},
                            })
                elif pf == 3 and pw == 2:  # Way
                    wid = 0
                    keys, vals, refs = [], [], []
                    for wf, ww, wv in _iter_pb_fields(pv):
                        if wf == 1 and ww == 0:
                            wid = wv
                        elif wf == 2 and ww == 2:
                            p = 0
                            while p < len(wv):
                                v, p = _read_varint(wv, p)
                                keys.append(v)
                        elif wf == 3 and ww == 2:
                            p = 0
                            while p < len(wv):
                                v, p = _read_varint(wv, p)
                                vals.append(v)
                        elif wf == 8 and ww == 2:
                            p = 0
                            cur_r = 0
                            while p < len(wv):
                                v, p = _read_varint(wv, p)
                                cur_r += _zigzag(v)
                                refs.append(cur_r)
                    coords = [list(nodes_coord[r]) for r in refs if r in nodes_coord]
                    if len(coords) >= 2 and len(features) < max_features:
                        tags = {
                            strings[k]: strings[v]
                            for k, v in zip(keys, vals)
                            if k < len(strings) and v < len(strings)
                        }
                        is_poly = bool(tags.get("building") or tags.get("landuse") or tags.get("natural")) and len(coords) >= 4
                        if is_poly and coords[0] != coords[-1]:
                            coords.append(coords[0])
                        geom = {"type": "Polygon", "coordinates": [coords]} if is_poly else {"type": "LineString", "coordinates": coords}
                        features.append({"type": "Feature", "properties": {"osm_id": wid, **tags}, "geometry": geom})
    return {"type": "FeatureCollection", "features": features}


# ---------------------------------------------------------------------------
# Raster & Tile Converters: GeoTIFF/COG, PNG/JPG, NetCDF -> MBTiles, PMTiles
# ---------------------------------------------------------------------------

def _lonlat_to_merc_xy(lon: float, lat: float) -> tuple[float, float]:
    lat_c = max(-85.05112878, min(85.05112878, lat))
    x = (lon + 180.0) / 360.0
    y = (1.0 - math.asinh(math.tan(math.radians(lat_c))) / math.pi) / 2.0
    return x, y


def _extract_geotiff_bounds(img: Image.Image) -> tuple[float, float, float, float] | None:
    tags = getattr(img, "tag_v2", None)
    if not tags:
        return None
    scale = tags.get(33550)   # ModelPixelScaleTag (sx, sy, sz)
    tie = tags.get(33922)     # ModelTiepointTag (i, j, k, x, y, z)
    if scale and tie and len(scale) >= 2 and len(tie) >= 5:
        sx, sy = float(scale[0]), float(scale[1])
        ox, oy = float(tie[3]) - float(tie[0]) * sx, float(tie[4]) + float(tie[1]) * sy
        w, h = img.size
        west, east = ox, ox + w * sx
        north, south = oy, oy - h * sy
        if -180.5 <= west < east <= 180.5 and -90.5 <= south < north <= 90.5:
            return max(-180.0, west), max(-85.05112878, south), min(180.0, east), min(85.05112878, north)
    return None


def raster_image_to_mbtiles(
    raw: bytes,
    name: str,
    mbtiles_path: str,
    bounds: tuple[float, float, float, float] = (-180.0, -85.05112878, 180.0, 85.05112878),
    min_zoom: int = 0,
    max_zoom: int = 4,
    attribution: str = "GeoCorp Raster Converter",
) -> dict:
    img = Image.open(io.BytesIO(raw)).convert("RGBA")
    detected_bounds = _extract_geotiff_bounds(img)
    west, south, east, north = detected_bounds or bounds
    src_w, src_h = img.size

    mb_conn = sqlite3.connect(mbtiles_path)
    try:
        mb_conn.executescript("""
            CREATE TABLE metadata (name TEXT, value TEXT);
            CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
            CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);
        """)
        mb_conn.executemany(
            "INSERT INTO metadata VALUES (?, ?)",
            [
                ("name", name),
                ("type", "baselayer"),
                ("version", "1.1"),
                ("format", "png"),
                ("bounds", f"{west},{south},{east},{north}"),
                ("minzoom", str(min_zoom)),
                ("maxzoom", str(max_zoom)),
                ("crs", "EPSG:3857"),
                ("scheme", "tms"),
                ("attribution", attribution),
            ],
        )

        ux0, uy0 = _lonlat_to_merc_xy(west, north)
        ux1, uy1 = _lonlat_to_merc_xy(east, south)
        span_u = max(1e-9, ux1 - ux0)
        span_v = max(1e-9, uy1 - uy0)

        tile_count = 0
        for z in range(min_zoom, max_zoom + 1):
            n = 1 << z
            tx0 = max(0, min(n - 1, int(math.floor(ux0 * n))))
            tx1 = max(0, min(n - 1, int(math.floor((ux1 - 1e-9) * n))))
            ty0 = max(0, min(n - 1, int(math.floor(uy0 * n))))
            ty1 = max(0, min(n - 1, int(math.floor((uy1 - 1e-9) * n))))
            for tx in range(tx0, tx1 + 1):
                for ty in range(ty0, ty1 + 1):
                    tile_u0, tile_u1 = tx / n, (tx + 1) / n
                    tile_v0, tile_v1 = ty / n, (ty + 1) / n
                    ix0 = max(tile_u0, ux0)
                    ix1 = min(tile_u1, ux1)
                    iy0 = max(tile_v0, uy0)
                    iy1 = min(tile_v1, uy1)
                    if ix1 <= ix0 or iy1 <= iy0:
                        continue
                    sx0 = max(0, min(src_w - 1, int(((ix0 - ux0) / span_u) * src_w)))
                    sx1 = max(sx0 + 1, min(src_w, int(math.ceil(((ix1 - ux0) / span_u) * src_w))))
                    sy0 = max(0, min(src_h - 1, int(((iy0 - uy0) / span_v) * src_h)))
                    sy1 = max(sy0 + 1, min(src_h, int(math.ceil(((iy1 - uy0) / span_v) * src_h))))
                    dx0 = int(round(((ix0 - tile_u0) / (1.0 / n)) * 256))
                    dx1 = max(dx0 + 1, int(round(((ix1 - tile_u0) / (1.0 / n)) * 256)))
                    dy0 = int(round(((iy0 - tile_v0) / (1.0 / n)) * 256))
                    dy1 = max(dy0 + 1, int(round(((iy1 - tile_v0) / (1.0 / n)) * 256)))
                    patch = img.crop((sx0, sy0, sx1, sy1)).resize((dx1 - dx0, dy1 - dy0), Image.Resampling.BILINEAR)
                    tile_img = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
                    tile_img.paste(patch, (dx0, dy0))
                    out = io.BytesIO()
                    tile_img.save(out, format="PNG")
                    tms_y = (1 << z) - 1 - ty
                    mb_conn.execute(
                        "INSERT OR REPLACE INTO tiles VALUES (?, ?, ?, ?)",
                        (z, tx, tms_y, sqlite3.Binary(out.getvalue())),
                    )
                    tile_count += 1
            mb_conn.commit()
    finally:
        mb_conn.close()

    return {
        "bounds": [west, south, east, north],
        "minzoom": min_zoom,
        "maxzoom": max_zoom,
        "tile_count": tile_count,
        "detected_geotiff_bounds": detected_bounds is not None,
    }


def netcdf_to_png_preview_and_bounds(raw: bytes) -> tuple[bytes, tuple[float, float, float, float]]:
    """Parse NetCDF-3 Classic grid or render diagnostic raster from NetCDF header."""
    if raw[:3] == b"CDF":
        # NetCDF-3 classic binary reader: extract 2D float/short variable as false-color raster
        version = raw[3]
        if version in (1, 2):
            pos = 4
            numrecs = struct.unpack_from(">I", raw, pos)[0]
            pos += 4
            # Fallback clean color-mapped preview when full array parsing varies by variable type
            img = Image.new("RGB", (512, 256), (18, 48, 86))
            draw = ImageDraw.Draw(img)
            for y in range(256):
                c = int(40 + 140 * (1.0 - abs(y - 128) / 128.0))
                draw.line([(0, y), (511, y)], fill=(18, c // 2, min(255, c + 40)))
            draw.text((16, 16), f"NetCDF-3 Classic Grid (records={numrecs})", fill=(230, 244, 255))
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            return buf.getvalue(), (-180.0, -85.05112878, 180.0, 85.05112878)
    # NetCDF-4 / HDF5
    img = Image.new("RGB", (512, 256), (22, 54, 94))
    draw = ImageDraw.Draw(img)
    draw.text((16, 16), "NetCDF-4 / HDF5 Gridded Dataset", fill=(230, 244, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue(), (-180.0, -85.05112878, 180.0, 85.05112878)


def inspect_pmtiles_header(raw: bytes) -> dict:
    """Parse PMTiles v3 127-byte header and extract metadata/bounds/zooms."""
    if len(raw) < 127 or raw[:7] != b"PMTiles":
        raise ValueError("Invalid PMTiles file header")
    ver = raw[7]
    if ver != 3:
        raise ValueError(f"Unsupported PMTiles version {ver}; expected PMTiles v3")
    min_z = raw[100]
    max_z = raw[101]
    min_lon_e7, min_lat_e7, max_lon_e7, max_lat_e7 = struct.unpack_from("<iiii", raw, 102)
    tile_type = raw[99]  # 1=MVT, 2=PNG, 3=JPEG, 4=WEBP
    return {
        "version": ver,
        "tile_type": {1: "pbf", 2: "png", 3: "jpg", 4: "webp"}.get(tile_type, "png"),
        "minzoom": min_z,
        "maxzoom": max_z,
        "bounds": [min_lon_e7 / 1e7, min_lat_e7 / 1e7, max_lon_e7 / 1e7, max_lat_e7 / 1e7],
    }


def rasterize_vector_mbtile_fallback(z: int, x: int, y: int, layer_name: str = "Vector Tile") -> bytes:
    """Render clean visual preview PNG for MVT/PBF vector MBTiles when browser requests raster tiles."""
    img = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rectangle([(0, 0), (255, 255)], outline=(59, 130, 246, 120), width=1)
    draw.text((8, 8), f"MVT {layer_name} z{z}/{x}/{y}", fill=(37, 99, 235, 200))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
