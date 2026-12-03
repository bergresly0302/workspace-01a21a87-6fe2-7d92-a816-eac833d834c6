import React, { useEffect, useRef, useState, useMemo } from 'react';
import L from 'leaflet';
import {
  Search, Plus, Ruler, Crosshair, X, Edit2, Trash2, MapPin, Layers,
  Square, Check, Mountain, Camera, Download, Eye, EyeOff, ArrowUp, ArrowDown, Globe
} from 'lucide-react';
import { Button, Badge } from '../components/ui/Primitives';
import { offlineStore } from '../lib/offlineStore';
import type { Lang, TranslationKey } from '../lib/i18n';
import type { CategoryItem, Company, MapDataset, StatusItem } from '../types';

interface Props {
  t: (k: TranslationKey) => string;
  lang: Lang;
  companies: Company[];
  categories: CategoryItem[];
  statuses: StatusItem[];
  datasets: MapDataset[];
  isOffline: boolean;
  focusBounds: [number, number, number, number] | null;
  onClearFocusBounds: () => void;
  pickModeActive: boolean;
  onTogglePickMode: (v: boolean) => void;
  onPickedCoordinates: (coords: { lat: number; lng: number }) => void;
  extentDrawMode: boolean;
  onCancelExtentDraw: () => void;
  onCompleteExtentDraw: (
    bounds: { west: number; south: number; east: number; north: number },
    polygonGeoJson: Record<string, unknown> | null
  ) => void;
  extentOutline: {
    bounds: { west: number; south: number; east: number; north: number } | null;
    geojson: Record<string, unknown> | null;
  } | null;
  onClearExtentOutline: () => void;
  onEditCompany: (company: Company) => void;
  onDeleteCompany: (id: string) => void;
  onOpenAddCompany: () => void;
  onOpenLayersHub: (bounds: { west: number; south: number; east: number; north: number }) => void;
  onUpdateLayerSettings: (datasetId: string, patch: { is_active?: boolean; opacity?: number; z_index?: number }) => Promise<void>;
  onFetchTerrainInfo: (lat: number, lon: number, zoom: number) => Promise<{
    lat: number;
    lon: number;
    elevation_m: number | null;
    slope_deg: number | null;
    slope_pct: number | null;
    aspect_cardinal: string | null;
    relief_class: string;
    utm_zone: string;
    utm_epsg: string;
    ground_resolution_m_per_px: number;
  }>;
  onCaptureFullScaleImage: (payload: {
    bounds: { west: number; south: number; east: number; north: number };
    zoom: number;
    provider: string;
  }) => Promise<void>;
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
    center_lat?: number;
    center_lon?: number;
  }) => Promise<unknown>;
  onDownloadCompleteMap: (payload: {
    name: string;
    west: number;
    south: number;
    east: number;
    north: number;
    min_zoom: number;
    max_zoom: number;
    tile_format: 'png' | 'jpg';
    center_lat?: number;
    center_lon?: number;
  }) => Promise<unknown>;
}

type BasemapId =
  | 'satellite_hybrid_terrain_bathymetry'
  | 'google_roadmap'
  | 'google_satellite'
  | 'google_terrain'
  | 'google_hybrid'
  | 'esri_satellite'
  | 'esri_ocean'
  | 'terrarium_hillshade'
  | 'osm'
  | 'opentopomap'
  | 'aws_terrarium'
  | 'offline';

const BASEMAPS: { id: BasemapId; label: string; labelAr: string; url: string; attribution: string }[] = [
  {
    id: 'satellite_hybrid_terrain_bathymetry',
    label: 'SATELLITE HYBRID – TERRAIN & BATHYMETRY',
    labelAr: 'قمر صناعي هجين – تضاريس وأعماق',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'GEBCO · Esri World Imagery · AWS Terrarium Hillshade · Natural Earth',
  },
  {
    id: 'google_roadmap',
    label: 'Google Maps — Roadmap',
    labelAr: 'خرائط جوجل — الطرق والشوارع',
    url: 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
    attribution: 'Google Maps',
  },
  {
    id: 'google_satellite',
    label: 'Google Maps — Satellite',
    labelAr: 'خرائط جوجل — القمر الصناعي',
    url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
    attribution: 'Google Satellite Imagery',
  },
  {
    id: 'google_terrain',
    label: 'Google Maps — Terrain',
    labelAr: 'خرائط جوجل — التضاريس',
    url: 'https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}',
    attribution: 'Google Terrain',
  },
  {
    id: 'google_hybrid',
    label: 'Google Maps — Hybrid',
    labelAr: 'خرائط جوجل — الهجين',
    url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    attribution: 'Google Hybrid Imagery',
  },
  {
    id: 'esri_satellite',
    label: 'Esri World Imagery (Satellite)',
    labelAr: 'صور العالم الفضائية (Esri)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri World Imagery',
  },
  {
    id: 'esri_ocean',
    label: 'Ocean Bathymetry (Esri / GEBCO)',
    labelAr: 'أعماق المحيطات (Esri / GEBCO)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri / GEBCO Bathymetry',
  },
  {
    id: 'terrarium_hillshade',
    label: 'Terrain Shaded Relief (Terrarium DEM)',
    labelAr: 'التضاريس المظللة (Terrarium DEM)',
    url: '/api/v1/map-datasets/live-tile/terrarium_hillshade/{z}/{x}/{y}',
    attribution: 'AWS Terrarium Shaded Relief',
  },
  {
    id: 'osm',
    label: 'OpenStreetMap',
    labelAr: 'خريطة الشوارع المفتوحة (OSM)',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
  },
  {
    id: 'opentopomap',
    label: 'OpenTopoMap Terrain',
    labelAr: 'التضاريس الطبوغرافية (OpenTopoMap)',
    url: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '© OpenTopoMap',
  },
  {
    id: 'aws_terrarium',
    label: 'Elevation DEM (Terrarium 30m)',
    labelAr: 'نموذج الارتفاعات الرقمي (Terrarium 30م)',
    url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
    attribution: 'AWS / Mapzen Terrain Tiles',
  },
  {
    id: 'offline',
    label: 'Offline Vector Grid',
    labelAr: 'الشبكة المتجهة دون اتصال',
    url: '/api/v1/tiles/offline/{z}/{x}/{y}.svg',
    attribution: 'GeoCorp Offline Vector Tiles',
  },
];

function haversineKm(a: L.LatLng, b: L.LatLng) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export const MapPage: React.FC<Props> = ({
  t,
  lang,
  companies,
  categories,
  statuses,
  datasets,
  isOffline,
  focusBounds,
  onClearFocusBounds,
  pickModeActive,
  onTogglePickMode,
  onPickedCoordinates,
  extentDrawMode,
  onCancelExtentDraw,
  onCompleteExtentDraw,
  extentOutline,
  onClearExtentOutline,
  onEditCompany,
  onDeleteCompany,
  onOpenAddCompany,
  onOpenLayersHub,
  onUpdateLayerSettings,
  onFetchTerrainInfo,
  onCaptureFullScaleImage,
  onDownloadFullBundle,
  onDownloadCompleteMap,
}) => {
  const [downloadingComplete, setDownloadingComplete] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseTileRef = useRef<L.Layer | null>(null);
  const mbtilesGroupRef = useRef<L.LayerGroup | null>(null);
  const vectorGroupRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const measureLayerRef = useRef<L.LayerGroup | null>(null);
  const drawLayerRef = useRef<L.LayerGroup | null>(null);
  const outlineLayerRef = useRef<L.LayerGroup | null>(null);

  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selected, setSelected] = useState<Company | null>(null);
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<L.LatLng[]>([]);
  const [drawPoints, setDrawPoints] = useState<L.LatLng[]>([]);
  const [basemap, setBasemap] = useState<BasemapId>('satellite_hybrid_terrain_bathymetry');
  const [layerStackOpen, setLayerStackOpen] = useState(false);
  const [liveZoom, setLiveZoom] = useState<number>(4);
  const [liveLat, setLiveLat] = useState<number>(45);
  const [liveLon, setLiveLon] = useState<number>(12);
  const [jumpInput, setJumpInput] = useState<string>('');
  const [capturingImg, setCapturingImg] = useState(false);
  const [bundlingAll, setBundlingAll] = useState(false);
  const [terrainInfo, setTerrainInfo] = useState<{
    elevation_m: number | null;
    slope_deg: number | null;
    slope_pct: number | null;
    aspect_cardinal: string | null;
    relief_class: string;
    utm_zone: string;
    utm_epsg: string;
    ground_resolution_m_per_px: number;
  } | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return companies.filter((c) => {
      if (catFilter !== 'ALL' && c.category !== catFilter) return false;
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (q && !`${c.name} ${c.city} ${c.country} ${c.category}`.toLowerCase().includes(q)) return false;
      return c.latitude != null && c.longitude != null;
    });
  }, [companies, query, catFilter, statusFilter]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [45.0, 12.0],
      zoom: 4,
      minZoom: 0,
      maxZoom: 25,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
      zoomControl: false,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const syncHud = () => {
      setLiveZoom(map.getZoom());
      setLiveLat(map.getCenter().lat);
      setLiveLon(map.getCenter().lng);
    };
    map.on('zoomend moveend', syncHud);

    const def = BASEMAPS[0];
    baseTileRef.current = L.tileLayer(def.url, { maxZoom: 25, maxNativeZoom: def.id.startsWith('google_') ? 22 : 19, attribution: def.attribution }).addTo(map);
    mbtilesGroupRef.current = L.layerGroup().addTo(map);
    vectorGroupRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);
    measureLayerRef.current = L.layerGroup().addTo(map);
    drawLayerRef.current = L.layerGroup().addTo(map);
    outlineLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch Basemap (including SATELLITE HYBRID – TERRAIN & BATHYMETRY multi-layer composite)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseTileRef.current) map.removeLayer(baseTileRef.current);
    const chosenId: BasemapId = isOffline ? 'offline' : basemap;
    const chosen = BASEMAPS.find((b) => b.id === chosenId) || BASEMAPS[0];

    if (chosenId === 'satellite_hybrid_terrain_bathymetry') {
      const hybridStack = L.layerGroup();
      // 1. Ocean Bathymetry & Underwater Relief
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 25,
        maxNativeZoom: 13,
        opacity: 1.0,
        zIndex: 100,
        attribution: 'GEBCO / Esri Ocean Bathymetry',
      }).addTo(hybridStack);
      // 2. Satellite Imagery & Land Surface (blended over water so bathymetry remains visible)
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 25,
        maxNativeZoom: 19,
        opacity: 0.78,
        zIndex: 200,
        attribution: 'Esri World Imagery',
      }).addTo(hybridStack);
      // 3. Terrain Shaded Relief
      L.tileLayer('/api/v1/map-datasets/live-tile/terrarium_hillshade/{z}/{x}/{y}', {
        maxZoom: 25,
        maxNativeZoom: 14,
        opacity: 0.34,
        zIndex: 300,
        attribution: 'AWS Terrarium Hillshade',
      }).addTo(hybridStack);
      // 7. Ocean / Coastline & Country Labels Reference
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Reference/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 25,
        maxNativeZoom: 13,
        opacity: 0.85,
        zIndex: 350,
        attribution: 'Esri Reference Labels',
      }).addTo(hybridStack);
      hybridStack.addTo(map);
      baseTileRef.current = hybridStack;
      return;
    }

    const supportsLiveFallback = ['google_roadmap', 'google_satellite', 'google_terrain', 'google_hybrid', 'osm', 'opentopomap', 'aws_terrarium', 'esri_satellite', 'esri_ocean'].includes(chosen.id);
    const nativeCap =
      chosen.id === 'google_terrain' || chosen.id === 'aws_terrarium' || chosen.id === 'terrarium_hillshade'
        ? 15
        : chosen.id === 'esri_ocean'
        ? 13
        : chosen.id === 'opentopomap'
        ? 17
        : chosen.id.startsWith('google_')
        ? 22
        : 19;

    const ResilientTileLayer = L.TileLayer.extend({
      createTile(coords: L.Coords, done: L.DoneCallback) {
        const tile = document.createElement('img');
        tile.alt = '';
        tile.setAttribute('role', 'presentation');
        let triedFallback = false;
        tile.onload = () => done(undefined, tile);
        tile.onerror = () => {
          if (!triedFallback && supportsLiveFallback) {
            triedFallback = true;
            tile.src = `/api/v1/map-datasets/live-tile/${chosen.id}/${coords.z}/${coords.x}/${coords.y}`;
            return;
          }
          done(new Error('Tile load failed'), tile);
        };
        tile.src = this.getTileUrl(coords);
        return tile;
      },
    });

    const singleTileLayer = new (ResilientTileLayer as unknown as new (url: string, opts: L.TileLayerOptions) => L.TileLayer)(
      chosen.url,
      {
        maxZoom: 25,
        maxNativeZoom: nativeCap,
        attribution: chosen.attribution,
      }
    ).addTo(map);
    singleTileLayer.bringToBack();
    baseTileRef.current = singleTileLayer;
  }, [basemap, isOffline]);

  // Live Elevation, Slope, Aspect, UTM & Ground Resolution Telemetry (EPSG:4326 -> Terrarium DEM)
  useEffect(() => {
    if (isOffline) return;
    const timer = setTimeout(() => {
      onFetchTerrainInfo(liveLat, liveLon, liveZoom)
        .then(setTerrainInfo)
        .catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [liveLat, liveLon, liveZoom, isOffline, onFetchTerrainInfo]);

  // Render active MBTiles raster overlays (IndexedDB-first for 100% offline playback!) & GeoJSON/TopoJSON vector overlays
  useEffect(() => {
    const mbGroup = mbtilesGroupRef.current;
    const vecGroup = vectorGroupRef.current;
    if (!mbGroup || !vecGroup) return;

    mbGroup.clearLayers();
    vecGroup.clearLayers();

    const ordered = [...datasets]
      .filter((d) => d.is_active)
      .sort((a, b) => (a.coverage?.z_index ?? 300) - (b.coverage?.z_index ?? 300));

    for (const ds of ordered) {
      const layerOpacity = typeof ds.coverage?.opacity === 'number' ? ds.coverage.opacity : 0.92;
      const layerZ = ds.coverage?.z_index ?? 300;
      const role = ds.coverage?.layer_role || ds.coverage?.layer_content || 'custom';

      if (ds.format === 'mbtiles' && (ds.coverage?.mbtiles_file || (ds.offline_cached_tiles ?? 0) > 0)) {
        const b = ds.coverage.bounds;
        const bounds =
          b && b.length === 4 ? L.latLngBounds([b[1], b[0]], [b[3], b[2]]) : undefined;
        const isVectorMvt = ds.coverage?.tile_format === 'pbf' || ds.coverage?.tile_format === 'mvt';

        const OfflineMbtilesLayer = L.TileLayer.extend({
          createTile(coords: L.Coords, done: L.DoneCallback) {
            const tile = document.createElement('img');
            tile.alt = '';
            tile.setAttribute('role', 'presentation');

            const tryIndexedDbWithParent = async (): Promise<string | null> => {
              if (isVectorMvt) return null;
              const direct = await offlineStore.getCachedTile(ds.id, coords.z, coords.x, coords.y);
              if (direct) return URL.createObjectURL(direct);
              for (let delta = 1; delta <= Math.min(coords.z, 6); delta++) {
                const pz = coords.z - delta;
                const px = coords.x >> delta;
                const py = coords.y >> delta;
                const parentBlob = await offlineStore.getCachedTile(ds.id, pz, px, py);
                if (parentBlob) {
                  const bmp = await createImageBitmap(parentBlob);
                  const canvas = document.createElement('canvas');
                  canvas.width = 256;
                  canvas.height = 256;
                  const ctx2d = canvas.getContext('2d');
                  if (ctx2d) {
                    const scale = 1 << delta;
                    const subW = bmp.width / scale;
                    const ox = (coords.x & (scale - 1)) * subW;
                    const oy = (coords.y & (scale - 1)) * subW;
                    ctx2d.imageSmoothingEnabled = true;
                    ctx2d.imageSmoothingQuality = 'high';
                    ctx2d.drawImage(bmp, ox, oy, subW, subW, 0, 0, 256, 256);
                    bmp.close();
                    return canvas.toDataURL('image/png');
                  }
                  bmp.close();
                }
              }
              return null;
            };

            tryIndexedDbWithParent()
              .then((cachedUrl) => {
                if (cachedUrl) {
                  tile.onload = () => {
                    if (cachedUrl.startsWith('blob:')) URL.revokeObjectURL(cachedUrl);
                    done(undefined, tile);
                  };
                  tile.onerror = (err) => {
                    if (cachedUrl.startsWith('blob:')) URL.revokeObjectURL(cachedUrl);
                    done(err as unknown as Error, tile);
                  };
                  tile.src = cachedUrl;
                } else if (!isOffline) {
                  tile.onload = () => done(undefined, tile);
                  tile.onerror = (err) => done(err as unknown as Error, tile);
                  tile.src = `/api/v1/map-datasets/${ds.id}/tiles/${coords.z}/${coords.x}/${coords.y}${isVectorMvt ? '?preview=1' : ''}`;
                } else {
                  done(undefined, tile);
                }
              })
              .catch(() => done(undefined, tile));
            return tile;
          },
        });

        const layerInstance = new (OfflineMbtilesLayer as unknown as new (url: string, opts: L.TileLayerOptions) => L.TileLayer)(
          '',
          {
            minZoom: ds.coverage.minzoom ?? 0,
            maxZoom: 25,
            maxNativeZoom: ds.coverage.maxzoom ?? 22,
            opacity: layerOpacity,
            zIndex: layerZ,
            bounds,
          }
        );
        layerInstance.addTo(mbGroup);
      }

      // Active Vector Overlay (GeoJSON / converted TopoJSON / Shapefile / GPKG / KML / GPX / OSM)
      const gj = ds.geojson_data as GeoJSON.GeoJsonObject | undefined;
      if (gj && Object.keys(gj).length > 0 && (gj as { features?: unknown[] }).features?.length) {
        L.geoJSON(gj, {
          style: (feat) => {
            const neLayer = String(feat?.properties?._ne_layer || '');
            if (role === 'boundaries' || neLayer === 'countries') {
              return { color: '#F59E0B', weight: 1.8, opacity: layerOpacity, fillOpacity: 0.02, dashArray: neLayer === 'countries' ? '4 2' : undefined };
            }
            if (neLayer === 'coastlines') {
              return { color: '#38BDF8', weight: 1.4, opacity: layerOpacity };
            }
            if (role === 'admin' || neLayer === 'admin_boundaries') {
              return { color: '#C084FC', weight: 1.0, opacity: layerOpacity * 0.8, fillOpacity: 0, dashArray: '2 3' };
            }
            if (role === 'roads' || neLayer === 'roads' || neLayer === 'railroads') {
              const isRail = neLayer === 'railroads' || Boolean(feat?.properties?.railway);
              return { color: isRail ? '#E2E8F0' : '#FB923C', weight: isRail ? 1.3 : 1.6, opacity: layerOpacity, dashArray: isRail ? '3 3' : undefined };
            }
            if (role === 'buildings' || feat?.properties?.building) {
              return { color: '#CBD5E1', weight: 1.0, opacity: layerOpacity, fillColor: '#94A3B8', fillOpacity: 0.35 * layerOpacity };
            }
            if (neLayer === 'rivers') {
              return { color: '#0EA5E9', weight: 1.4, opacity: layerOpacity };
            }
            return {
              color: '#2563EB',
              weight: 2.2,
              opacity: layerOpacity,
              fillColor: '#3B82F6',
              fillOpacity: 0.16 * layerOpacity,
            };
          },
          pointToLayer: (feat, latlng) => {
            const label = feat.properties?.name || feat.properties?.NAME || feat.properties?.title || '';
            const marker = L.circleMarker(latlng, {
              radius: 4,
              color: '#FFFFFF',
              weight: 1.5,
              fillColor: role === 'labels' ? '#F59E0B' : '#38BDF8',
              fillOpacity: layerOpacity,
            });
            if (label) {
              marker.bindTooltip(String(label), {
                permanent: role === 'labels',
                direction: 'top',
                className: 'text-[10px] font-semibold',
              });
            }
            return marker;
          },
          onEachFeature: (feature, layer) => {
            const props = feature.properties || {};
            const label = props.name || props.NAME || props.title || ds.name;
            layer.bindPopup(`<div style="font-size:12px;"><strong>${label}</strong><br/><span style="color:#64748b">${ds.format.toUpperCase()} · ${role}</span></div>`);
          },
        }).addTo(vecGroup);
      }
    }
  }, [datasets, isOffline]);

  // Zoom to layer when requested
  useEffect(() => {
    if (!focusBounds || !mapRef.current) return;
    const [w, s, e, n] = focusBounds;
    if (w < e && s < n) {
      mapRef.current.fitBounds([[s, w], [n, e]], { padding: [36, 36] });
    }
    onClearFocusBounds();
  }, [focusBounds, onClearFocusBounds]);

  // Click handlers for Pick Coordinates, Distance Measure, and Custom Boundary Draw
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const handleClick = (e: L.LeafletMouseEvent) => {
      if (pickModeActive) {
        onPickedCoordinates({ lat: e.latlng.lat, lng: e.latlng.lng });
        onTogglePickMode(false);
        return;
      }
      if (extentDrawMode) {
        setDrawPoints((prev) => [...prev, e.latlng]);
        return;
      }
      if (measureMode) {
        setMeasurePoints((prev) => [...prev, e.latlng]);
      }
    };
    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [pickModeActive, measureMode, extentDrawMode, onPickedCoordinates, onTogglePickMode]);

  // Render company markers
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const c of filtered) {
      if (c.latitude == null || c.longitude == null) continue;
      const catColor = categories.find((x) => x.name === c.category)?.color || '#2563EB';
      const icon = L.divIcon({
        className: 'geocorp-pin',
        html: `<div style="width:28px;height:28px;border-radius:9999px;background:${catColor};border:2.5px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,.35);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:11px;font-family:Inter,sans-serif;">${c.name.slice(0, 1).toUpperCase()}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      const marker = L.marker([c.latitude, c.longitude], { icon });
      marker.bindTooltip(`${c.name} · ${c.city || c.category}`, { direction: 'top', offset: [0, -10] });
      marker.on('click', () => setSelected(c));
      marker.addTo(layer);
    }
  }, [filtered, categories]);

  // Render measurement polyline
  useEffect(() => {
    const layer = measureLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const pt of measurePoints) {
      L.circleMarker(pt, { radius: 5, color: '#2563EB', fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(layer);
    }
    if (measurePoints.length > 1) {
      L.polyline(measurePoints, { color: '#2563EB', weight: 3, dashArray: '6 4' }).addTo(layer);
    }
  }, [measurePoints]);

  // Render Custom Boundary Polygon draw layer
  useEffect(() => {
    const layer = drawLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const pt of drawPoints) {
      L.circleMarker(pt, { radius: 5, color: '#059669', fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(layer);
    }
    if (drawPoints.length >= 2) {
      L.polygon(drawPoints, { color: '#059669', weight: 2.5, fillColor: '#10B981', fillOpacity: 0.2 }).addTo(layer);
    }
  }, [drawPoints]);

  // Persistent outline of the active download extent (polygon if drawn/pasted, else bbox rectangle).
  // Hidden while a new draw is in progress so the live preview stays clean.
  useEffect(() => {
    const layer = outlineLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (extentDrawMode || !extentOutline) return;
    const { bounds, geojson } = extentOutline;
    if (geojson) {
      try {
        // Runtime accepts path style props; @types/leaflet's GeoJSONOptions omits them.
        const outlineStyle: L.PathOptions = {
          color: '#059669',
          weight: 2.5,
          dashArray: '8 6',
          fillColor: '#10B981',
          fillOpacity: 0.08,
          interactive: false,
        };
        L.geoJSON(geojson as unknown as Parameters<typeof L.geoJSON>[0], outlineStyle).addTo(layer);
        return;
      } catch {
        // invalid GeoJSON — fall through to the bounding rectangle
      }
    }
    if (bounds) {
      L.rectangle(
        [
          [bounds.south, bounds.west],
          [bounds.north, bounds.east],
        ],
        { color: '#059669', weight: 2, dashArray: '8 6', fill: false, interactive: false },
      ).addTo(layer);
    }
  }, [extentOutline, extentDrawMode]);

  const totalDistanceKm = useMemo(() => {
    let sum = 0;
    for (let i = 1; i < measurePoints.length; i++) {
      sum += haversineKm(measurePoints[i - 1], measurePoints[i]);
    }
    return sum;
  }, [measurePoints]);

  const flyToCompany = (c: Company) => {
    setSelected(c);
    if (c.latitude != null && c.longitude != null && mapRef.current) {
      mapRef.current.flyTo([c.latitude, c.longitude], 10, { duration: 0.8 });
    }
  };

  const getCurrentBounds = () => {
    const b = mapRef.current?.getBounds();
    if (!b) return { west: -10, south: 35, east: 30, north: 58 };
    const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));
    return {
      west: Number(clamp(b.getWest(), -180, 180).toFixed(7)),
      south: Number(clamp(b.getSouth(), -85.05112878, 85.05112878).toFixed(7)),
      east: Number(clamp(b.getEast(), -180, 180).toFixed(7)),
      north: Number(clamp(b.getNorth(), -85.05112878, 85.05112878).toFixed(7)),
    };
  };

  const finishBoundaryDraw = () => {
    if (drawPoints.length < 3) {
      onCompleteExtentDraw(getCurrentBounds(), null);
      setDrawPoints([]);
      return;
    }
    const lats = drawPoints.map((p) => p.lat);
    const lngs = drawPoints.map((p) => p.lng);
    const bounds = {
      west: Number(Math.min(...lngs).toFixed(7)),
      south: Number(Math.min(...lats).toFixed(7)),
      east: Number(Math.max(...lngs).toFixed(7)),
      north: Number(Math.max(...lats).toFixed(7)),
    };
    const ring = [...drawPoints.map((p) => [p.lng, p.lat]), [drawPoints[0].lng, drawPoints[0].lat]];
    const fc = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { name: 'Custom Extent Boundary' }, geometry: { type: 'Polygon', coordinates: [ring] } }],
    };
    setDrawPoints([]);
    onCompleteExtentDraw(bounds, fc);
  };

  return (
    <div className="relative h-[calc(100vh-8.5rem)] min-h-[540px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm bg-slate-100 dark:bg-slate-900">
      <div
        ref={containerRef}
        className={`w-full h-full ${pickModeActive || measureMode || extentDrawMode ? 'cursor-crosshair' : ''}`}
      />

      {pickModeActive && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-1000 flex items-center gap-3 px-4 py-2 rounded-full bg-blue-600 text-white shadow-xl text-xs font-semibold">
          <Crosshair className="w-4 h-4 animate-pulse" />
          Click anywhere on the map to place the company pin
          <button onClick={() => onTogglePickMode(false)} className="underline ml-1 cursor-pointer">Cancel</button>
        </div>
      )}

      {extentDrawMode && (
        <>
          {/* Drawing toolbar (top) — hint + Save */}
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-1000 flex flex-wrap items-center gap-2.5 px-4 py-2 rounded-full bg-emerald-700 text-white shadow-xl text-xs font-semibold">
            <Square className="w-4 h-4" />
            {t('extentDrawHint')} ({drawPoints.length} {t('extentDrawPts')})
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); finishBoundaryDraw(); }}
              title={lang === 'ar' ? 'حفظ التخطيط وتطبيقه على نموذج التنزيل وإظهاره على الخريطة' : 'Saves the layout, applies it to the download form and draws it on the map'}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white text-emerald-800 font-extrabold text-sm shadow-lg cursor-pointer hover:bg-emerald-50 active:scale-95 transition"
            >
              <Check className="w-4 h-4" /> {t('extentDrawSave')} ({drawPoints.length >= 3 ? t('extentDrawPolygon') : t('extentDrawViewport')})
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); setDrawPoints([]); onCancelExtentDraw(); }}
              className="underline cursor-pointer"
            >
              {t('extentDrawCancel')}
            </button>
          </div>

          {/* Second Save action (bottom-center) — always visible while drawing */}
          <div className="absolute bottom-12 left-1/2 -translate-x-1/2 z-1000 flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white/95 dark:bg-slate-900/95 border-2 border-emerald-500 shadow-2xl">
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300 font-mono-tabular">
              {t('extentDrawPts')}: {drawPoints.length}
            </span>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); finishBoundaryDraw(); }}
              title={lang === 'ar' ? 'حفظ التخطيط وتطبيقه على نموذج التنزيل وإظهاره على الخريطة' : 'Saves the layout, applies it to the download form and draws it on the map'}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-lg cursor-pointer active:scale-95 transition"
            >
              <Check className="w-4 h-4" /> {t('extentDrawSave')}
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); setDrawPoints([]); onCancelExtentDraw(); }}
              className="text-xs font-semibold text-slate-500 dark:text-slate-400 underline cursor-pointer"
            >
              {t('extentDrawCancel')}
            </button>
          </div>
        </>
      )}

      {!extentDrawMode && extentOutline && (
        <div className="absolute top-14 right-4 z-1000 flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/95 dark:bg-slate-900/95 border border-emerald-400 dark:border-emerald-700 shadow-lg text-[11px] font-semibold text-emerald-800 dark:text-emerald-200">
          <Square className="w-3.5 h-3.5" />
          {t('extentOutlineLabel')}
          <button onClick={onClearExtentOutline} className="underline cursor-pointer font-normal text-slate-500 dark:text-slate-400">
            {t('extentOutlineClear')}
          </button>
        </div>
      )}

      {/* Left Floating Filter & List Panel */}
      <div className="absolute top-3 left-3 z-1000 w-72 max-h-[calc(100%-1.5rem)] hidden md:flex flex-col bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg overflow-hidden">
        <div className="p-3 border-b border-slate-100 dark:border-slate-800 space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-2.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('mapSearchPlaceholder')}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 ps-8 pe-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px]"
            >
              <option value="ALL">{t('allCategories')}</option>
              {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px]"
            >
              <option value="ALL">{t('allStatuses')}</option>
              {statuses.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
            </select>
          </div>
        </div>
        <div className="px-3 py-1.5 text-[11px] font-medium text-slate-500 border-b border-slate-100 dark:border-slate-800 flex justify-between">
          <span>{filtered.length} pins · {datasets.filter((d) => d.is_active).length}</span>
          <button onClick={() => { mapRef.current?.setView([45, 12], 4); }} className="text-blue-600 hover:underline cursor-pointer">
            {t('resetView')}
          </button>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.map((c) => {
            const catColor = categories.find((x) => x.name === c.category)?.color || '#2563EB';
            return (
              <button
                key={c.id}
                onClick={() => flyToCompany(c)}
                className={`w-full text-left px-3 py-2.5 hover:bg-blue-50/60 dark:hover:bg-slate-800 transition flex items-start gap-2.5 cursor-pointer ${
                  selected?.id === c.id ? 'bg-blue-50 dark:bg-slate-800' : ''
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full mt-1 shrink-0" style={{ backgroundColor: catColor }} />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">{c.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{[c.city, c.country].filter(Boolean).join(', ')}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Top-Right GIS Toolbar: Google Maps / Satellite / Terrain / Layers Hub */}
      <div className="absolute top-3 right-3 z-1000 flex flex-wrap items-center justify-end gap-2 max-w-[calc(100%-1.5rem)]">
        <select
          aria-label="Select Base Map Layer"
          value={basemap}
          onChange={(e) => setBasemap(e.target.value as BasemapId)}
          className="h-8 px-2.5 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-sm cursor-pointer"
        >
          {BASEMAPS.map((b) => (
            <option key={b.id} value={b.id}>{lang === 'ar' ? b.labelAr : b.label}</option>
          ))}
        </select>

        <Button
          size="sm"
          variant="secondary"
          icon={<Globe className="w-3.5 h-3.5" />}
          onClick={() => {
            setBasemap('satellite_hybrid_terrain_bathymetry');
            mapRef.current?.fitBounds(
              [
                [26.0, -12.0],
                [60.0, 38.0],
              ],
              { padding: [24, 24] }
            );
          }}
        >
          {t('europeMedBtn')}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          icon={<Mountain className="w-3.5 h-3.5" />}
          onClick={() => {
            setBasemap('google_satellite');
            mapRef.current?.fitBounds(
              [
                [29.4533796, 34.2674994],
                [33.3356317, 35.8950234],
              ],
              { padding: [24, 24] }
            );
          }}
        >
          {t('israelBtn')}
        </Button>

        <Button
          size="sm"
          variant={layerStackOpen ? 'primary' : 'secondary'}
          icon={<Layers className="w-3.5 h-3.5" />}
          onClick={() => setLayerStackOpen((v) => !v)}
        >
          {t('layerStackBtn')} ({datasets.filter((d) => d.is_active).length}/{datasets.length})
        </Button>

        <Button
          size="sm"
          variant="primary"
          loading={downloadingComplete}
          icon={<Download className="w-3.5 h-3.5" />}
          onClick={async () => {
            setDownloadingComplete(true);
            try {
              const b = getCurrentBounds();
              await onDownloadCompleteMap({
                name: `GeoCorp_Map_${liveLat.toFixed(4)}_${liveLon.toFixed(4)}`,
                west: b.west,
                south: b.south,
                east: b.east,
                north: b.north,
                min_zoom: 0,
                max_zoom: Math.min(22, Math.max(12, Math.round(liveZoom))),
                tile_format: 'png',
                center_lat: liveLat,
                center_lon: liveLon,
              });
            } finally {
              setDownloadingComplete(false);
            }
          }}
        >
          {downloadingComplete ? t('downloadingCompleteMap') : t('downloadCompleteMapBtn')}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          loading={bundlingAll}
          icon={<Download className="w-3.5 h-3.5" />}
          onClick={async () => {
            setBundlingAll(true);
            try {
              const b = getCurrentBounds();
              const targetZ = Math.min(25, Math.max(18, Math.round(liveZoom)));
              await onDownloadFullBundle({
                name: `Site_${liveLat.toFixed(5)}_${liveLon.toFixed(5)}`,
                provider: isOffline ? 'geocorp_offline' : basemap,
                layer_content:
                  basemap.includes('terrain') || basemap.includes('topo') || basemap === 'aws_terrarium'
                    ? 'terrain'
                    : basemap === 'google_roadmap' || basemap === 'osm'
                      ? 'roadmap'
                      : basemap === 'google_hybrid'
                        ? 'hybrid'
                        : 'satellite',
                custom_tile_url: '',
                west: b.west,
                south: b.south,
                east: b.east,
                north: b.north,
                min_zoom: 0,
                max_zoom: targetZ,
                tile_format: 'png',
                center_lat: liveLat,
                center_lon: liveLon,
              });
            } finally {
              setBundlingAll(false);
            }
          }}
        >
          {bundlingAll ? t('bundlingAll') : t('downloadFullBundleBtn')}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          loading={capturingImg}
          icon={<Camera className="w-3.5 h-3.5" />}
          onClick={async () => {
            setCapturingImg(true);
            try {
              const targetZ = Math.min(25, Math.max(0, Math.round(liveZoom)));
              await onCaptureFullScaleImage({
                bounds: getCurrentBounds(),
                zoom: targetZ,
                provider: isOffline ? 'geocorp_offline' : basemap,
              });
            } finally {
              setCapturingImg(false);
            }
          }}
        >
          {t('fullScaleImageBtn')}
        </Button>

        <Button
          size="sm"
          variant="secondary"
          icon={<Layers className="w-3.5 h-3.5" />}
          onClick={() => onOpenLayersHub(getCurrentBounds())}
        >
          {t('mapLayersBtn')} ({datasets.length})
        </Button>

        <Button
          size="sm"
          variant={measureMode ? 'primary' : 'secondary'}
          icon={<Ruler className="w-3.5 h-3.5" />}
          onClick={() => {
            if (measureMode) {
              setMeasureMode(false);
              setMeasurePoints([]);
            } else {
              setMeasureMode(true);
              onTogglePickMode(false);
            }
          }}
        >
          {measureMode ? `${totalDistanceKm.toFixed(1)} km` : t('measure')}
        </Button>

        <Button
          size="sm"
          variant={pickModeActive ? 'primary' : 'secondary'}
          icon={<Crosshair className="w-3.5 h-3.5" />}
          onClick={() => onTogglePickMode(!pickModeActive)}
        >
          {t('pickPin')}
        </Button>

        <Button size="sm" variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={onOpenAddCompany}>
          {t('addCompany')}
        </Button>
      </div>

      {/* Bottom Inspection HUD: Live Zoom, 7-Decimal EPSG:4326 Coords, DEM Elevation/Slope/UTM, & Google Maps Quick Jump */}
      <div className="absolute bottom-3 left-3 md:left-80 z-1000 flex flex-col gap-1.5 px-3 py-2 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 shadow-lg text-xs max-w-[calc(100%-5rem)]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
            z: {liveZoom.toFixed(2)} · ~
            {(() => {
              const mpp = (156543.03392 * Math.cos((liveLat * Math.PI) / 180)) / Math.pow(2, liveZoom);
              const spanM = mpp * 520;
              return spanM >= 1000 ? `${(spanM / 1000).toFixed(2)} km` : `${Math.max(1, Math.round(spanM))} m`;
            })()}
          </span>
          <span
            className="font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300"
            title="EPSG:4326 WGS84 coordinates at 7 decimal places (~0.011 m numerical increment; ground accuracy depends on imagery/DEM source)"
          >
            {liveLat.toFixed(7)}, {liveLon.toFixed(7)} (EPSG:4326)
          </span>
          {terrainInfo && (
            <>
              <Badge tone="emerald">
                {t('demElev')}: {terrainInfo.elevation_m != null ? `${terrainInfo.elevation_m} m` : '—'}
              </Badge>
              <Badge tone="blue">
                {t('slopeLabel')}: {terrainInfo.slope_deg != null ? `${terrainInfo.slope_deg}° (${terrainInfo.slope_pct}%) · ${terrainInfo.aspect_cardinal}` : '—'}
              </Badge>
              <Badge tone="slate">
                {terrainInfo.utm_zone} ({terrainInfo.utm_epsg}) · {terrainInfo.ground_resolution_m_per_px} m/px
              </Badge>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const c = mapRef.current?.getCenter();
              if (c) mapRef.current?.setView(c, 21);
            }}
            className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold hover:bg-blue-100 cursor-pointer"
          >
            {t('inspect36mBtn')}
          </button>
          <button
            type="button"
            title={t('maxMagnificationTip')}
            onClick={() => {
              const c = mapRef.current?.getCenter();
              if (c) mapRef.current?.setView(c, 22);
            }}
            className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold hover:bg-indigo-100 cursor-pointer"
          >
            {t('maxMagnificationBtn')}
          </button>
          <span className="text-[10px] text-slate-500">
            {t('precisionHint')}
          </span>
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const mAt = jumpInput.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
              const mPair = jumpInput.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
              const m = mAt || mPair;
              if (m && mapRef.current) {
                const lat = Number(m[1]);
                const lng = Number(m[2]);
                setBasemap('google_satellite');
                mapRef.current.setView([lat, lng], 21);
              }
            }}
          >
            <input
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              placeholder={t('googleJumpPlaceholder')}
              className="w-40 sm:w-52 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-mono-tabular focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              className="px-2 py-0.5 rounded-md bg-slate-900 dark:bg-slate-700 text-white text-[11px] font-semibold cursor-pointer"
            >
              {t('goBtn')}
            </button>
          </form>
        </div>
      </div>

      {/* Independent Layer Stack Drawer (Visibility, Opacity, Rendering Order) */}
      {layerStackOpen && (
        <div className="absolute top-14 right-3 z-1000 w-80 max-h-[65vh] overflow-y-auto bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl p-3 space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-white">{t('layerStackTitle')}</div>
              <div className="text-[10px] text-slate-500">{t('layerStackSub')}</div>
            </div>
            <button onClick={() => setLayerStackOpen(false)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {datasets.length === 0 ? (
            <div className="text-xs text-slate-500 py-3 text-center">{t('noLayersYet')}</div>
          ) : (
            <div className="space-y-2">
              {[...datasets]
                .sort((a, b) => (b.coverage?.z_index ?? 300) - (a.coverage?.z_index ?? 300))
                .map((ds) => {
                  const op = typeof ds.coverage?.opacity === 'number' ? ds.coverage.opacity : 0.92;
                  const zi = ds.coverage?.z_index ?? 300;
                  return (
                    <div key={ds.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2 space-y-1.5 bg-slate-50/70 dark:bg-slate-800/40">
                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => onUpdateLayerSettings(ds.id, { is_active: !ds.is_active })}
                          className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
                        >
                          {ds.is_active ? <Eye className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                          <span className="text-xs font-semibold truncate text-slate-900 dark:text-white">{ds.name}</span>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            title="Bring forward (higher z-index)"
                            onClick={() => onUpdateLayerSettings(ds.id, { z_index: zi + 50 })}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title="Send backward (lower z-index)"
                            onClick={() => onUpdateLayerSettings(ds.id, { z_index: Math.max(0, zi - 50) })}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                        <span>{ds.coverage?.layer_role || ds.coverage?.layer_content || ds.format} · z:{zi}</span>
                        <span className="font-mono-tabular">{Math.round(op * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round(op * 100)}
                        onChange={(e) => onUpdateLayerSettings(ds.id, { opacity: Number(e.target.value) / 100 })}
                        className="w-full h-1.5 accent-blue-600 cursor-pointer"
                      />
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* Right Slide-Over Selected Company Card */}
      {selected && (
        <div className="absolute bottom-3 right-3 sm:top-14 sm:bottom-auto z-1000 w-[calc(100%-1.5rem)] sm:w-80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{selected.name}</h3>
              <div className="flex items-center gap-1.5 mt-1">
                <Badge dotColor={categories.find((x) => x.name === selected.category)?.color}>{selected.category}</Badge>
                <Badge tone={selected.status === 'Active' ? 'emerald' : 'amber'}>{selected.status}</Badge>
              </div>
            </div>
            <button onClick={() => setSelected(null)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1 border-t border-slate-100 dark:border-slate-800 pt-2.5">
            <div className="flex items-center gap-1.5 font-mono-tabular text-[11px] text-slate-500">
              <MapPin className="w-3.5 h-3.5 text-blue-600" />
              {selected.latitude?.toFixed(5)}, {selected.longitude?.toFixed(5)}
            </div>
            {selected.address && <div>{selected.address}</div>}
            <div>{[selected.city, selected.country].filter(Boolean).join(', ')}</div>
            {selected.contact_person && <div>{t('contactLabel')}: {selected.contact_person}</div>}
            {selected.telephone && <div>{t('phoneLabel')}: {selected.telephone}</div>}
            {selected.description && <p className="text-slate-500 pt-1">{selected.description}</p>}
          </div>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <Button size="sm" variant="danger" icon={<Trash2 className="w-3.5 h-3.5" />} onClick={() => { onDeleteCompany(selected.id); setSelected(null); }}>
              {t('delete')}
            </Button>
            <Button size="sm" variant="primary" icon={<Edit2 className="w-3.5 h-3.5" />} onClick={() => onEditCompany(selected)}>
              {t('editDetails')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
