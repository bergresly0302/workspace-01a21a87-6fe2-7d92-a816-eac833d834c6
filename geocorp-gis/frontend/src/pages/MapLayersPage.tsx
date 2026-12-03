import React, { useState, useEffect } from 'react';
import {
  Layers, Upload, Download, Trash2, Eye, EyeOff, MapPin, Globe,
  Mountain, Satellite, Info, CheckCircle2, AlertTriangle, Compass, FolderOpen, Clock,
  Pause, Play, XCircle, Sparkles, Search, RefreshCw, Database
} from 'lucide-react';
import { Button, Card, Badge } from '../components/ui/Primitives';
import type { Lang, TranslationKey } from '../lib/i18n';
import type { MapDataset, DownloadProgressInfo } from '../types';

interface Props {
  t: (k: TranslationKey) => string;
  lang: Lang;
  datasets: MapDataset[];
  saveDir: string;
  downloadProgress: DownloadProgressInfo | null;
  onUpdateSaveDir: (dir: string) => Promise<void>;
  onDismissProgress: () => void;
  onPauseDownloadJob: (jobId: string) => Promise<void>;
  onResumeDownloadJob: (jobId: string) => Promise<void>;
  onCancelDownloadJob: (jobId: string) => Promise<void>;
  currentMapBounds: { west: number; south: number; east: number; north: number } | null;
  customBoundaryGeoJson: Record<string, unknown> | null;
  onImportLayer: (file: File, name: string, layerContent: string) => Promise<MapDataset>;
  onDownloadExtent: (payload: {
    name: string;
    provider: string;
    layer_content: string;
    custom_tile_url: string;
    west: number;
    south: number;
    east: number;
    north: number;
    min_zoom: number;
    max_zoom: number;
    zoom_levels?: number[];
    tile_format: string;
    custom_boundary?: Record<string, unknown> | null;
    imagery_date?: string;
    native_only?: boolean;
    update_dataset_id?: string | null;
    exact_filename?: boolean;
  }) => Promise<MapDataset>;
  onGenerateHybridSuite: (payload: {
    name: string;
    west: number;
    south: number;
    east: number;
    north: number;
    min_zoom: number;
    max_zoom: number;
    satellite_provider: string;
    bathymetry_provider: string;
    terrain_provider: string;
    imagery_date: string;
    custom_tile_url: string;
    custom_boundary?: Record<string, unknown> | null;
    layers: string[];
    native_only: boolean;
    export_topojson: boolean;
  }) => Promise<void>;
  onEstimateExtent: (payload: {
    west: number;
    south: number;
    east: number;
    north: number;
    min_zoom: number;
    max_zoom: number;
    zoom_levels?: number[];
  }) => Promise<{
    tile_count: number;
    estimated_bytes: number;
    within_limit: boolean;
    max_single_file_zoom?: number;
    free_disk_bytes?: number;
    per_zoom?: { zoom: number; tile_count: number }[];
    enabled_zooms?: number[];
  }>;
  onProbeMaxZoom: (payload: {
    west: number;
    south: number;
    east: number;
    north: number;
    provider: string;
    custom_tile_url: string;
  }) => Promise<{ max_native_zoom: number; ground_resolution_m_per_px?: number; center: number[] }>;
  onProbeAllLayers: (payload: {
    west: number;
    south: number;
    east: number;
    north: number;
  }) => Promise<{
    satellite: { max_native_zoom: number; ground_resolution_m_per_px?: number };
    street_map: { max_native_zoom: number; ground_resolution_m_per_px?: number };
    terrain: { max_native_zoom: number; ground_resolution_m_per_px?: number };
  }>;
  onLookupPlace: (query: string) => Promise<{
    name: string;
    display_name: string;
    west: number;
    south: number;
    east: number;
    north: number;
    boundary_geojson?: Record<string, unknown> | null;
  }>;
  onLookupPlaces: (queries: string[]) => Promise<{
    west: number;
    south: number;
    east: number;
    north: number;
    matched: { query: string; display_name?: string; error?: string }[];
    geojson?: Record<string, unknown> | null;
  }>;
  onSearchCopernicus: (payload: {
    west: number;
    south: number;
    east: number;
    north: number;
    start_date: string;
    end_date: string;
    max_cloud_cover: number;
  }) => Promise<{ scenes: { id: string; datetime: string; cloud_cover: number | null; platform: string; preview_url?: string }[]; count: number }>;
  onSearchOpenAerialMap: (payload: { west: number; south: number; east: number; north: number }) => Promise<{
    scenes: { id: string; title: string; gsd_m: number | null; license: string; tms_url: string }[];
    count: number;
  }>;
  onSearchGeofabrik: (query: string) => Promise<{
    extracts: { id: string; name: string; pbf_url: string; shp_zip_url?: string }[];
  }>;
  onCountryPlan: (payload: {
    west: number;
    south: number;
    east: number;
    north: number;
    min_zoom: number;
    max_zoom: number;
    max_tiles_per_part?: number;
  }) => Promise<{
    total_tiles: number;
    estimated_bytes: number;
    fits_single_file: boolean;
    max_single_file_zoom: number;
    total_parts: number;
    grid_cols: number;
    grid_rows: number;
    parts: { part_index: number; west: number; south: number; east: number; north: number; tile_count: number }[];
  }>;
  onExportStitchedImage: (payload: {
    name: string;
    provider: string;
    custom_tile_url: string;
    west: number;
    south: number;
    east: number;
    north: number;
    zoom: number;
    image_format: string;
  }) => Promise<{ filename: string; save_path: string; width: number; height: number; zoom: number; format: string; size_bytes: number }>;
  onDownloadFullBundle: (payload: {
    name: string;
    provider: string;
    layer_content: string;
    custom_tile_url: string;
    west: number;
    south: number;
    east: number;
    north: number;
    min_zoom: number;
    max_zoom: number;
    tile_format: string;
    custom_boundary?: Record<string, unknown> | null;
  }) => Promise<{ filename: string; save_path: string } | null>;
  onDownloadCompleteMap: (payload: {
    name: string;
    west: number;
    south: number;
    east: number;
    north: number;
    min_zoom: number;
    max_zoom: number;
    tile_format: 'png' | 'jpg';
    custom_boundary?: Record<string, unknown> | null;
  }) => Promise<{ filename: string; save_path: string; size_bytes: number } | null>;
  onToggleDataset: (id: string, isActive: boolean) => Promise<void>;
  onDeleteDataset: (id: string) => Promise<void>;
  onDownloadDatasetFile: (ds: MapDataset) => Promise<void>;
  onExportTopoJson: (ds: MapDataset) => Promise<void>;
  onCacheOffline: (ds: MapDataset) => Promise<void>;
  onClearOfflineCache: (ds: MapDataset) => Promise<void>;
  onCompleteMbtiles: (ds: MapDataset) => Promise<{
    expected: number;
    present_before: number;
    missing_before: number;
    filled: number;
    still_missing: number;
    tile_count: number;
  }>;
  onZoomToLayer: (ds: MapDataset) => void;
  onPickExtentOnMap: () => void;
  onExtentOutlineChange?: (
    bounds: { west: number; south: number; east: number; north: number } | null,
    geojson: Record<string, unknown> | null,
  ) => void;
}

// Global tile pyramid reference (full world): [zoom, tiles across, total tiles]
const SAT_PYRAMID_ROWS: [number, number, number][] = [
  [0, 1, 1],
  [1, 2, 4],
  [2, 4, 16],
  [3, 8, 64],
  [4, 16, 256],
  [5, 32, 1024],
  [10, 1024, 1048576],
  [15, 32768, 1073741824],
  [18, 262144, 68719476736],
  [20, 1048576, 1099511627776],
];

// Dedicated pack panel: the three Google Maps layer types the user picks between.
// Each selection downloads into its own exact file (resume-safe, no _2 suffix).
const SAT_PACK_LAYERS: Record<
  'google_satellite' | 'google_roadmap' | 'google_hybrid',
  { file: string; base: string; content: 'satellite' | 'roadmap' | 'hybrid'; format: 'jpg' | 'png'; en: string; ar: string }
> = {
  google_satellite: { file: '02_Satellite_Imagery.mbtiles', base: '02_Satellite_Imagery', content: 'satellite', format: 'jpg', en: 'Satellite Imagery', ar: 'صور الأقمار الصناعية' },
  google_roadmap: { file: '02_Roads_Streets.mbtiles', base: '02_Roads_Streets', content: 'roadmap', format: 'png', en: 'Roads and Streets', ar: 'الطرق والشوارع' },
  google_hybrid: { file: '02_Hybrid_Imagery.mbtiles', base: '02_Hybrid_Imagery', content: 'hybrid', format: 'png', en: 'Hybrid (Satellite + Labels)', ar: 'هجين (قمر صناعي + مسميات)' },
};
type SatPackLayerId = keyof typeof SAT_PACK_LAYERS;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes < 1024 * 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return 'Calculating...';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

const PROVIDERS = [
  { id: 'esri_satellite', label: 'Esri World Imagery (Global Satellite)', labelAr: 'صور العالم الفضائية (Esri قمر صناعي)', content: 'satellite', note: 'ArcGIS World Imagery (Maxar/Earthstar Geographics, up to z19)', noteAr: 'صور فضائية عالمية من ArcGIS (حتى مستوى تكبير z19)' },
  { id: 'gebco_wms', label: 'GEBCO Ocean Bathymetry (Seafloor Relief)', labelAr: 'أعماق المحيطات والبحار (GEBCO)', content: 'bathymetry', note: 'GEBCO Compilation Group — Public Domain ocean depth & seafloor relief', noteAr: 'مجموعة GEBCO — أعماق المحيطات والتضاريس البحرية (نطاق عام)' },
  { id: 'esri_ocean', label: 'Esri World Ocean Base (Bathymetry)', labelAr: 'قاعدة المحيطات العالمية (Esri)', content: 'bathymetry', note: 'Esri / GEBCO ocean bathymetry & underwater relief', noteAr: 'أعماق البحار والتضاريس تحت المائية من Esri / GEBCO' },
  { id: 'terrarium_hillshade', label: 'Terrain Shaded Relief (Terrarium DEM Hillshade)', labelAr: 'التضاريس المظللة (Terrarium DEM)', content: 'terrain', note: 'Shaded elevation relief computed from AWS Terrarium 30m DEM', noteAr: 'تضاريس الارتفاعات المظللة المحسوبة من نموذج AWS Terrarium بدقة 30م' },
  { id: 'usgs_3dep', label: 'USGS 3DEP Elevation / Shaded Relief', labelAr: 'ارتفاعات المسح الجيولوجي الأمريكي (USGS 3DEP)', content: 'terrain', note: 'USGS Public Domain (primarily North America / US territories)', noteAr: 'بيانات المسح الجيولوجي الأمريكي (نطاق عام)' },
  { id: 'nasa_gibs_viirs', label: 'NASA GIBS / VIIRS TrueColor (Supports Historical Date)', labelAr: 'ناسا GIBS / VIIRS صور تاريخية', content: 'satellite', note: 'NASA EOSDIS GIBS (Public Domain) — supports YYYY-MM-DD imagery dates (z0–z9)', noteAr: 'ناسا EOSDIS GIBS — يدعم تحديد تاريخ الصور (z0–z9)' },
  { id: 'nasa_gibs_bluemarble', label: 'NASA Blue Marble Next Generation', labelAr: 'ناسا الكرة الزرقاء (Blue Marble)', content: 'satellite', note: 'NASA Earth Observatory Public Domain global satellite mosaic (z0–z8)', noteAr: 'خريطة الأقمار الصناعية العالمية من ناسا (z0–z8)' },
  { id: 'google_satellite', label: 'Google Maps — Satellite Imagery', labelAr: 'خرائط جوجل — صور الأقمار الصناعية', content: 'satellite', note: 'Subject to Google Maps Platform licensing & Terms of Service', noteAr: 'يخضع لترخيص وشروط خدمة منصة خرائط جوجل' },
  { id: 'google_terrain', label: 'Google Maps — Terrain & Elevation', labelAr: 'خرائط جوجل — التضاريس والارتفاعات', content: 'terrain', note: 'Subject to Google Maps Platform licensing & Terms of Service', noteAr: 'يخضع لترخيص وشروط خدمة منصة خرائط جوجل' },
  { id: 'google_roadmap', label: 'Google Maps — Roads and Streets', labelAr: 'خرائط جوجل — الطرق والشوارع', content: 'roadmap', note: 'Subject to Google Maps Platform licensing & Terms of Service', noteAr: 'يخضع لترخيص وشروط خدمة منصة خرائط جوجل' },
  { id: 'google_hybrid', label: 'Google Maps — Hybrid (Satellite + Labels)', labelAr: 'خرائط جوجل — هجين (قمر صناعي + مسميات)', content: 'hybrid', note: 'Subject to Google Maps Platform licensing & Terms of Service', noteAr: 'يخضع لترخيص وشروط خدمة منصة خرائط جوجل' },
  { id: 'opentopomap', label: 'OpenTopoMap (Terrain & Contours)', labelAr: 'التضاريس وخطوط الكنتور (OpenTopoMap)', content: 'terrain', note: 'Open geographic source (CC-BY-SA)', noteAr: 'مصدر جغرافي مفتوح (CC-BY-SA)' },
  { id: 'aws_terrarium', label: 'Elevation DEM (Terrarium 30m Raw)', labelAr: 'نموذج الارتفاعات الرقمي الخام (Terrarium 30م)', content: 'terrain', note: 'Numerical RGB-encoded global elevation model (meters)', noteAr: 'نموذج ارتفاعات عالمي رقمي مرمز بالألوان (بالمتر)' },
  { id: 'osm', label: 'OpenStreetMap (Standard)', labelAr: 'خريطة الشوارع المفتوحة (OSM)', content: 'roadmap', note: 'Open geographic source (ODbL)', noteAr: 'مصدر جغرافي مفتوح (ODbL)' },
  { id: 'geocorp_offline', label: 'GeoCorp Procedural Raster (100% Offline)', labelAr: 'شبكة جيو كورب النقطية (100% دون اتصال)', content: 'terrain', note: 'Always-available offline EPSG:3857 TMS MBTiles', noteAr: 'متاح دائماً دون اتصال بصيغة EPSG:3857 TMS MBTiles' },
  { id: 'custom_xyz', label: 'Custom XYZ / OpenAerialMap Tile URL Template', labelAr: 'قالب رابط بلاطات XYZ / OpenAerialMap مخصص', content: 'custom', note: 'Provide licensed {z}/{x}/{y} tile endpoint (e.g. from OpenAerialMap search)', noteAr: 'أدخل رابط بلاطات {z}/{x}/{y} مرخصاً' },
];

export const MapLayersPage: React.FC<Props> = ({
  t,
  lang,
  datasets,
  saveDir,
  downloadProgress,
  onUpdateSaveDir,
  onDismissProgress,
  onPauseDownloadJob,
  onResumeDownloadJob,
  onCancelDownloadJob,
  currentMapBounds,
  customBoundaryGeoJson,
  onImportLayer,
  onDownloadExtent,
  onGenerateHybridSuite,
  onEstimateExtent,
  onProbeMaxZoom,
  onProbeAllLayers,
  onLookupPlace,
  onLookupPlaces,
  onSearchCopernicus,
  onSearchOpenAerialMap,
  onSearchGeofabrik,
  onCountryPlan,
  onExportStitchedImage,
  onDownloadFullBundle,
  onDownloadCompleteMap,
  onToggleDataset,
  onDeleteDataset,
  onDownloadDatasetFile,
  onExportTopoJson,
  onCacheOffline,
  onClearOfflineCache,
  onCompleteMbtiles,
  onZoomToLayer,
  onPickExtentOnMap,
  onExtentOutlineChange,
}) => {
  const [subTab, setSubTab] = useState<'layers' | 'import' | 'download'>('layers');
  const [saveDirInput, setSaveDirInput] = useState(saveDir);
  const [savingPath, setSavingPath] = useState(false);

  useEffect(() => {
    setSaveDirInput(saveDir);
  }, [saveDir]);

  // Import state
  const [importName, setImportName] = useState('');
  const [importContent, setImportContent] = useState('custom');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<MapDataset | null>(null);
  const [importError, setImportError] = useState('');
  // MBTiles "Complete Missing Tiles" state
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [completeError, setCompleteError] = useState('');
  const mbtilesInputRef = React.useRef<HTMLInputElement>(null);

  // Download Extent state
  const [dlName, setDlName] = useState('Europe_Mediterranean_Hybrid');
  const [provider, setProvider] = useState('esri_satellite');
  const [satPackLayer, setSatPackLayer] = useState<SatPackLayerId>('google_satellite');
  const [customTileUrl, setCustomTileUrl] = useState('');
  const [imageryDate, setImageryDate] = useState('');
  const [nativeOnly, setNativeOnly] = useState(true);
  const [updateDatasetId, setUpdateDatasetId] = useState('');
  const [hybridLayers, setHybridLayers] = useState<string[]>(['bathymetry', 'satellite', 'terrain', 'boundaries', 'admin', 'roads', 'labels']);
  const [exportTopoJsonSuite, setExportTopoJsonSuite] = useState(true);
  const [generatingSuite, setGeneratingSuite] = useState(false);

  // Live Provider Search State (Copernicus / OpenAerialMap / Geofabrik)
  const [copCloudMax, setCopCloudMax] = useState(20);
  const [copStartDate, setCopStartDate] = useState('2026-06-01');
  const [copEndDate, setCopEndDate] = useState('2026-11-22');
  const [copScenes, setCopScenes] = useState<{ id: string; datetime: string; cloud_cover: number | null; platform: string; preview_url?: string }[]>([]);
  const [oamScenes, setOamScenes] = useState<{ id: string; title: string; gsd_m: number | null; license: string; tms_url: string }[]>([]);
  const [geoExtracts, setGeoExtracts] = useState<{ id: string; name: string; pbf_url: string; shp_zip_url?: string }[]>([]);
  const [searchingProvider, setSearchingProvider] = useState(false);
  const [westStr, setWestStr] = useState(String(currentMapBounds?.west ?? -12.0));
  const [southStr, setSouthStr] = useState(String(currentMapBounds?.south ?? 28.0));
  const [eastStr, setEastStr] = useState(String(currentMapBounds?.east ?? 38.0));
  const [northStr, setNorthStr] = useState(String(currentMapBounds?.north ?? 60.0));
  const [minZoomStr, setMinZoomStr] = useState('2');
  const [maxZoomStr, setMaxZoomStr] = useState('5');

  const west = Number(westStr);
  const south = Number(southStr);
  const east = Number(eastStr);
  const north = Number(northStr);
  const minZoom = minZoomStr.trim() === '' ? NaN : Math.trunc(Number(minZoomStr));
  const maxZoom = maxZoomStr.trim() === '' ? NaN : Math.trunc(Number(maxZoomStr));
  const zoomInvalid =
    Number.isNaN(minZoom) || Number.isNaN(maxZoom) || minZoom < 0 || maxZoom > 22 || minZoom > maxZoom;
  // Per-zoom tile selection: enabled[z] === false excludes that level from estimate + download.
  const [zoomToggles, setZoomToggles] = useState<Record<number, boolean>>({});
  useEffect(() => {
    if (zoomInvalid) {
      setZoomToggles({});
      return;
    }
    setZoomToggles((prev) => {
      const next: Record<number, boolean> = {};
      let changed = Object.keys(prev).length !== maxZoom - minZoom + 1;
      for (let z = minZoom; z <= maxZoom; z++) {
        next[z] = prev[z] ?? true;
        if (!(z in prev)) changed = true;
      }
      return changed ? next : prev;
    });
  }, [minZoom, maxZoom, zoomInvalid]);
  const enabledZooms = zoomInvalid
    ? []
    : Array.from({ length: maxZoom - minZoom + 1 }, (_, i) => minZoom + i).filter((z) => zoomToggles[z] !== false);
  const allZoomsEnabled = !zoomInvalid && enabledZooms.length === maxZoom - minZoom + 1;
  const zoomsKey = enabledZooms.join(',');
  // Shown after an out-of-range zoom entry is auto-clamped on blur (e.g. 30 → 22).
  const [clampNote, setClampNote] = useState('');
  const clampZoomInput = (raw: string, setRaw: (v: string) => void) => {
    if (raw.trim() === '') return;
    const v = Number(raw);
    if (!Number.isFinite(v)) return;
    const c = Math.min(22, Math.max(0, Math.trunc(v)));
    if (String(c) !== raw) {
      setRaw(String(c));
      setClampNote(
        lang === 'ar'
          ? `تم تقييد التكبير إلى z${c} — هرم البلاطات ينتهي عند z22 (القيم الأكبر غير موجودة).`
          : `Zoom clamped to z${c} — the tile pyramid ends at z22 (larger values don't exist).`,
      );
    }
  };
  const [tileFormat, setTileFormat] = useState<'png' | 'jpg'>('png');
  const [boundaryText, setBoundaryText] = useState(
    customBoundaryGeoJson ? JSON.stringify(customBoundaryGeoJson, null, 2) : ''
  );
  const [estimate, setEstimate] = useState<{
    tile_count: number;
    estimated_bytes: number;
    within_limit: boolean;
    max_single_file_zoom?: number;
    free_disk_bytes?: number;
    per_zoom?: { zoom: number; tile_count: number }[];
    enabled_zooms?: number[];
  } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [exportingImage, setExportingImage] = useState(false);
  const [bundlingAll, setBundlingAll] = useState(false);
  const [downloadingComplete, setDownloadingComplete] = useState(false);
  const [completeMapResult, setCompleteMapResult] = useState<{ filename: string; save_path: string; size_bytes: number } | null>(null);
  const [bundleReady, setBundleReady] = useState<{ filename: string; save_path: string } | null>(null);
  const [stitchedInfo, setStitchedInfo] = useState<{ filename: string; save_path: string; width: number; height: number; zoom: number; size_bytes: number } | null>(null);
  const [dlError, setDlError] = useState('');
  const [dlSuccess, setDlSuccess] = useState<MapDataset | null>(null);
  const [gmapsInput, setGmapsInput] = useState('');
  const [countryQuery, setCountryQuery] = useState('');
  const [lookingUpPlace, setLookingUpPlace] = useState(false);
  const [activeCountryLabel, setActiveCountryLabel] = useState('');
  const [countryPlan, setCountryPlan] = useState<{
    total_tiles: number;
    estimated_bytes: number;
    fits_single_file: boolean;
    max_single_file_zoom: number;
    total_parts: number;
    grid_cols: number;
    grid_rows: number;
    parts: { part_index: number; west: number; south: number; east: number; north: number; tile_count: number }[];
  } | null>(null);
  const [probingZoom, setProbingZoom] = useState(false);
  const [layerZoomSummary, setLayerZoomSummary] = useState<{
    satellite: { max_native_zoom: number; ground_resolution_m_per_px?: number };
    street_map: { max_native_zoom: number; ground_resolution_m_per_px?: number };
    terrain: { max_native_zoom: number; ground_resolution_m_per_px?: number };
  } | null>(null);

  const handleLookupCountryOrPlace = async () => {
    const q = countryQuery.trim();
    if (!q) return;
    setLookingUpPlace(true);
    setDlError('');
    setCountryPlan(null);
    try {
      if (q.includes(',')) {
        const parts = q.split(',').map((s) => s.trim()).filter(Boolean);
        const res = await onLookupPlaces(parts);
        setWestStr(String(res.west));
        setSouthStr(String(res.south));
        setEastStr(String(res.east));
        setNorthStr(String(res.north));
        setDlName(`${parts.join('_').replace(/\s+/g, '_')}_Hybrid`);
        setActiveCountryLabel(res.matched.map((m) => m.display_name || m.query).join(' + '));
        setBoundaryText(res.geojson ? JSON.stringify(res.geojson) : '');
        setMinZoomStr('2');
        setMaxZoomStr('6');
      } else {
        const res = await onLookupPlace(q);
        setWestStr(String(res.west));
        setSouthStr(String(res.south));
        setEastStr(String(res.east));
        setNorthStr(String(res.north));
        setDlName(`${q.replace(/\s+/g, '_')}_${selectedProviderMeta.content}_z0_z22`);
        setActiveCountryLabel(res.display_name);
        if (res.boundary_geojson) {
          setBoundaryText(JSON.stringify(res.boundary_geojson));
        } else {
          setBoundaryText('');
        }
        setMinZoomStr('0');
        setMaxZoomStr('22');
        const plan = await onCountryPlan({
          west: res.west,
          south: res.south,
          east: res.east,
          north: res.north,
          min_zoom: 0,
          max_zoom: 22,
          max_tiles_per_part: 50000,
        });
        setCountryPlan(plan);
      }
    } catch (err) {
      setDlError(err instanceof Error ? err.message : 'Country / place lookup failed');
    } finally {
      setLookingUpPlace(false);
    }
  };

  const applyGoogleMapsOrCoords = async (raw: string) => {
    const mAt = raw.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    const mPair = raw.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    const m = mAt || mPair;
    if (!m) {
      setDlError('Paste a Google Maps link containing @lat,lon or coordinates like 25.3958038, -111.8434088');
      return;
    }
    setDlError('');
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    const w = Number((lon - 0.004).toFixed(7));
    const s = Number((lat - 0.003).toFixed(7));
    const e = Number((lon + 0.004).toFixed(7));
    const n = Number((lat + 0.003).toFixed(7));
    setWestStr(String(w));
    setSouthStr(String(s));
    setEastStr(String(e));
    setNorthStr(String(n));
    setMinZoomStr('0');
    setProbingZoom(true);
    try {
      const probe = await onProbeMaxZoom({ west: w, south: s, east: e, north: n, provider, custom_tile_url: customTileUrl });
      setMaxZoomStr(String(probe.max_native_zoom));
    } catch {
      setMaxZoomStr('22');
    } finally {
      setProbingZoom(false);
    }
  };

  useEffect(() => {
    if (currentMapBounds) {
      setWestStr(String(Number(currentMapBounds.west.toFixed(7))));
      setSouthStr(String(Number(currentMapBounds.south.toFixed(7))));
      setEastStr(String(Number(currentMapBounds.east.toFixed(7))));
      setNorthStr(String(Number(currentMapBounds.north.toFixed(7))));
    }
  }, [currentMapBounds]);

  useEffect(() => {
    if (customBoundaryGeoJson) {
      setBoundaryText(JSON.stringify(customBoundaryGeoJson, null, 2));
    }
  }, [customBoundaryGeoJson]);

  // Keep the persistent map outline in sync with the active extent + boundary selection.
  useEffect(() => {
    if (!onExtentOutlineChange) return;
    if (zoomInvalid || [west, south, east, north].some((v) => Number.isNaN(v))) return; // transient input — keep last outline
    let geo: Record<string, unknown> | null = null;
    if (boundaryText.trim()) {
      try {
        geo = JSON.parse(boundaryText);
      } catch {
        geo = null;
      }
    }
    onExtentOutlineChange({ west, south, east, north }, geo);
  }, [west, south, east, north, boundaryText, zoomInvalid, onExtentOutlineChange]);

  useEffect(() => {
    if ([west, south, east, north].some((v) => Number.isNaN(v)) || zoomInvalid) {
      setEstimate(null);
      return;
    }
    let cancelled = false;
    const enabledList = zoomsKey === '' ? [] : zoomsKey.split(',').map(Number);
    onEstimateExtent({
      west,
      south,
      east,
      north,
      min_zoom: minZoom,
      max_zoom: maxZoom,
      ...(allZoomsEnabled ? {} : { zoom_levels: enabledList }),
    })
      .then((res) => {
        if (cancelled) return;
        setEstimate(res);
        if (!res.within_limit) {
          onCountryPlan({ west, south, east, north, min_zoom: minZoom, max_zoom: maxZoom, max_tiles_per_part: 50000 })
            .then((plan) => { if (!cancelled) setCountryPlan(plan); })
            .catch(() => {});
        } else {
          setCountryPlan(null);
        }
      })
      .catch(() => { if (!cancelled) setEstimate(null); });
    return () => { cancelled = true; };
  }, [west, south, east, north, minZoom, maxZoom, zoomInvalid, zoomsKey, allZoomsEnabled, onEstimateExtent, onCountryPlan]);

  const selectedProviderMeta = PROVIDERS.find((p) => p.id === provider) || PROVIDERS[0];

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, overrideContent?: string) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportError('');
    setImportResult(null);
    try {
      const content = overrideContent || importContent;
      const ds = await onImportLayer(file, importName || file.name.replace(/\.[^.]+$/, ''), content);
      setImportResult(ds);
      setImportName('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  // Special .mbtiles-only upload button: auto-classify content from the filename
  // when the user has not picked a classification explicitly.
  const detectMbtilesContent = (filename: string): string | undefined => {
    const low = filename.toLowerCase();
    if (/(^|[_\-\s])(sat|sats|satellite|imagery|aerial|hybrid|photo)/.test(low) || low.includes('imagery')) return 'satellite';
    if (/(^|[_\-\s])(terrain|relief|topo|elev)/.test(low)) return 'terrain';
    return undefined;
  };

  const handleMbtilesUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const detected = importContent === 'custom' ? detectMbtilesContent(file.name) : undefined;
    await handleFileUpload(e, detected);
  };

  const handleCompleteTiles = async (ds: MapDataset) => {
    setCompleteError('');
    setCompletingId(ds.id);
    try {
      await onCompleteMbtiles(ds);
    } catch (err) {
      setCompleteError(err instanceof Error ? err.message : 'Completing missing tiles failed');
    } finally {
      setCompletingId(null);
    }
  };

  const handleDownloadExtent = async () => {
    setDlError('');
    setDlSuccess(null);
    if (estimate && !estimate.within_limit) {
      const ok = window.confirm(
        lang === 'ar'
          ? `الحجم المقدّر ${formatBytes(estimate.estimated_bytes)} يتجاوز المساحة الحرة ${formatBytes(estimate.free_disk_bytes ?? 0)}. قد يرفض الخادم التنزيل إن لم يتسع. هل تريد المتابعة؟`
          : `Estimated size ${formatBytes(estimate.estimated_bytes)} exceeds free disk ${formatBytes(estimate.free_disk_bytes ?? 0)}. The server may reject the download if it does not fit. Continue anyway?`,
      );
      if (!ok) return;
    }
    let parsedBoundary: Record<string, unknown> | null = null;
    if (boundaryText.trim()) {
      try {
        parsedBoundary = JSON.parse(boundaryText);
      } catch {
        setDlError('Custom geographic boundary must be valid GeoJSON.');
        return;
      }
    }
    setDownloading(true);
    try {
      const created = await onDownloadExtent({
        name: dlName.trim() || 'Offline Map Pack',
        provider,
        layer_content: selectedProviderMeta.content,
        custom_tile_url: customTileUrl,
        west,
        south,
        east,
        north,
        min_zoom: minZoom,
        max_zoom: maxZoom,
        ...(allZoomsEnabled ? {} : { zoom_levels: enabledZooms }),
        tile_format: tileFormat,
        custom_boundary: parsedBoundary,
        imagery_date: imageryDate.trim(),
        native_only: nativeOnly,
        update_dataset_id: updateDatasetId || null,
      });
      setDlSuccess(created);
    } catch (err) {
      setDlError(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setDownloading(false);
    }
  };

  // Dedicated button: download every tile of the specified area from the selected
  // Google layer (Satellite / Roads and Streets / Hybrid) into its exact file
  // (re-runs resume & fill gaps for that same file).
  const satPackCfg = SAT_PACK_LAYERS[satPackLayer];
  const handleDedicatedSatelliteDownload = async () => {
    setDlError('');
    setDlSuccess(null);
    if (estimate && !estimate.within_limit) {
      const ok = window.confirm(
        lang === 'ar'
          ? `الحجم المقدّر ${formatBytes(estimate.estimated_bytes)} يتجاوز المساحة الحرة ${formatBytes(estimate.free_disk_bytes ?? 0)}. قد يرفض الخادم التنزيل إن لم يتسع. هل تريد المتابعة؟`
          : `Estimated size ${formatBytes(estimate.estimated_bytes)} exceeds free disk ${formatBytes(estimate.free_disk_bytes ?? 0)}. The server may reject the download if it does not fit. Continue anyway?`,
      );
      if (!ok) return;
    }
    let parsedBoundary: Record<string, unknown> | null = null;
    if (boundaryText.trim()) {
      try {
        parsedBoundary = JSON.parse(boundaryText);
      } catch {
        setDlError(lang === 'ar' ? 'يجب أن تكون الحدود المخصصة بصيغة GeoJSON صالحة.' : 'Custom geographic boundary must be valid GeoJSON.');
        return;
      }
    }
    setDownloading(true);
    try {
      const created = await onDownloadExtent({
        name: satPackCfg.base,
        provider: satPackLayer,
        layer_content: satPackCfg.content,
        custom_tile_url: '',
        west,
        south,
        east,
        north,
        min_zoom: minZoom,
        max_zoom: maxZoom,
        ...(allZoomsEnabled ? {} : { zoom_levels: enabledZooms }),
        tile_format: satPackCfg.format,
        custom_boundary: parsedBoundary,
        imagery_date: imageryDate.trim(),
        native_only: nativeOnly,
        update_dataset_id: null,
        exact_filename: true,
      });
      setDlSuccess(created);
    } catch (err) {
      setDlError(err instanceof Error ? err.message : `${satPackCfg.en} download failed`);
    } finally {
      setDownloading(false);
    }
  };

  const inputCls =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            {t('mapLayersTitle')}
          </h1>
          <p className="text-sm text-slate-500">
            {t('mapLayersSubtitle')}
          </p>
        </div>
        <div className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
          {[
            { id: 'layers', label: `${t('tabActiveLayers')} (${datasets.length})` },
            { id: 'import', label: t('tabImportLayers') },
            { id: 'download', label: t('tabDownloadExtent') },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setSubTab(item.id as typeof subTab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                subTab === item.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* One-Click Complete Map Download Banner (All Layers + Tiles + GeoJSON + TopoJSON + MBTiles in 1 File) */}
      <div className="p-4 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-700 text-white shadow-md flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="text-sm font-bold flex items-center gap-2">
            <Download className="w-4 h-4 shrink-0" />
            <span>{t('downloadCompleteMapBtn')}</span>
          </div>
          <p className="text-xs text-blue-100 leading-relaxed">{t('completeMapSub')}</p>
        </div>
        <Button
          size="md"
          variant="secondary"
          loading={downloadingComplete}
          disabled={zoomInvalid}
          icon={<Download className="w-4 h-4" />}
          onClick={async () => {
            setDlError('');
            setCompleteMapResult(null);
            setDownloadingComplete(true);
            let parsedBoundary: Record<string, unknown> | null = null;
            if (boundaryText.trim()) {
              try {
                parsedBoundary = JSON.parse(boundaryText);
              } catch {
                setDlError(lang === 'ar' ? 'يجب أن تكون الحدود الجغرافية المخصصة بصيغة GeoJSON صالحة.' : 'Custom geographic boundary must be valid GeoJSON.');
                setDownloadingComplete(false);
                return;
              }
            }
            try {
              const res = await onDownloadCompleteMap({
                name: (dlName.trim() || 'GeoCorp_Complete_Map').replace(/\s+/g, '_'),
                west,
                south,
                east,
                north,
                min_zoom: minZoom,
                max_zoom: maxZoom,
                tile_format: tileFormat,
                custom_boundary: parsedBoundary,
              });
              if (res) setCompleteMapResult(res);
            } catch (err) {
              setDlError(err instanceof Error ? err.message : 'Download failed');
            } finally {
              setDownloadingComplete(false);
            }
          }}
        >
          {downloadingComplete ? t('downloadingCompleteMap') : t('downloadCompleteMapBtn')}
        </Button>
      </div>

      {completeMapResult && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-bold text-sm">{t('completeMapReady')}: {completeMapResult.filename} ({formatBytes(completeMapResult.size_bytes)})</div>
            <div className="font-mono-tabular text-[11px] mt-0.5">{t('savedToLabel')}: <strong>{completeMapResult.save_path}</strong></div>
          </div>
        </div>
      )}

      {/* Unified Single Save Path Banner */}
      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <FolderOpen className="w-4 h-4 text-blue-600 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {t('singleSavePath')}
            </div>
            <input
              value={saveDirInput}
              onChange={(e) => setSaveDirInput(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1 text-xs font-mono-tabular text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>
        <Button
          size="sm"
          variant="secondary"
          loading={savingPath}
          disabled={!saveDirInput.trim() || saveDirInput.trim() === saveDir}
          onClick={async () => {
            setSavingPath(true);
            try {
              await onUpdateSaveDir(saveDirInput.trim());
            } finally {
              setSavingPath(false);
            }
          }}
        >
          {t('applySavePath')}
        </Button>
      </div>

      {/* Live Download Progress, Remaining Time (ETA) & Completion Notification */}
      {downloadProgress && (
        <div
          className={`p-4 rounded-xl border space-y-2.5 ${
            downloadProgress.status === 'completed'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800'
              : downloadProgress.status === 'failed'
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800'
              : 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-800'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              {downloadProgress.status === 'completed' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : downloadProgress.status === 'failed' ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-blue-600 animate-pulse shrink-0" />
              )}
              <span>
                {downloadProgress.status === 'completed'
                  ? `Download Complete: ${downloadProgress.label}`
                  : downloadProgress.status === 'failed'
                  ? `Download Failed: ${downloadProgress.label}`
                  : `Downloading: ${downloadProgress.label}`}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono-tabular font-semibold">
              <span>{downloadProgress.percent.toFixed(1)}%</span>
              {downloadProgress.jobId && downloadProgress.status === 'running' && (
                <>
                  <button
                    onClick={() => onPauseDownloadJob(downloadProgress.jobId!)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 hover:bg-amber-200 cursor-pointer"
                  >
                    <Pause className="w-3 h-3" /> {t('pauseBtn')}
                  </button>
                  <button
                    onClick={() => onCancelDownloadJob(downloadProgress.jobId!)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 hover:bg-rose-200 cursor-pointer"
                  >
                    <XCircle className="w-3 h-3" /> {t('cancelBtn')}
                  </button>
                </>
              )}
              {downloadProgress.jobId && downloadProgress.status === 'paused' && (
                <>
                  <button
                    onClick={() => onResumeDownloadJob(downloadProgress.jobId!)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 hover:bg-emerald-200 cursor-pointer"
                  >
                    <Play className="w-3 h-3" /> {t('resumeBtn')}
                  </button>
                  <button
                    onClick={() => onCancelDownloadJob(downloadProgress.jobId!)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 hover:bg-rose-200 cursor-pointer"
                  >
                    <XCircle className="w-3 h-3" /> {t('cancelBtn')}
                  </button>
                </>
              )}
              {downloadProgress.status !== 'running' && downloadProgress.status !== 'paused' && (
                <button onClick={onDismissProgress} className="underline text-slate-500 hover:text-slate-800 cursor-pointer">
                  {t('dismissBtn')}
                </button>
              )}
            </div>
          </div>

          <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                downloadProgress.status === 'completed'
                  ? 'bg-emerald-600'
                  : downloadProgress.status === 'failed'
                  ? 'bg-rose-600'
                  : 'bg-blue-600'
              }`}
              style={{ width: `${Math.min(100, Math.max(0, downloadProgress.percent))}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300">
            <div className="font-mono-tabular">
              {t('downloadedLabel')}:{' '}
              <strong>
                {formatBytes(downloadProgress.downloadedBytes)}
                {downloadProgress.totalBytes ? ` / ${formatBytes(downloadProgress.totalBytes)}` : ''}
              </strong>
              {downloadProgress.totalTiles != null && (
                <span>
                  {' '}
                  ({downloadProgress.completedTiles ?? 0} / {downloadProgress.totalTiles} {t('tilesWord')}
                  {downloadProgress.currentZoom != null && downloadProgress.maxZoom != null
                    ? ` · z${downloadProgress.currentZoom} / z${downloadProgress.maxZoom}`
                    : ''})
                </span>
              )}
            </div>
            <div className="font-mono-tabular">
              {downloadProgress.status === 'completed' ? (
                <span>{t('finishedIn')} <strong>{formatDuration(downloadProgress.elapsedSeconds)}</strong></span>
              ) : downloadProgress.status === 'failed' ? (
                <span className="text-rose-600">{downloadProgress.error || 'Error'}</span>
              ) : (
                <span>
                  {t('timeRemaining')}: <strong>{formatDuration(downloadProgress.etaSeconds)}</strong>
                </span>
              )}
            </div>
          </div>

          {downloadProgress.zoomLayers && downloadProgress.zoomLayers.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {downloadProgress.zoomLayers.map((zl) => (
                <span
                  key={zl.z}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono-tabular font-semibold border ${
                    zl.status === 'done'
                      ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                      : zl.status === 'downloading'
                      ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200 border-blue-400 animate-pulse'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  z{zl.z} {zl.status === 'done' ? '✓' : zl.status === 'downloading' ? `${zl.completed}/${zl.total}` : '…'}
                </span>
              ))}
            </div>
          )}

          <div className="text-[11px] font-mono-tabular text-slate-600 dark:text-slate-400 break-all">
            {t('savedToLabel')}: <strong>{downloadProgress.savePath}</strong>
          </div>
        </div>
      )}

      {/* Format Compatibility Reference Banner */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Card className="p-3.5 flex items-start gap-3">
          <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-600"><Layers className="w-4 h-4" /></div>
          <div className="text-xs">
            <div className="font-bold text-slate-900 dark:text-white">{t('specLayersTitle')}</div>
            <div className="text-slate-500 mt-0.5">{t('specLayersDesc')}</div>
          </div>
        </Card>
        <Card className="p-3.5 flex items-start gap-3">
          <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600"><Globe className="w-4 h-4" /></div>
          <div className="text-xs">
            <div className="font-bold text-slate-900 dark:text-white">{t('specVectorTitle')}</div>
            <div className="text-slate-500 mt-0.5">{t('specVectorDesc')}</div>
          </div>
        </Card>
        <Card className="p-3.5 flex items-start gap-3">
          <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600"><Satellite className="w-4 h-4" /></div>
          <div className="text-xs">
            <div className="font-bold text-slate-900 dark:text-white">{t('specRasterTitle')}</div>
            <div className="text-slate-500 mt-0.5">{t('specRasterDesc')}</div>
          </div>
        </Card>
      </div>

      {/* Supported Import Formats Specification Table */}
      <Card title={t('supportedFormatsTitle')}>
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-slate-500 font-bold">
                <th className="py-2.5 px-4 text-start">{t('colFormat')}</th>
                <th className="py-2.5 px-4 text-start">{t('colSupportedContent')}</th>
                <th className="py-2.5 px-4 text-start">{t('colCrsSpec')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr>
                <td className="py-2 px-4 font-mono-tabular font-bold">GeoJSON (.geojson)</td>
                <td className="py-2 px-4">{t('fmtGeoJsonContent')}</td>
                <td className="py-2 px-4 font-mono-tabular">WGS84 / EPSG:4326</td>
              </tr>
              <tr>
                <td className="py-2 px-4 font-mono-tabular font-bold">JSON (.json)</td>
                <td className="py-2 px-4">{t('fmtJsonContent')}</td>
                <td className="py-2 px-4 font-mono-tabular">WGS84 / EPSG:4326</td>
              </tr>
              <tr>
                <td className="py-2 px-4 font-mono-tabular font-bold">TopoJSON (.topojson)</td>
                <td className="py-2 px-4">{t('fmtTopoJsonContent')}</td>
                <td className="py-2 px-4 font-mono-tabular">WGS84 / EPSG:4326</td>
              </tr>
              <tr>
                <td className="py-2 px-4 font-mono-tabular font-bold">MBTiles (.mbtiles)</td>
                <td className="py-2 px-4">{t('fmtMbtilesContent')}</td>
                <td className="py-2 px-4 font-mono-tabular">SQLite · Web Mercator (EPSG:3857) · PNG/JPEG · TMS</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      {subTab === 'layers' && (
        <Card title={t('registeredLayersTitle')} subtitle={t('registeredLayersSub')}>
          {completeError && (
            <div className="m-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" /> {completeError}
            </div>
          )}
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {datasets.map((ds) => (
              <div key={ds.id} className="p-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Layers className="w-4 h-4 text-blue-600 shrink-0" />
                    <span className="font-semibold text-sm text-slate-900 dark:text-white">{ds.name}</span>
                    <Badge tone={ds.format.includes('mbtiles') ? 'violet' : 'blue'}>{ds.format.toUpperCase()}</Badge>
                    <Badge tone={ds.is_active ? 'emerald' : 'slate'}>{ds.is_active ? t('visibleOnMap') : t('hiddenOnMap')}</Badge>
                    {ds.coverage?.crs && <Badge tone="slate">{ds.coverage.crs}</Badge>}
                    {ds.coverage?.tms_ordering && <Badge tone="slate">TMS</Badge>}
                    {ds.format === 'mbtiles' && (ds.coverage?.missing_tiles ?? 0) > 0 && (
                      <Badge tone="amber">{ds.coverage.missing_tiles} {t('missingTilesWord')}</Badge>
                    )}
                    {(ds.offline_cached_tiles ?? 0) > 0 && (
                      <Badge tone="emerald">{t('storedOfflineBrowser')} ({ds.offline_cached_tiles})</Badge>
                    )}
                    {ds.format !== 'mbtiles' && <Badge tone="emerald">{t('storedOfflineBrowser')}</Badge>}
                  </div>
                  <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                    <span>{t('sizeLabel')}: {(ds.size_bytes / 1024).toFixed(1)} KB</span>
                    {ds.coverage?.minzoom != null && <span>{t('zoomLabel')}: z{ds.coverage.minzoom}–z{ds.coverage.maxzoom}</span>}
                    {ds.coverage?.bounds && (
                      <span className="font-mono-tabular">
                        {t('extentLabel')}: [{ds.coverage.bounds.map((b) => Number(b).toFixed(2)).join(', ')}]
                      </span>
                    )}
                    {ds.coverage?.tile_count != null && <span>{ds.coverage.tile_count} {t('tilesWord')}</span>}
                    {ds.coverage?.feature_count != null && <span>{ds.coverage.feature_count} {t('featuresWord')}</span>}
                    {ds.coverage?.save_path && <span className="font-mono-tabular text-slate-600 dark:text-slate-400">{t('pathLabel')}: {ds.coverage.save_path}</span>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {ds.format === 'mbtiles' && ds.coverage?.mbtiles_file && (
                    (ds.offline_cached_tiles ?? 0) > 0 ? (
                      <Button size="sm" variant="ghost" onClick={() => onClearOfflineCache(ds)}>
                        {t('clearBrowserCache')}
                      </Button>
                    ) : (
                      <Button size="sm" variant="primary" icon={<Download className="w-3.5 h-3.5" />} onClick={() => onCacheOffline(ds)}>
                        {t('storeOfflineBrowser')}
                      </Button>
                    )
                  )}
                  <Button size="sm" variant="secondary" icon={<Compass className="w-3.5 h-3.5" />} onClick={() => onZoomToLayer(ds)}>
                    {t('zoomOnMap')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={ds.is_active ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    onClick={() => onToggleDataset(ds.id, !ds.is_active)}
                  >
                    {ds.is_active ? t('hide') : t('show')}
                  </Button>
                  <Button size="sm" variant="secondary" icon={<Download className="w-3.5 h-3.5" />} onClick={() => onDownloadDatasetFile(ds)}>
                    {t('download')}
                  </Button>
                  {ds.format === 'mbtiles' && ds.coverage?.tile_format !== 'pbf' && ds.coverage?.tile_format !== 'mvt' && (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                      loading={completingId === ds.id}
                      disabled={completingId !== null && completingId !== ds.id}
                      title={t('completeTilesHint')}
                      onClick={() => handleCompleteTiles(ds)}
                    >
                      {completingId === ds.id ? t('completeTilesBusy') : t('completeTilesBtn')}
                    </Button>
                  )}
                  {ds.format !== 'mbtiles' && ds.format !== 'pmtiles' && (
                    <Button size="sm" variant="ghost" onClick={() => onExportTopoJson(ds)}>
                      TopoJSON
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" icon={<Trash2 className="w-3.5 h-3.5 text-rose-500" />} onClick={() => onDeleteDataset(ds.id)} />
                </div>
              </div>
            ))}
            {datasets.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">{t('noLayersYet')}</div>
            )}
          </div>
        </Card>
      )}

      {subTab === 'import' && (
        <Card title={t('importCardTitle')} subtitle={t('importCardSub')}>
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1">{t('layerNameOpt')}</label>
                <input
                  className={inputCls}
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  placeholder={lang === 'ar' ? 'مثال: حدود المناطق الإدارية' : 'e.g., Regional Logistics Boundaries'}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('layerContentClass')}</label>
                <select className={inputCls} value={importContent} onChange={(e) => setImportContent(e.target.value)}>
                  <option value="custom">{lang === 'ar' ? 'مجموعة بيانات جغرافية / حدود متجهة' : 'Custom Geographic Dataset / Polygon Overlay'}</option>
                  <option value="satellite">{lang === 'ar' ? 'صور الأقمار الصناعية (MBTiles)' : 'Satellite Imagery (MBTiles)'}</option>
                  <option value="terrain">{lang === 'ar' ? 'التضاريس والطوبوغرافيا (MBTiles)' : 'Terrain & Topography (MBTiles)'}</option>
                </select>
              </div>
            </div>

            {/* Special MBTiles-only upload button (raster SQLite packages: EPSG:3857 · TMS · PNG/JPEG) */}
            <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-violet-50/60 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-900">
              <Button
                variant="primary"
                loading={importing}
                icon={<Database className="w-4 h-4" />}
                onClick={() => mbtilesInputRef.current?.click()}
              >
                {t('uploadMbtilesBtn')}
              </Button>
              <span className="text-xs text-violet-800 dark:text-violet-300">{t('uploadMbtilesHint')}</span>
              <input
                ref={mbtilesInputRef}
                type="file"
                accept=".mbtiles"
                onChange={handleMbtilesUpload}
                className="hidden"
              />
            </div>

            <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-8 hover:border-blue-500 transition cursor-pointer bg-slate-50/50 dark:bg-slate-800/30">
              <Upload className="w-7 h-7 text-blue-600 mb-2" />
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {importing ? t('uploadingPrompt') : t('uploadPrompt')}
              </span>
              <span className="text-xs text-slate-500 mt-1 text-center">
                {t('uploadSupportList')}
              </span>
              <input
                type="file"
                accept=".geojson,.json,.topojson,.kml,.kmz,.gpx,.csv,.gpkg,.shp,.zip,.osm.pbf,.pbf,.tif,.tiff,.png,.jpg,.jpeg,.nc,.mbtiles,.pmtiles"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            {importError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {importError}
              </div>
            )}

            {importResult && (
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4" /> {importResult.name}
                  </div>
                  <Button size="sm" variant="primary" onClick={() => onZoomToLayer(importResult)}>
                    {t('viewOnMapBtn')}
                  </Button>
                </div>
                <div className="text-xs text-emerald-700 dark:text-emerald-400">
                  {t('colFormat')}: {importResult.format} · CRS: {importResult.coverage.crs}
                  {importResult.coverage.tile_count != null && ` · ${importResult.coverage.tile_count} ${t('tilesWord')}`}
                  {importResult.coverage.feature_count != null && ` · ${importResult.coverage.feature_count} ${t('featuresWord')}`}
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      {subTab === 'download' && (
        <Card title={t('downloadCardTitle')} subtitle={t('downloadCardSub')}>
          <div className="p-5 space-y-5">
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong>{t('licensingTitle')}:</strong> {lang === 'ar' ? selectedProviderMeta.noteAr : selectedProviderMeta.note}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
              <div className="font-bold text-slate-800 dark:text-slate-100">
                {t('accuracySpecTitle')}
              </div>
              <div>• {t('accuracyVecRule')}</div>
              <div>• {t('accuracyRasRule')}</div>
              <div>• {t('accuracyDemRule')}</div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1">{t('offlinePackName')}</label>
                <input className={inputCls} value={dlName} onChange={(e) => setDlName(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('providerAndContent')}</label>
                <select className={inputCls} value={provider} onChange={(e) => setProvider(e.target.value)}>
                  {PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>{lang === 'ar' ? p.labelAr : p.label}</option>
                  ))}
                </select>
              </div>
              {provider === 'custom_xyz' && (
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold mb-1">{t('customXyzLabel')}</label>
                  <input
                    className={`${inputCls} font-mono-tabular`}
                    value={customTileUrl}
                    onChange={(e) => setCustomTileUrl(e.target.value)}
                    placeholder="https://tiles.example.com/{z}/{x}/{y}.png"
                  />
                </div>
              )}
            </div>

            {/* Geographic Extent Bounds */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {t('geoExtentTitle')}
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="secondary" icon={<MapPin className="w-3.5 h-3.5" />} onClick={onPickExtentOnMap}>
                    {t('drawPickOnMap')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const cx = Number.isFinite(west) && Number.isFinite(east) ? (west + east) / 2 : -73.9857;
                      const cy = Number.isFinite(south) && Number.isFinite(north) ? (south + north) / 2 : 40.7484;
                      setWestStr(String(Number((cx - 0.008).toFixed(7))));
                      setSouthStr(String(Number((cy - 0.006).toFixed(7))));
                      setEastStr(String(Number((cx + 0.008).toFixed(7))));
                      setNorthStr(String(Number((cy + 0.006).toFixed(7))));
                      setMinZoomStr('0');
                      setMaxZoomStr('22');
                    }}
                  >
                    {t('zoomPyramidLast')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setWestStr('-12.0'); setSouthStr('26.0'); setEastStr('38.0'); setNorthStr('60.0');
                      setMinZoomStr('2'); setMaxZoomStr('5');
                      setDlName('Europe_NorthAfrica_Mediterranean_Hybrid');
                      setActiveCountryLabel('Europe, North Africa & Mediterranean Sea');
                    }}
                  >
                    {t('europeMedBtn')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setCountryQuery('Israel');
                      onLookupPlace('Israel')
                        .then((res) => {
                          setWestStr(String(res.west));
                          setSouthStr(String(res.south));
                          setEastStr(String(res.east));
                          setNorthStr(String(res.north));
                          setActiveCountryLabel(res.display_name);
                          setBoundaryText(res.boundary_geojson ? JSON.stringify(res.boundary_geojson) : '');
                          setDlName(`Israel_${selectedProviderMeta.content}`);
                          setMinZoomStr('0');
                          setMaxZoomStr('14');
                        })
                        .catch(() => {
                          setWestStr('34.2674994'); setSouthStr('29.4533796'); setEastStr('35.8950234'); setNorthStr('33.3356317');
                          setMinZoomStr('0'); setMaxZoomStr('14');
                        });
                    }}
                  >
                    {t('israelBtn')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setWestStr('-180'); setSouthStr('-85.0511'); setEastStr('180'); setNorthStr('85.0511');
                      setMinZoomStr('0'); setMaxZoomStr('5');
                    }}
                  >
                    {t('fullWorldBtn')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setWestStr('-74.25'); setSouthStr('40.5'); setEastStr('-73.7'); setNorthStr('40.92');
                      setMinZoomStr('9'); setMaxZoomStr('12');
                    }}
                  >
                    {t('nyPresetBtn')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setWestStr('23.15'); setSouthStr('42.58'); setEastStr('23.52'); setNorthStr('42.78');
                      setMinZoomStr('9'); setMaxZoomStr('12');
                    }}
                  >
                    {t('sofiaPresetBtn')}
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 items-center bg-blue-50/70 dark:bg-blue-950/30 p-2.5 rounded-lg border border-blue-200 dark:border-blue-800">
                <Globe className="w-4 h-4 text-blue-600 shrink-0" />
                <input
                  value={countryQuery}
                  onChange={(e) => setCountryQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleLookupCountryOrPlace(); } }}
                  placeholder={t('countryLookupPlaceholder')}
                  className={`${inputCls} flex-1 min-w-[220px] text-xs`}
                />
                <Button
                  size="sm"
                  variant="primary"
                  loading={lookingUpPlace}
                  onClick={handleLookupCountryOrPlace}
                >
                  {t('loadCountryBtn')}
                </Button>
              </div>

              {activeCountryLabel && (
                <div className="text-[11px] text-blue-700 dark:text-blue-300 font-medium px-1">
                  {t('activeTargetLabel')}: <strong>{activeCountryLabel}</strong>
                </div>
              )}

              <div className="flex flex-wrap gap-2 items-center bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                <input
                  value={gmapsInput}
                  onChange={(e) => setGmapsInput(e.target.value)}
                  placeholder={t('gmapsInputPlaceholder')}
                  className={`${inputCls} flex-1 min-w-[220px] text-xs font-mono-tabular`}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  loading={probingZoom}
                  onClick={() => applyGoogleMapsOrCoords(gmapsInput)}
                >
                  {t('targetLocBtn')}
                </Button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('westLabel')}</label>
                  <input type="number" step="any" className={`${inputCls} font-mono-tabular`} value={westStr} onChange={(e) => setWestStr(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('southLabel')}</label>
                  <input type="number" step="any" className={`${inputCls} font-mono-tabular`} value={southStr} onChange={(e) => setSouthStr(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('eastLabel')}</label>
                  <input type="number" step="any" className={`${inputCls} font-mono-tabular`} value={eastStr} onChange={(e) => setEastStr(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('northLabel')}</label>
                  <input type="number" step="any" className={`${inputCls} font-mono-tabular`} value={northStr} onChange={(e) => setNorthStr(e.target.value)} />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('minZoomLabel')}</label>
                  <input
                    type="number"
                    min={0}
                    max={22}
                    step={1}
                    className={`${inputCls} font-mono-tabular`}
                    value={minZoomStr}
                    onChange={(e) => setMinZoomStr(e.target.value)}
                    onBlur={() => clampZoomInput(minZoomStr, setMinZoomStr)}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold">{t('maxZoomLabel')}</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          setProbingZoom(true);
                          try {
                            const [probe, all] = await Promise.all([
                              onProbeMaxZoom({ west, south, east, north, provider, custom_tile_url: customTileUrl }),
                              onProbeAllLayers({ west, south, east, north }),
                            ]);
                            setMaxZoomStr(String(probe.max_native_zoom));
                            setLayerZoomSummary(all);
                          } finally {
                            setProbingZoom(false);
                          }
                        }}
                        className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                      >
                        {probingZoom ? t('detectingBtn') : t('detectMaxDetailBtn')}
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={22}
                    step={1}
                    className={`${inputCls} font-mono-tabular`}
                    value={maxZoomStr}
                    onChange={(e) => setMaxZoomStr(e.target.value)}
                    onBlur={() => clampZoomInput(maxZoomStr, setMaxZoomStr)}
                  />
                  {layerZoomSummary && (
                    <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                      <button
                        type="button"
                        onClick={() => { setProvider('google_satellite'); setMaxZoomStr(String(layerZoomSummary.satellite.max_native_zoom)); }}
                        className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold cursor-pointer"
                      >
                        {lang === 'ar' ? 'قمر صناعي' : 'Satellite'}: z{layerZoomSummary.satellite.max_native_zoom} ({layerZoomSummary.satellite.ground_resolution_m_per_px}m/px)
                      </button>
                      <button
                        type="button"
                        onClick={() => { setProvider('osm'); setMaxZoomStr(String(layerZoomSummary.street_map.max_native_zoom)); }}
                        className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer"
                      >
                        {lang === 'ar' ? 'شوارع' : 'Street'}: z{layerZoomSummary.street_map.max_native_zoom} ({layerZoomSummary.street_map.ground_resolution_m_per_px}m/px)
                      </button>
                      <button
                        type="button"
                        onClick={() => { setProvider('opentopomap'); setMaxZoomStr(String(layerZoomSummary.terrain.max_native_zoom)); }}
                        className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 font-semibold cursor-pointer"
                      >
                        {lang === 'ar' ? 'تضاريس' : 'Terrain'}: z{layerZoomSummary.terrain.max_native_zoom} ({layerZoomSummary.terrain.ground_resolution_m_per_px}m/px)
                      </button>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('tileFormatLabel')}</label>
                  <select className={inputCls} value={tileFormat} onChange={(e) => setTileFormat(e.target.value as 'png' | 'jpg')}>
                    <option value="png">{lang === 'ar' ? 'PNG (بدون فقدان جودة / حاد)' : 'PNG (Lossless / Vector-Crisp)'}</option>
                    <option value="jpg">{lang === 'ar' ? 'JPEG (قمر صناعي / مضغوط)' : 'JPEG (Satellite / Compact)'}</option>
                  </select>
                </div>
              </div>

              {zoomInvalid && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-300 font-medium">
                  {t('zoomInvalidMsg')}
                </div>
              )}
              {!zoomInvalid && clampNote && (
                <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 text-xs text-sky-800 dark:text-sky-300 font-medium flex items-center justify-between gap-3">
                  <span>{clampNote}</span>
                  <button type="button" className="underline cursor-pointer font-semibold shrink-0" onClick={() => setClampNote('')}>
                    {t('extentOutlineClear')}
                  </button>
                </div>
              )}

              {/* Per-zoom tile selection — include/exclude each level of the pyramid */}
              {!zoomInvalid && (
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {t('zoomLevelsTitle')}
                      <span className="ml-2 font-mono-tabular font-normal text-slate-500">
                        {enabledZooms.length}/{maxZoom - minZoom + 1} · {estimate ? estimate.tile_count.toLocaleString() : '—'} {t('tilesWord')}
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 cursor-pointer"
                        onClick={() =>
                          setZoomToggles(() => {
                            const next: Record<number, boolean> = {};
                            for (let z = minZoom; z <= maxZoom; z++) next[z] = true;
                            return next;
                          })
                        }
                      >
                        {t('zoomLevelsAll')}
                      </button>
                      <button
                        type="button"
                        className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 cursor-pointer"
                        onClick={() =>
                          setZoomToggles(() => {
                            const next: Record<number, boolean> = {};
                            for (let z = minZoom; z <= maxZoom; z++) next[z] = false;
                            return next;
                          })
                        }
                      >
                        {t('zoomLevelsNone')}
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from({ length: maxZoom - minZoom + 1 }, (_, i) => minZoom + i).map((z) => {
                      const on = zoomToggles[z] !== false;
                      const cnt = estimate?.per_zoom?.find((p) => p.zoom === z)?.tile_count;
                      return (
                        <button
                          key={z}
                          type="button"
                          title={cnt != null ? `z${z}: ${cnt.toLocaleString()} ${t('tilesWord')}` : `z${z}`}
                          onClick={() => setZoomToggles((prev) => ({ ...prev, [z]: !(prev[z] ?? true) }))}
                          className={`px-2 py-1 rounded-lg border text-[11px] font-mono-tabular cursor-pointer transition-colors ${
                            on
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100 font-semibold'
                              : 'bg-slate-100/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500 line-through'
                          }`}
                        >
                          z{z}
                          {cnt != null && (
                            <span className={`ml-1 ${on ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-400'}`}>
                              {cnt >= 1000 ? `${(cnt / 1000).toFixed(cnt >= 100000 ? 0 : 1)}k` : cnt}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {enabledZooms.length === 0 && (
                    <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                      {lang === 'ar' ? 'اختر مستوى تكبير واحد على الأقل قبل التنزيل.' : 'Select at least one zoom level before downloading.'}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('imageryDateLabel')}</label>
                  <input
                    type="date"
                    className={`${inputCls} font-mono-tabular`}
                    value={imageryDate}
                    onChange={(e) => setImageryDate(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('incrementalUpdateLabel')}</label>
                  <select className={inputCls} value={updateDatasetId} onChange={(e) => setUpdateDatasetId(e.target.value)}>
                    <option value="">{t('createNewPackOpt')}</option>
                    {datasets
                      .filter((d) => d.format === 'mbtiles')
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {lang === 'ar' ? 'تحديث' : 'Update'}: {d.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={nativeOnly}
                      onChange={(e) => setNativeOnly(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    {t('nativeOnlyLabel')}
                  </label>
                </div>
              </div>
            </div>

            {/* SATELLITE HYBRID – TERRAIN & BATHYMETRY Multi-Layer Generator */}
            <div className="p-4 rounded-xl border-2 border-indigo-200 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-900 dark:text-indigo-200">
                    {t('hybridSuiteTitle')}
                  </h4>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  loading={generatingSuite}
                  disabled={zoomInvalid || hybridLayers.length === 0}
                  icon={<Sparkles className="w-3.5 h-3.5" />}
                  onClick={async () => {
                    setDlError('');
                    setGeneratingSuite(true);
                    let parsedBoundary: Record<string, unknown> | null = null;
                    if (boundaryText.trim()) {
                      try {
                        parsedBoundary = JSON.parse(boundaryText);
                      } catch {
                        setDlError(lang === 'ar' ? 'يجب أن تكون الحدود المخصصة بصيغة GeoJSON صالحة.' : 'Custom geographic boundary must be valid GeoJSON.');
                        setGeneratingSuite(false);
                        return;
                      }
                    }
                    try {
                      await onGenerateHybridSuite({
                        name: (dlName.trim() || 'Satellite_Hybrid_Suite').replace(/\s+/g, '_'),
                        west,
                        south,
                        east,
                        north,
                        min_zoom: minZoom,
                        max_zoom: maxZoom,
                        satellite_provider:
                          provider.includes('satellite') || provider.includes('nasa') || provider === 'google_hybrid' || provider === 'custom_xyz'
                            ? provider
                            : provider.startsWith('google_')
                              ? 'google_satellite'
                              : 'esri_satellite',
                        bathymetry_provider: 'gebco_wms',
                        terrain_provider: 'terrarium_hillshade',
                        imagery_date: imageryDate.trim(),
                        custom_tile_url: customTileUrl,
                        custom_boundary: parsedBoundary,
                        layers: hybridLayers,
                        native_only: nativeOnly,
                        export_topojson: exportTopoJsonSuite,
                      });
                    } catch (err) {
                      setDlError(err instanceof Error ? err.message : 'Hybrid suite generation failed');
                    } finally {
                      setGeneratingSuite(false);
                    }
                  }}
                >
                  {generatingSuite ? t('generatingSuiteBtn') : t('generateSuiteBtn')}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {[
                  { id: 'bathymetry', label: lang === 'ar' ? '1. أعماق المحيطات (GEBCO)' : '1. Ocean Bathymetry (GEBCO)' },
                  { id: 'satellite', label: lang === 'ar' ? '2. صور الأقمار الصناعية' : '2. Satellite Imagery' },
                  { id: 'terrain', label: lang === 'ar' ? '3. التضاريس المظللة' : '3. Terrain Shaded Relief' },
                  { id: 'boundaries', label: lang === 'ar' ? '4. الحدود والسواحل' : '4. Borders & Coastlines' },
                  { id: 'admin', label: lang === 'ar' ? '5. المناطق الإدارية' : '5. Admin Regions' },
                  { id: 'roads', label: lang === 'ar' ? '6. الطرق والسكك الحديدية' : '6. Roads & Railways' },
                  { id: 'labels', label: lang === 'ar' ? '7. المدن والمباني والأنهار' : '7. Cities, Buildings & Rivers' },
                ].map((ly) => {
                  const checked = hybridLayers.includes(ly.id);
                  return (
                    <label
                      key={ly.id}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer flex items-center gap-1.5 ${
                        checked
                          ? 'bg-white dark:bg-slate-900 border-indigo-400 text-indigo-900 dark:text-indigo-200 font-semibold'
                          : 'bg-slate-100/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-500'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setHybridLayers((prev) =>
                            e.target.checked ? [...prev, ly.id] : prev.filter((x) => x !== ly.id)
                          )
                        }
                      />
                      {ly.label}
                    </label>
                  );
                })}
                <label className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportTopoJsonSuite}
                    onChange={(e) => setExportTopoJsonSuite(e.target.checked)}
                  />
                  {t('alsoSaveTopoJson')}
                </label>
              </div>
            </div>

            {/* Live Public Provider Search (Copernicus Sentinel-2, OpenAerialMap, Geofabrik OSM) */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {t('catalogSearchTitle')}
                </h4>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={copStartDate}
                    onChange={(e) => setCopStartDate(e.target.value)}
                    className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs"
                  />
                  <input
                    type="date"
                    value={copEndDate}
                    onChange={(e) => setCopEndDate(e.target.value)}
                    className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs"
                  />
                  <label className="text-xs flex items-center gap-1">
                    {lang === 'ar' ? 'نسبة الغيوم %:' : 'Max Cloud %:'}
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={copCloudMax}
                      onChange={(e) => setCopCloudMax(Number(e.target.value))}
                      className="w-14 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-0.5 text-xs"
                    />
                  </label>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={searchingProvider}
                    icon={<Search className="w-3.5 h-3.5" />}
                    onClick={async () => {
                      setSearchingProvider(true);
                      try {
                        const [cRes, oRes, gRes] = await Promise.all([
                          onSearchCopernicus({ west, south, east, north, start_date: copStartDate, end_date: copEndDate, max_cloud_cover: copCloudMax }).catch(() => ({ scenes: [], count: 0 })),
                          onSearchOpenAerialMap({ west, south, east, north }).catch(() => ({ scenes: [], count: 0 })),
                          onSearchGeofabrik(countryQuery || 'europe').catch(() => ({ extracts: [] })),
                        ]);
                        setCopScenes(cRes.scenes || []);
                        setOamScenes(oRes.scenes || []);
                        setGeoExtracts(gRes.extracts || []);
                      } finally {
                        setSearchingProvider(false);
                      }
                    }}
                  >
                    {t('searchProvidersBtn')}
                  </Button>
                </div>
              </div>

              {(copScenes.length > 0 || oamScenes.length > 0 || geoExtracts.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 max-h-40 overflow-y-auto space-y-1">
                    <div className="font-bold text-slate-700 dark:text-slate-200">Copernicus Sentinel-2 L2A ({copScenes.length})</div>
                    {copScenes.slice(0, 6).map((s) => (
                      <div key={s.id} className="border-b border-slate-200/70 dark:border-slate-700/70 pb-1">
                        <div className="font-mono-tabular truncate font-semibold">{s.id}</div>
                        <div className="text-slate-500">{s.datetime?.slice(0, 10)} · Cloud: {s.cloud_cover != null ? `${s.cloud_cover.toFixed(1)}%` : '—'}</div>
                      </div>
                    ))}
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 max-h-40 overflow-y-auto space-y-1">
                    <div className="font-bold text-slate-700 dark:text-slate-200">OpenAerialMap Aerial ({oamScenes.length})</div>
                    {oamScenes.slice(0, 6).map((s) => (
                      <div key={s.id} className="border-b border-slate-200/70 dark:border-slate-700/70 pb-1 flex items-center justify-between gap-1">
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{s.title}</div>
                          <div className="text-slate-500">GSD: {s.gsd_m ? `${s.gsd_m.toFixed(2)}m` : '—'} · {s.license}</div>
                        </div>
                        {s.tms_url && (
                          <button
                            type="button"
                            onClick={() => {
                              setProvider('custom_xyz');
                              setCustomTileUrl(s.tms_url);
                            }}
                            className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] shrink-0 cursor-pointer"
                          >
                            Use TMS
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 max-h-40 overflow-y-auto space-y-1">
                    <div className="font-bold text-slate-700 dark:text-slate-200">Geofabrik OSM Extracts ({geoExtracts.length})</div>
                    {geoExtracts.slice(0, 6).map((g) => (
                      <div key={g.id} className="border-b border-slate-200/70 dark:border-slate-700/70 pb-1 flex items-center justify-between gap-1">
                        <span className="truncate font-semibold">{g.name}</span>
                        <div className="flex gap-1 shrink-0">
                          {g.pbf_url && <a href={g.pbf_url} target="_blank" rel="noreferrer" className="text-blue-600 underline">.osm.pbf</a>}
                          {g.shp_zip_url && <a href={g.shp_zip_url} target="_blank" rel="noreferrer" className="text-emerald-600 underline">.shp.zip</a>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Optional Custom Geographic Boundary */}
            <div>
              <label className="block text-xs font-semibold mb-1">{t('customBoundaryLabel')}</label>
              <textarea
                rows={3}
                className={`${inputCls} font-mono-tabular text-xs`}
                value={boundaryText}
                onChange={(e) => setBoundaryText(e.target.value)}
                placeholder={lang === 'ar' ? 'اختياري: الصق GeoJSON Polygon/FeatureCollection أو استخدم الرسم على الخريطة أعلاه...' : 'Optional: paste GeoJSON Polygon/FeatureCollection or use "Draw / Pick on Map" above...'}
              />
            </div>

            {zoomInvalid && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 text-xs text-amber-800 dark:text-amber-300">
                {lang === 'ar' ? 'أدخل مستويات تكبير صالحة من 0 إلى 22 بحيث يكون الحد الأدنى أقل أو يساوي الحد الأقصى.' : 'Enter valid zoom levels from 0 to 22 with Minimum Zoom ≤ Maximum Zoom.'}
              </div>
            )}

            {estimate && (
              <div className="space-y-3 px-4 py-3 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    Zoom Pyramid Package (z{minZoom} → z{maxZoom}):{' '}
                    <strong className="font-mono-tabular">{estimate.tile_count.toLocaleString()}</strong> TMS tiles (EPSG:3857) · ~
                    <strong className="font-mono-tabular">{formatBytes(estimate.estimated_bytes)}</strong>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={estimate.within_limit ? 'emerald' : 'amber'}>
                      {estimate.within_limit
                        ? 'Ready for Single File (≤250,000 tiles)'
                        : `Large Country/Region — Whole-country single file fits up to z${estimate.max_single_file_zoom ?? 12}`}
                    </Badge>
                    {!estimate.within_limit && estimate.max_single_file_zoom != null && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setMaxZoomStr(String(estimate.max_single_file_zoom))}
                      >
                        Use Whole-Country Max (z0 → z{estimate.max_single_file_zoom})
                      </Button>
                    )}
                  </div>
                </div>

                {!estimate.within_limit && countryPlan && countryPlan.parts.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      To keep full <strong>z0 → z{maxZoom}</strong> inspection clarity across a large country, select a{' '}
                      <strong>Country Grid Part</strong> ({countryPlan.grid_cols}×{countryPlan.grid_rows} grid · {countryPlan.total_parts.toLocaleString()} total parts), or search a specific city/province above:
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                      {countryPlan.parts.slice(0, 24).map((p) => (
                        <button
                          key={p.part_index}
                          type="button"
                          onClick={() => {
                            setWestStr(String(p.west));
                            setSouthStr(String(p.south));
                            setEastStr(String(p.east));
                            setNorthStr(String(p.north));
                            setBoundaryText('');
                            setDlName(`${(countryQuery || 'Country').replace(/\s+/g, '_')}_Part_${p.part_index}_z${minZoom}_z${maxZoom}`);
                          }}
                          className="px-2 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-blue-500 text-[11px] font-mono-tabular cursor-pointer"
                        >
                          Part {p.part_index} ({p.tile_count.toLocaleString()} tiles)
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* DEDICATED SATELLITE DOWNLOAD → fixed file 02_Satellite_Imagery.mbtiles */}
            <div className="p-4 rounded-xl border-2 border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Satellite className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                    {t('satPackTitle')}
                  </h4>
                </div>
                <Badge tone="emerald">Google · EPSG:3857 · TMS · {satPackCfg.format.toUpperCase()}</Badge>
              </div>
              <p className="text-xs text-emerald-800 dark:text-emerald-300">{t('satPackSub')}</p>

              {/* Google layer selection: Satellite / Roads and Streets / Hybrid */}
              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                  {lang === 'ar' ? 'طبقة جوجل' : 'Google layer'}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(SAT_PACK_LAYERS) as SatPackLayerId[]).map((id) => {
                    const opt = SAT_PACK_LAYERS[id];
                    const checked = satPackLayer === id;
                    return (
                      <label
                        key={id}
                        className={`px-3 py-1.5 rounded-lg border cursor-pointer flex items-center gap-2 text-xs ${
                          checked
                            ? 'bg-emerald-100 dark:bg-emerald-900/50 border-emerald-500 text-emerald-900 dark:text-emerald-100 font-semibold'
                            : 'bg-white/70 dark:bg-slate-900/40 border-emerald-200 dark:border-emerald-900 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name="satPackLayer"
                          checked={checked}
                          onChange={() => setSatPackLayer(id)}
                          className="accent-emerald-600"
                        />
                        {lang === 'ar' ? opt.ar : opt.en}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="text-xs text-slate-700 dark:text-slate-200">
                {estimate ? (
                  <>
                    z{minZoom} → z{maxZoom}:{' '}
                    <strong className="font-mono-tabular">{estimate.tile_count.toLocaleString()}</strong> {t('tilesWord')} · ~{' '}
                    <strong className="font-mono-tabular">{formatBytes(estimate.estimated_bytes)}</strong>
                    {estimate.tile_count > 100000 && (
                      <span className="ml-2 font-semibold text-amber-700 dark:text-amber-300">⚠ {t('satPackWarn')}</span>
                    )}
                  </>
                ) : (
                  <span className="text-slate-500">{t('satPackEstimating')}</span>
                )}
              </div>

              {/* Tile pyramid reference (full world) */}
              <div className="overflow-x-auto">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">{t('satPackPyramid')}</div>
                <table className="text-[11px] font-mono-tabular">
                  <thead>
                    <tr className="text-slate-500 text-left">
                      <th className="pr-6 py-0.5 font-semibold">{t('satPackZoomCol')}</th>
                      <th className="pr-6 py-0.5 font-semibold">{t('satPackAcrossCol')}</th>
                      <th className="py-0.5 font-semibold">{t('satPackTotalCol')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {SAT_PYRAMID_ROWS.map(([z, across, total]) => (
                      <tr key={z} className="border-t border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300">
                        <td className="pr-6 py-0.5">z{z}</td>
                        <td className="pr-6 py-0.5">{across.toLocaleString()}</td>
                        <td className="py-0.5">{total.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  variant="primary"
                  loading={downloading}
                  disabled={zoomInvalid || enabledZooms.length === 0}
                  icon={<Satellite className="w-4 h-4" />}
                  onClick={handleDedicatedSatelliteDownload}
                >
                  {downloading ? t('satPackBusy') : `${t('satPackBtn')} ${satPackCfg.file}`}
                </Button>
                <span className="text-[11px] font-mono-tabular text-slate-600 dark:text-slate-400 break-all">
                  {t('satPackSavesTo')}: {saveDir}/{satPackCfg.file}
                </span>
              </div>
              {enabledZooms.length === 0 && (
                <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  {t('zoomPausedNoLevels')}
                </div>
              )}
              {!!estimate && !estimate.within_limit && enabledZooms.length > 0 && (
                <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                  {lang === 'ar'
                    ? 'تنزيل كبير — سيُطلب منك التأكيد قبل المتابعة (قد يرفض الخادم إن تجاوزت المساحة الحرة).'
                    : 'Large download — you will be asked to confirm before proceeding (the server may reject it if it exceeds free disk).'}
                </div>
              )}
            </div>

            {dlError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 text-xs text-rose-700 dark:text-rose-300">
                {dlError}
              </div>
            )}

            {dlSuccess && (
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-emerald-800 dark:text-emerald-300">
                  <div className="font-bold text-sm">MBTiles Layer Ready: {dlSuccess.name}</div>
                  <div className="mt-0.5">
                    {dlSuccess.coverage.tile_count} TMS tiles stored in SQLite `.mbtiles` ({(dlSuccess.size_bytes / 1024).toFixed(1)} KB)
                  </div>
                  {dlSuccess.coverage.save_path && (
                    <div className="mt-1 font-mono-tabular text-[11px]">
                      Saved at: <strong>{dlSuccess.coverage.save_path}</strong>
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" icon={<Download className="w-3.5 h-3.5" />} onClick={() => onDownloadDatasetFile(dlSuccess)}>
                    Download .mbtiles
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => onZoomToLayer(dlSuccess)}>
                    Display on Map →
                  </Button>
                </div>
              </div>
            )}

            {stitchedInfo && (
              <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200">
                <div className="font-bold text-sm">Full-Scale Image Exported: {stitchedInfo.filename}</div>
                <div className="mt-0.5 font-mono-tabular">
                  {stitchedInfo.width} × {stitchedInfo.height} px · z{stitchedInfo.zoom} · {formatBytes(stitchedInfo.size_bytes)}
                </div>
                <div className="mt-1 font-mono-tabular text-[11px]">
                  Saved at: <strong>{stitchedInfo.save_path}</strong>
                </div>
              </div>
            )}

            {bundleReady && (
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
                <div className="font-bold text-sm">Full Bundle Ready (Pictures + Terrain + GIS Data + z0→z22): {bundleReady.filename}</div>
                <div className="mt-1 font-mono-tabular text-[11px]">
                  Saved at: <strong>{bundleReady.save_path}</strong>
                </div>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="primary"
                loading={downloadingComplete}
                disabled={zoomInvalid}
                icon={<Download className="w-4 h-4" />}
                onClick={async () => {
                  setDlError('');
                  setCompleteMapResult(null);
                  setDownloadingComplete(true);
                  let parsedBoundary: Record<string, unknown> | null = null;
                  if (boundaryText.trim()) {
                    try {
                      parsedBoundary = JSON.parse(boundaryText);
                    } catch {
                      setDlError(lang === 'ar' ? 'يجب أن تكون الحدود المخصصة بصيغة GeoJSON صالحة.' : 'Custom geographic boundary must be valid GeoJSON.');
                      setDownloadingComplete(false);
                      return;
                    }
                  }
                  try {
                    const res = await onDownloadCompleteMap({
                      name: (dlName.trim() || 'GeoCorp_Complete_Map').replace(/\s+/g, '_'),
                      west,
                      south,
                      east,
                      north,
                      min_zoom: minZoom,
                      max_zoom: maxZoom,
                      tile_format: tileFormat,
                      custom_boundary: parsedBoundary,
                    });
                    if (res) setCompleteMapResult(res);
                  } catch (err) {
                    setDlError(err instanceof Error ? err.message : 'Download failed');
                  } finally {
                    setDownloadingComplete(false);
                  }
                }}
              >
                {downloadingComplete ? t('downloadingCompleteMap') : t('downloadCompleteMapBtn')}
              </Button>
              <Button
                variant="secondary"
                loading={bundlingAll}
                disabled={zoomInvalid}
                icon={<Download className="w-4 h-4" />}
                onClick={async () => {
                  setDlError('');
                  setBundleReady(null);
                  setBundlingAll(true);
                  let parsedBoundary: Record<string, unknown> | null = null;
                  if (boundaryText.trim()) {
                    try {
                      parsedBoundary = JSON.parse(boundaryText);
                    } catch {
                      setDlError(lang === 'ar' ? 'يجب أن تكون الحدود المخصصة بصيغة GeoJSON صالحة.' : 'Custom geographic boundary must be valid GeoJSON.');
                      setBundlingAll(false);
                      return;
                    }
                  }
                  try {
                    const res = await onDownloadFullBundle({
                      name: (dlName.trim() || 'GeoCorp_Full_Bundle').replace(/\s+/g, '_'),
                      provider,
                      layer_content: selectedProviderMeta.content,
                      custom_tile_url: customTileUrl,
                      west,
                      south,
                      east,
                      north,
                      min_zoom: minZoom,
                      max_zoom: maxZoom,
                      tile_format: tileFormat,
                      custom_boundary: parsedBoundary,
                    });
                    if (res) setBundleReady(res);
                  } catch (err) {
                    setDlError(err instanceof Error ? err.message : 'Full bundle download failed');
                  } finally {
                    setBundlingAll(false);
                  }
                }}
              >
                {bundlingAll ? t('bundlingAll') : t('downloadFullBundleBtn')}
              </Button>
              <Button
                variant="secondary"
                loading={exportingImage}
                disabled={zoomInvalid}
                icon={<Download className="w-4 h-4" />}
                onClick={async () => {
                  setDlError('');
                  setStitchedInfo(null);
                  setExportingImage(true);
                  try {
                    const info = await onExportStitchedImage({
                      name: (dlName.trim() || 'Full_Scale_Map').replace(/\s+/g, '_'),
                      provider,
                      custom_tile_url: customTileUrl,
                      west,
                      south,
                      east,
                      north,
                      zoom: maxZoom,
                      image_format: tileFormat,
                    });
                    setStitchedInfo(info);
                  } catch (err) {
                    setDlError(err instanceof Error ? err.message : 'Full-scale image export failed');
                  } finally {
                    setExportingImage(false);
                  }
                }}
              >
                {t('downloadFullImageBtn')} (z{Number.isNaN(maxZoom) ? 18 : maxZoom} {tileFormat.toUpperCase()})
              </Button>
              <Button
                variant="secondary"
                loading={downloading}
                disabled={zoomInvalid || enabledZooms.length === 0}
                icon={<Download className="w-4 h-4" />}
                onClick={handleDownloadExtent}
              >
                {t('generateSaveMbtiles')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
};
