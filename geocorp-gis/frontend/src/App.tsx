import { useEffect, useState, useCallback, useRef } from 'react';
import {
  LayoutDashboard, Map as MapIcon, Building2, FileSliders, RefreshCw,
  Database, Shield, Settings, LogOut, Menu, X, Plus, Sun, Moon, Wifi, WifiOff, Globe2, Layers, Languages
} from 'lucide-react';
import { apiFetch, ApiError } from './lib/api';
import { offlineStore } from './lib/offlineStore';
import { getT, type Lang } from './lib/i18n';
import { Button, Badge } from './components/ui/Primitives';
import { AddCompanyModal } from './components/AddCompanyModal';
import { DashboardPage } from './pages/DashboardPage';
import { MapPage } from './pages/MapPage';
import { MapLayersPage } from './pages/MapLayersPage';
import { CompaniesPage } from './pages/CompaniesPage';
import { FormBuilderPage } from './pages/FormBuilderPage';
import { SyncCentrePage } from './pages/SyncCentrePage';
import { DataHubPage, SecurityPage, SettingsPage } from './pages/WorkspaceModules';
import type {
  AuditLogItem, CategoryItem, Company, ConflictRecord, DownloadProgressInfo, FormDef, MapDataset, RoleDef,
  StatusItem, SyncOp, UserAccount, UserSession
} from './types';

const DEMO_ACCOUNTS = [
  { label: 'Org Admin (GeoCorp)', email: 'admin@geocorp.io', pass: 'admin123' },
  { label: 'Editor (GeoCorp)', email: 'editor@geocorp.io', pass: 'editor123' },
  { label: 'Viewer (GeoCorp)', email: 'viewer@geocorp.io', pass: 'viewer123' },
  { label: 'Metro Logistics Org', email: 'admin@metro.bg', pass: 'metro123' },
];

export function App() {
  const [session, setSession] = useState<UserSession | null>(() => {
    try {
      const saved = localStorage.getItem('geocorp_session');
      if (!saved) return null;
      const parsed = JSON.parse(saved) as UserSession;
      if (!parsed?.token) {
        localStorage.removeItem('geocorp_session');
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try { return (localStorage.getItem('geocorp_theme') as 'light' | 'dark') || 'light'; } catch { return 'light'; }
  });
  const [lang, setLang] = useState<Lang>(() => {
    try { return (localStorage.getItem('geocorp_lang') as Lang) || 'ar'; } catch { return 'ar'; }
  });
  const t = getT(lang);
  const [tab, setTab] = useState<string>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Auth form state
  const [loginEmail, setLoginEmail] = useState('admin@geocorp.io');
  const [loginPass, setLoginPass] = useState('admin123');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Domain state
  const [companies, setCompanies] = useState<Company[]>([]);
  const [forms, setForms] = useState<FormDef[]>([]);
  const [activeFormId, setActiveFormId] = useState<string | null>(null);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [statuses, setStatuses] = useState<StatusItem[]>([]);
  const [roles, setRoles] = useState<RoleDef[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [mapDatasets, setMapDatasets] = useState<MapDataset[]>([]);
  const [saveDir, setSaveDir] = useState<string>('/home/user/geocorp-gis/downloads');
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressInfo | null>(null);
  const [focusBounds, setFocusBounds] = useState<[number, number, number, number] | null>(null);
  const [extentDrawMode, setExtentDrawMode] = useState(false);
  const [capturedExtentBounds, setCapturedExtentBounds] = useState<{ west: number; south: number; east: number; north: number } | null>(null);
  const [capturedBoundaryGeoJson, setCapturedBoundaryGeoJson] = useState<Record<string, unknown> | null>(null);

  // Single source of truth for the persistent map outline: MapLayersPage pushes its
  // active extent/boundary here; MapPage renders it (rectangle or polygon).
  const handleExtentOutlineChange = useCallback(
    (bounds: { west: number; south: number; east: number; north: number } | null, geojson: Record<string, unknown> | null) => {
      setCapturedExtentBounds((prev) => (prev && bounds && JSON.stringify(prev) === JSON.stringify(bounds) ? prev : bounds));
      setCapturedBoundaryGeoJson((prev) => (JSON.stringify(prev) === JSON.stringify(geojson) ? prev : geojson));
    },
    [],
  );
  const clearExtentOutline = useCallback(() => {
    setCapturedExtentBounds(null);
    setCapturedBoundaryGeoJson(null);
  }, []);

  // Offline & Sync state
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [syncQueue, setSyncQueue] = useState<SyncOp[]>([]);
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Add/Edit Company modal + Map picker
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [pickModeActive, setPickModeActive] = useState(false);
  const [pickedCoords, setPickedCoords] = useState<{ lat: number; lng: number } | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3600);
  };

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try { localStorage.setItem('geocorp_theme', theme); } catch {}
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    try { localStorage.setItem('geocorp_lang', lang); } catch {}
  }, [lang]);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const cacheTilesForDataset = useCallback(async (ds: MapDataset, sess: UserSession): Promise<number> => {
    if (ds.format !== 'mbtiles' || !ds.coverage?.mbtiles_file) return 0;
    let offset = 0;
    const limit = 5000;
    let totalSaved = 0;
    while (true) {
      const pack = await apiFetch<{
        dataset_id: string;
        mime: string;
        tile_count: number;
        has_more?: boolean;
        tiles: { z: number; x: number; y: number; data_b64: string }[];
      }>(`/map-datasets/${ds.id}/tile-pack?offset=${offset}&limit=${limit}`, sess);
      if (pack.tiles.length > 0) {
        totalSaved += await offlineStore.cacheDatasetTiles(ds.id, pack.mime, pack.tiles);
      }
      if (!pack.has_more || pack.tiles.length === 0) break;
      offset += pack.tiles.length;
    }
    const counts = await offlineStore.getCachedTileCounts();
    const finalCount = counts[ds.id] || totalSaved;
    setMapDatasets((prev) => prev.map((d) => (d.id === ds.id ? { ...d, offline_cached_tiles: finalCount } : d)));
    return finalCount;
  }, []);

  const loadWorkspace = useCallback(async (sess: UserSession) => {
    const [q, tileCounts] = await Promise.all([offlineStore.getSyncQueue(), offlineStore.getCachedTileCounts()]);
    setSyncQueue(q);

    if (isOffline) {
      const [localCos, localForms, localDs] = await Promise.all([
        offlineStore.getCompanies(),
        offlineStore.getForms(),
        offlineStore.getMapDatasets(),
      ]);
      setCompanies(localCos);
      setForms(localForms);
      setMapDatasets(localDs.map((d) => ({ ...d, offline_cached_tiles: tileCounts[d.id] || 0 })));
      if (localForms[0]) setActiveFormId(localForms[0].id);
      return;
    }

    try {
      const [coRes, formRes, catRes, statRes, dsRes, saveRes, roleRes, userRes, auditRes, confRes] = await Promise.all([
        apiFetch<Company[]>('/companies', sess),
        apiFetch<FormDef[]>('/forms', sess),
        apiFetch<CategoryItem[]>('/categories', sess),
        apiFetch<StatusItem[]>('/statuses', sess),
        apiFetch<MapDataset[]>('/map-datasets', sess).catch(() => []),
        apiFetch<{ save_dir: string }>('/map-datasets/save-path', sess).catch(() => ({ save_dir: '/home/user/geocorp-gis/downloads' })),
        apiFetch<RoleDef[]>('/organizations/roles', sess).catch(() => []),
        apiFetch<UserAccount[]>('/organizations/users', sess).catch(() => []),
        apiFetch<AuditLogItem[]>('/audit-logs', sess).catch(() => []),
        apiFetch<ConflictRecord[]>('/sync/conflicts', sess).catch(() => []),
      ]);

      const enrichedDs = dsRes.map((d) => ({ ...d, offline_cached_tiles: tileCounts[d.id] || 0 }));
      setCompanies(coRes);
      setForms(formRes);
      if (formRes[0]) setActiveFormId((prev) => prev || formRes[0].id);
      setCategories(catRes);
      setStatuses(statRes);
      setMapDatasets(enrichedDs);
      if (saveRes?.save_dir) setSaveDir(saveRes.save_dir);
      setRoles(roleRes);
      setUsers(userRes);
      setAuditLogs(auditRes);
      setConflicts(confRes);

      await Promise.all([
        offlineStore.saveCompanies(coRes),
        offlineStore.saveForms(formRes),
        offlineStore.saveMapDatasets(enrichedDs),
      ]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        try { localStorage.removeItem('geocorp_session'); } catch {}
        setSession(null);
        return;
      }
      const [localCos, localForms, localDs] = await Promise.all([
        offlineStore.getCompanies(),
        offlineStore.getForms(),
        offlineStore.getMapDatasets(),
      ]);
      setCompanies(localCos);
      setForms(localForms);
      setMapDatasets(localDs.map((d) => ({ ...d, offline_cached_tiles: tileCounts[d.id] || 0 })));
    }
  }, [isOffline]);

  useEffect(() => {
    if (session) {
      loadWorkspace(session);
    }
  }, [session, loadWorkspace]);

  const handleLogin = async (email: string, password: string) => {
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await apiFetch<{
        token: string;
        user: { id: string; email: string; name: string };
        organizations: { id: string; name: string; slug: string; role?: string }[];
        permissions: string[];
      }>('/auth/login', null, {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      const sess: UserSession = {
        token: res.token,
        user: res.user,
        organizations: res.organizations,
        activeOrgId: res.organizations[0]?.id || '',
        permissions: res.permissions,
      };
      try { localStorage.setItem('geocorp_session', JSON.stringify(sess)); } catch {}
      setSession(sess);
      showToast(`Signed in as ${res.user.name}`);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await offlineStore.clearOnSignOut();
    localStorage.removeItem('geocorp_session');
    setSession(null);
    setCompanies([]);
    setForms([]);
  };

  const canEditSchema = Boolean(
    session?.permissions?.some((p) => ['forms.edit', 'forms.create'].includes(p))
  );

  const handleSaveCompany = async (payload: Partial<Company>, _mode: 'save' | 'another' | 'draft') => {
    if (!session) return;
    if (isOffline) {
      const localId = payload.id || `temp-${Date.now()}`;
      const record: Company = {
        id: localId,
        organization_id: session.activeOrgId,
        name: payload.name || '',
        category: payload.category || 'Other',
        status: payload.status || 'Active',
        registration_number: payload.registration_number || '',
        contact_person: payload.contact_person || '',
        telephone: payload.telephone || '',
        email: payload.email || '',
        website: payload.website || '',
        address: payload.address || '',
        city: payload.city || '',
        country: payload.country || '',
        description: payload.description || '',
        latitude: payload.latitude ?? null,
        longitude: payload.longitude ?? null,
        form_id: payload.form_id || null,
        form_version: payload.form_version || null,
        custom_fields_json: payload.custom_fields_json || {},
        version: payload.version || 1,
        is_archived: false,
        updated_at: new Date().toISOString(),
        _pendingSync: true,
      };
      await offlineStore.upsertCompany(record);
      const op: SyncOp = {
        operation_id: `op-${Date.now()}`,
        device_id: 'web-browser',
        entity_type: 'company',
        op_type: payload.id ? 'update' : 'create',
        entity_id: localId,
        base_version: payload.version || 1,
        payload: record as unknown as Record<string, unknown>,
        created_at: new Date().toISOString(),
      };
      await offlineStore.enqueueSyncOp(op);
      setCompanies((prev) => (payload.id ? prev.map((c) => (c.id === localId ? record : c)) : [record, ...prev]));
      setSyncQueue((prev) => [...prev, op]);
      showToast('Saved locally to IndexedDB & queued for sync');
      return;
    }

    if (payload.id) {
      const updated = await apiFetch<Company>(`/companies/${payload.id}`, session, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setCompanies((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      await offlineStore.upsertCompany(updated);
      showToast(`Updated ${updated.name}`);
    } else {
      const created = await apiFetch<Company>('/companies', session, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setCompanies((prev) => [created, ...prev]);
      await offlineStore.upsertCompany(created);
      showToast(`Created ${created.name}`);
    }
  };

  const handleDeleteCompany = async (id: string) => {
    if (!session) return;
    if (isOffline) {
      const op: SyncOp = {
        operation_id: `op-${Date.now()}`,
        device_id: 'web-browser',
        entity_type: 'company',
        op_type: 'delete',
        entity_id: id,
        base_version: 1,
        payload: {},
        created_at: new Date().toISOString(),
      };
      await offlineStore.enqueueSyncOp(op);
      setCompanies((prev) => prev.filter((c) => c.id !== id));
      setSyncQueue((prev) => [...prev, op]);
      showToast('Delete queued in IndexedDB');
      return;
    }
    await apiFetch(`/companies/${id}`, session, { method: 'DELETE' });
    setCompanies((prev) => prev.filter((c) => c.id !== id));
    showToast('Company archived');
  };

  const handleBulkDelete = async (ids: string[]) => {
    if (!session) return;
    if (!isOffline) {
      await apiFetch('/companies/bulk-archive', session, {
        method: 'POST',
        body: JSON.stringify(ids),
      });
      setCompanies((prev) => prev.filter((c) => !ids.includes(c.id)));
      showToast(`Archived ${ids.length} companies`);
      return;
    }
    for (const id of ids) await handleDeleteCompany(id);
  };

  const handleUpdateFormSchema = async (updatedForm: FormDef) => {
    if (!session) return;
    setForms((prev) => prev.map((f) => (f.id === updatedForm.id ? updatedForm : f)));
    await offlineStore.upsertForm(updatedForm);

    if (isOffline) {
      const op: SyncOp = {
        operation_id: `op-${Date.now()}`,
        device_id: 'web-browser',
        entity_type: 'form',
        op_type: 'update',
        entity_id: updatedForm.id,
        base_version: updatedForm.active_version || 1,
        payload: {
          name: updatedForm.name,
          draft_schema_json: updatedForm.draft_schema_json,
        },
        created_at: new Date().toISOString(),
      };
      await offlineStore.enqueueSyncOp(op);
      setSyncQueue((prev) => [...prev, op]);
      showToast('Form customization saved offline & queued');
      return;
    }

    const saved = await apiFetch<FormDef>(`/forms/${updatedForm.id}`, session, {
      method: 'PATCH',
      body: JSON.stringify({
        name: updatedForm.name,
        description: updatedForm.description,
        draft_schema_json: updatedForm.draft_schema_json,
      }),
    });
    setForms((prev) => prev.map((f) => (f.id === saved.id ? { ...updatedForm, ...saved } : f)));
    showToast('Form schema & options updated');
  };

  const handlePublishForm = async (formId: string, _notes: string) => {
    if (!session) return;
    const res = await apiFetch<{ version: number }>(`/forms/${formId}/publish`, session, {
      method: 'POST',
    });
    await loadWorkspace(session);
    showToast(`Published Form v${res.version}`);
  };

  const handleCreateForm = async (name: string) => {
    if (!session) return;
    const created = await apiFetch<FormDef>('/forms', session, {
      method: 'POST',
      body: JSON.stringify({ name, description: 'Custom organization schema' }),
    });
    setForms((prev) => [created, ...prev]);
    setActiveFormId(created.id);
    showToast(`Created form "${name}"`);
  };

  const handleSyncNow = async () => {
    if (!session || isOffline) return;
    setSyncing(true);
    try {
      const pushRes = await apiFetch<{
        results: { operation_id: string; status: string }[];
      }>('/sync/push', session, {
        method: 'POST',
        body: JSON.stringify({ operations: syncQueue }),
      });
      const doneIds = pushRes.results
        .filter((r) => ['applied', 'duplicate', 'conflict'].includes(r.status))
        .map((r) => r.operation_id);
      if (doneIds.length) {
        await offlineStore.clearSyncOps(doneIds);
      }
      setLastSyncAt(new Date().toISOString());
      await loadWorkspace(session);
      const conflictCnt = pushRes.results.filter((r) => r.status === 'conflict').length;
      showToast(`Sync complete (${doneIds.length} processed, ${conflictCnt} conflicts)`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async (format: 'csv' | 'json' | 'geojson') => {
    if (!session) return;
    const res = await fetch(`/api/v1/export?format=${format}`, {
      headers: {
        Authorization: `Bearer ${session.token}`,
        'X-Auth-Token': session.token,
        'X-Organization-Id': session.activeOrgId,
      },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `geocorp_companies.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${format.toUpperCase()}`);
  };

  const handleImportFile = async (file: File) => {
    if (!session) throw new Error('Not signed in');
    const fd = new FormData();
    fd.append('file', file);
    const up = await apiFetch<{ rows: Record<string, unknown>[] }>('/import/upload', session, {
      method: 'POST',
      body: fd,
    });
    const exec = await apiFetch<{ created: number; skipped: number }>('/import/execute', session, {
      method: 'POST',
      body: JSON.stringify({ rows: up.rows }),
    });
    await loadWorkspace(session);
    return { imported_count: exec.created, skipped_count: exec.skipped };
  };

  // Sign-In Gate
  if (!session) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 dark:bg-slate-950 p-4">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xl p-7 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-md">
                <Globe2 className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-slate-900 dark:text-white">{t('appName')}</h1>
                <p className="text-xs text-slate-500">{t('authSubtitle')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5 text-blue-600" />
              {lang === 'en' ? 'العربية' : 'English'}
            </button>
          </div>

          {authError && (
            <div className="px-3 py-2 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs">{authError}</div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleLogin(loginEmail, loginPass);
            }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-semibold mb-1">{t('email')}</label>
              <input
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">{t('password')}</label>
              <input
                type="password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" variant="primary" size="lg" loading={authBusy} className="w-full">
              {t('signInBtn')}
            </Button>
          </form>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{t('quickDemoRoles')}</div>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => handleLogin(acc.email, acc.pass)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-start text-xs transition cursor-pointer"
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{acc.label}</div>
                  <div className="text-[10px] text-slate-400 truncate">{acc.email}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const navItems = [
    { id: 'dashboard', label: t('navDashboard'), icon: LayoutDashboard },
    { id: 'map', label: t('navMap'), icon: MapIcon },
    { id: 'layers', label: `${t('navLayers')} (${mapDatasets.length})`, icon: Layers },
    { id: 'companies', label: t('navCompanies'), icon: Building2 },
    { id: 'forms', label: t('navForms'), icon: FileSliders },
    { id: 'sync', label: `${t('navSync')}${syncQueue.length ? ` (${syncQueue.length})` : ''}`, icon: RefreshCw },
    { id: 'data', label: t('navData'), icon: Database },
    { id: 'security', label: t('navSecurity'), icon: Shield },
    { id: 'settings', label: t('navSettings'), icon: Settings },
  ];

  const activeForm = forms.find((f) => f.id === activeFormId) || forms[0] || null;

  // Save a finished server-side file into the user's browser Downloads.
  const saveFileToBrowser = async (filename: string): Promise<boolean> => {
    if (!session || !filename) return false;
    try {
      const dlRes = await fetch(`/api/v1/map-datasets/download-saved-file?filename=${encodeURIComponent(filename)}`, {
        headers: {
          Authorization: `Bearer ${session.token}`,
          'X-Auth-Token': session.token,
          'X-Organization-Id': session.activeOrgId,
        },
      });
      if (!dlRes.ok) return false;
      const blob = await dlRes.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      return true;
    } catch {
      return false;
    }
  };

  // Page refresh wipes the progress banner even though the server job keeps
  // running — re-attach to any active/interrupted job on mount.
  const rehydrateRef = useRef(false);
  useEffect(() => {
    if (!session) {
      rehydrateRef.current = false;
      return;
    }
    if (rehydrateRef.current) return;
    rehydrateRef.current = true;
    let stopped = false;
    type JobState = {
      job_id: string;
      name?: string;
      status: string;
      save_path: string;
      total_tiles: number;
      completed_tiles: number;
      downloaded_bytes: number;
      percent: number;
      elapsed_seconds: number;
      eta_seconds: number | null;
      current_zoom: number;
      min_zoom: number;
      max_zoom: number;
      zoom_layers: { z: number; total: number; completed: number; status: 'pending' | 'downloading' | 'done' }[];
      error?: string | null;
      dataset?: MapDataset | null;
    };
    const toProgress = (j: JobState, status: DownloadProgressInfo['status']) => ({
      jobId: status === 'running' || status === 'paused' ? j.job_id : undefined,
      label: j.name || 'Download',
      savePath: j.save_path || '',
      percent: j.percent ?? 0,
      downloadedBytes: j.downloaded_bytes ?? 0,
      completedTiles: j.completed_tiles,
      totalTiles: j.total_tiles,
      currentZoom: j.current_zoom,
      minZoom: j.min_zoom,
      maxZoom: j.max_zoom,
      zoomLayers: j.zoom_layers,
      elapsedSeconds: j.elapsed_seconds ?? 0,
      etaSeconds: j.eta_seconds ?? null,
      status,
      error: j.error,
    });
    (async () => {
      try {
        const res = await apiFetch<{ jobs: JobState[] }>('/map-datasets/download-jobs', session);
        const live = res.jobs.find((j) => j.status === 'running' || j.status === 'paused');
        const interrupted = res.jobs.find((j) => j.status === 'interrupted');
        const job = live || interrupted;
        if (!job || stopped) return;
        if (!live) {
          setDownloadProgress(toProgress(job, 'failed'));
          return;
        }
        setDownloadProgress(toProgress(job, job.status === 'paused' ? 'paused' : 'running'));
        while (!stopped) {
          await new Promise((r) => setTimeout(r, 500));
          const j = await apiFetch<JobState>(`/map-datasets/download-jobs/${job.job_id}`, session);
          if (stopped) break;
          const status: DownloadProgressInfo['status'] =
            j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled' || j.status === 'paused'
              ? j.status
              : 'running';
          setDownloadProgress(toProgress(j, status));
          if (status !== 'running' && status !== 'paused') {
            if (status === 'completed') {
              try {
                const fresh = await apiFetch<MapDataset[]>('/map-datasets', session);
                setMapDatasets(fresh);
                await offlineStore.saveMapDatasets(fresh);
              } catch { /* keep the banner even if the refresh fails */ }
              const fname = (j.dataset?.coverage?.save_path || j.save_path || '').split(/[\\/]/).pop() || '';
              if (fname && (await saveFileToBrowser(fname))) {
                showToast(`Saved ${fname} to your browser Downloads`);
              }
            }
            break;
          }
        }
      } catch {
        /* no active jobs or offline — nothing to re-attach */
      }
    })();
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const activeOrg = session.organizations.find((o) => o.id === session.activeOrgId);

  const handleDownloadCompleteMap = async (payload: {
    name: string;
    west: number;
    south: number;
    east: number;
    north: number;
    min_zoom: number;
    max_zoom: number;
    tile_format: 'png' | 'jpg';
    custom_boundary?: Record<string, unknown> | null;
    center_lat?: number;
    center_lon?: number;
  }) => {
    if (!session) return null;
    const startMs = performance.now();
    setDownloadProgress({
      label: payload.name,
      savePath: saveDir,
      percent: 15,
      downloadedBytes: 0,
      elapsedSeconds: 0,
      etaSeconds: null,
      status: 'running',
    });
    try {
      const res = await apiFetch<{
        filename: string;
        save_path: string;
        size_bytes: number;
        download_url: string;
      }>('/map-datasets/download-complete-map', session, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const dlRes = await fetch(res.download_url, {
        headers: {
          Authorization: `Bearer ${session.token}`,
          'X-Auth-Token': session.token,
          'X-Organization-Id': session.activeOrgId,
        },
      });
      if (dlRes.ok) {
        const blob = await dlRes.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = res.filename;
        a.click();
        URL.revokeObjectURL(url);
      }
      const elapsed = Math.round((performance.now() - startMs) / 100) / 10;
      setDownloadProgress({
        label: res.filename,
        savePath: res.save_path,
        percent: 100,
        downloadedBytes: res.size_bytes,
        totalBytes: res.size_bytes,
        elapsedSeconds: elapsed,
        etaSeconds: 0,
        status: 'completed',
      });
      showToast(`${t('completeMapReady')}: ${res.filename}`);
      return { filename: res.filename, save_path: res.save_path, size_bytes: res.size_bytes };
    } catch (err) {
      setDownloadProgress({
        label: payload.name,
        savePath: saveDir,
        percent: 0,
        downloadedBytes: 0,
        elapsedSeconds: 0,
        etaSeconds: null,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Download failed',
      });
      throw err;
    }
  };

  const handleDownloadFullBundle = async (payload: {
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
    center_lat?: number;
    center_lon?: number;
  }) => {
    const started = await apiFetch<{
      job_id: string;
      save_path: string;
      bundle_filename: string;
      bundle_save_path: string;
      total_tiles: number;
      min_zoom: number;
      max_zoom: number;
      zoom_layers: { z: number; total: number; completed: number; status: 'pending' | 'downloading' | 'done' }[];
    }>('/map-datasets/download-full-bundle', session, {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    showToast(`Downloading Full Bundle (Images + Terrain + GIS Data + z${started.min_zoom}→z${started.max_zoom})...`);
    setDownloadProgress({
      label: `${payload.name} (Full Bundle)`,
      savePath: started.save_path,
      percent: 0,
      downloadedBytes: 0,
      completedTiles: 0,
      totalTiles: started.total_tiles,
      currentZoom: started.min_zoom,
      minZoom: started.min_zoom,
      maxZoom: started.max_zoom,
      zoomLayers: started.zoom_layers,
      elapsedSeconds: 0,
      etaSeconds: null,
      status: 'running',
    });

    let completedJob: {
      bundle_filename: string;
      bundle_save_path: string;
      dataset: MapDataset | null;
    } | null = null;

    while (true) {
      await new Promise((r) => setTimeout(r, 400));
      const job = await apiFetch<{
        status: 'running' | 'completed' | 'failed';
        save_path: string;
        bundle_filename: string;
        bundle_save_path: string;
        total_tiles: number;
        completed_tiles: number;
        downloaded_bytes: number;
        percent: number;
        elapsed_seconds: number;
        eta_seconds: number | null;
        current_zoom: number;
        min_zoom: number;
        max_zoom: number;
        zoom_layers: { z: number; total: number; completed: number; status: 'pending' | 'downloading' | 'done' }[];
        dataset: MapDataset | null;
        error: string | null;
      }>(`/map-datasets/download-jobs/${started.job_id}`, session);

      setDownloadProgress({
        label: `${payload.name} (Full Bundle)`,
        savePath: job.bundle_save_path || job.save_path,
        percent: job.percent,
        downloadedBytes: job.downloaded_bytes,
        completedTiles: job.completed_tiles,
        totalTiles: job.total_tiles,
        currentZoom: job.current_zoom,
        minZoom: job.min_zoom,
        maxZoom: job.max_zoom,
        zoomLayers: job.zoom_layers,
        elapsedSeconds: job.elapsed_seconds,
        etaSeconds: job.eta_seconds,
        status: job.status,
        error: job.error,
      });

      if (job.status === 'failed') {
        throw new Error(job.error || 'Full bundle download failed');
      }
      if (job.status === 'completed') {
        completedJob = job;
        break;
      }
    }

    const freshDatasets = await apiFetch<MapDataset[]>('/map-datasets', session);
    setMapDatasets(freshDatasets);
    await offlineStore.saveMapDatasets(freshDatasets);

    if (completedJob) {
      const dlRes = await fetch(
        `/api/v1/map-datasets/download-saved-file?filename=${encodeURIComponent(completedJob.bundle_filename)}`,
        {
          headers: {
            Authorization: `Bearer ${session.token}`,
            'X-Auth-Token': session.token,
            'X-Organization-Id': session.activeOrgId,
          },
        }
      );
      if (dlRes.ok) {
        const blob = await dlRes.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = completedJob.bundle_filename;
        a.click();
        URL.revokeObjectURL(url);
      }
      showToast(`Full Bundle Ready! Saved to ${completedJob.bundle_save_path}`);
      return { filename: completedJob.bundle_filename, save_path: completedJob.bundle_save_path };
    }
    return null;
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <aside
        className={`fixed inset-y-0 start-0 z-40 w-60 bg-white dark:bg-slate-900 border-e border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : lang === 'ar' ? 'translate-x-full' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <Globe2 className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold leading-none">{t('appName')}</div>
              <div className="text-[10px] text-slate-400 mt-0.5">{t('appTagline')}</div>
            </div>
          </div>
          <button onClick={() => setMobileNavOpen(false)} className="lg:hidden p-1 text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => { setTab(item.id); setMobileNavOpen(false); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70">
            <div className="text-xs font-semibold truncate">{session.user.name}</div>
            <div className="text-[11px] text-slate-500 truncate">{activeOrg?.role || 'Member'}</div>
          </div>
          <Button variant="ghost" size="sm" icon={<LogOut className="w-3.5 h-3.5" />} className="w-full justify-start" onClick={handleLogout}>
            {t('signOut')}
          </Button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button onClick={() => setMobileNavOpen(true)} className="lg:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
              <Menu className="w-5 h-5" />
            </button>
            <select
              value={session.activeOrgId}
              onChange={(e) => {
                const next = { ...session, activeOrgId: e.target.value };
                try { localStorage.setItem('geocorp_session', JSON.stringify(next)); } catch {}
                setSession(next);
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold"
            >
              {session.organizations.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button onClick={() => setIsOffline(!isOffline)} title="Toggle Online / Simulated Offline Mode" className="cursor-pointer">
              <Badge tone={isOffline ? 'amber' : 'emerald'}>
                {isOffline ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
                <span className="hidden sm:inline">{isOffline ? t('offline') : t('online')}</span>
                {syncQueue.length > 0 && ` · ${syncQueue.length} ${t('queued')}`}
              </Badge>
            </button>

            <button
              onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}
              title="Switch Language (English / العربية)"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5 text-blue-600" />
              <span>{lang === 'en' ? 'العربية' : 'EN'}</span>
            </button>

            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <Button
              size="sm"
              variant="primary"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => {
                setEditingCompany(null);
                setPickedCoords(null);
                setModalOpen(true);
              }}
            >
              <span className="hidden sm:inline">{t('addCompany')}</span>
              <span className="sm:hidden">{t('addShort')}</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {tab === 'dashboard' && (
            <DashboardPage
              t={t}
              companies={companies}
              categories={categories}
              forms={forms}
              syncQueue={syncQueue}
              isOffline={isOffline}
              onNavigate={setTab}
              onOpenAddCompany={() => { setEditingCompany(null); setPickedCoords(null); setModalOpen(true); }}
              onSyncNow={handleSyncNow}
              onExportCsv={() => handleExport('csv')}
            />
          )}

          {tab === 'map' && (
            <MapPage
              t={t}
              companies={companies}
              categories={categories}
              statuses={statuses}
              datasets={mapDatasets}
              isOffline={isOffline}
              focusBounds={focusBounds}
              onClearFocusBounds={() => setFocusBounds(null)}
              extentOutline={capturedExtentBounds ? { bounds: capturedExtentBounds, geojson: capturedBoundaryGeoJson } : null}
              onClearExtentOutline={clearExtentOutline}
              pickModeActive={pickModeActive}
              onTogglePickMode={setPickModeActive}
              onPickedCoordinates={(coords) => {
                setPickedCoords(coords);
                setModalOpen(true);
              }}
              extentDrawMode={extentDrawMode}
              onCancelExtentDraw={() => setExtentDrawMode(false)}
              onCompleteExtentDraw={(bounds, poly) => {
                setExtentDrawMode(false);
                setCapturedExtentBounds(bounds);
                setCapturedBoundaryGeoJson(poly);
                setTab('layers');
                showToast('Layout saved — extent applied to the download form and drawn on the map');
              }}
              onEditCompany={(c) => { setEditingCompany(c); setPickedCoords(null); setModalOpen(true); }}
              onDeleteCompany={handleDeleteCompany}
              onOpenAddCompany={() => { setEditingCompany(null); setPickedCoords(null); setModalOpen(true); }}
              onOpenLayersHub={(bounds) => {
                setCapturedExtentBounds(bounds);
                setTab('layers');
              }}
              onUpdateLayerSettings={async (datasetId, patch) => {
                if (!isOffline) {
                  await apiFetch(`/map-datasets/${datasetId}/layer-settings`, session, {
                    method: 'PATCH',
                    body: JSON.stringify(patch),
                  });
                }
                const next = mapDatasets.map((d) => {
                  if (d.id !== datasetId) return d;
                  return {
                    ...d,
                    is_active: patch.is_active ?? d.is_active,
                    coverage: {
                      ...d.coverage,
                      ...(patch.opacity !== undefined ? { opacity: patch.opacity } : {}),
                      ...(patch.z_index !== undefined ? { z_index: patch.z_index } : {}),
                    },
                  };
                });
                setMapDatasets(next);
                await offlineStore.saveMapDatasets(next);
              }}
              onFetchTerrainInfo={(lat, lon, zoom) =>
                apiFetch(`/map-datasets/terrain-info?lat=${lat}&lon=${lon}&zoom=${zoom}`, session)
              }
              onCaptureFullScaleImage={async ({ bounds, zoom, provider }) => {
                try {
                  const info = await apiFetch<{
                    filename: string;
                    save_path: string;
                    width: number;
                    height: number;
                    zoom: number;
                    format: string;
                    size_bytes: number;
                  }>('/map-datasets/export-stitched-image', session, {
                    method: 'POST',
                    body: JSON.stringify({
                      name: `Map_Capture_${provider}`,
                      provider,
                      west: bounds.west,
                      south: bounds.south,
                      east: bounds.east,
                      north: bounds.north,
                      zoom,
                      image_format: 'png',
                    }),
                  });
                  const dlRes = await fetch(`/api/v1/map-datasets/download-saved-file?filename=${encodeURIComponent(info.filename)}`, {
                    headers: {
                      Authorization: `Bearer ${session.token}`,
                      'X-Auth-Token': session.token,
                      'X-Organization-Id': session.activeOrgId,
                    },
                  });
                  if (dlRes.ok) {
                    const blob = await dlRes.blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = info.filename;
                    a.click();
                    URL.revokeObjectURL(url);
                  }
                  showToast(`Saved full-scale ${info.width}×${info.height}px image to ${info.save_path}`);
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Full-scale capture failed');
                }
              }}
              onDownloadFullBundle={handleDownloadFullBundle}
              onDownloadCompleteMap={handleDownloadCompleteMap}
              lang={lang}
            />
          )}

          {tab === 'layers' && (
            <MapLayersPage
              t={t}
              lang={lang}
              onDownloadCompleteMap={handleDownloadCompleteMap}
              datasets={mapDatasets}
              saveDir={saveDir}
              downloadProgress={downloadProgress}
              onUpdateSaveDir={async (dir) => {
                const res = await apiFetch<{ save_dir: string }>('/map-datasets/save-path', session, {
                  method: 'PUT',
                  body: JSON.stringify({ save_dir: dir }),
                });
                setSaveDir(res.save_dir);
                showToast(`Save path updated: ${res.save_dir}`);
              }}
              onDismissProgress={() => setDownloadProgress(null)}
              onPauseDownloadJob={async (jobId) => {
                await apiFetch(`/map-datasets/download-jobs/${jobId}/pause`, session, { method: 'POST' });
                setDownloadProgress((prev) => (prev ? { ...prev, status: 'paused' } : prev));
              }}
              onResumeDownloadJob={async (jobId) => {
                await apiFetch(`/map-datasets/download-jobs/${jobId}/resume`, session, { method: 'POST' });
                setDownloadProgress((prev) => (prev ? { ...prev, status: 'running' } : prev));
              }}
              onCancelDownloadJob={async (jobId) => {
                await apiFetch(`/map-datasets/download-jobs/${jobId}/cancel`, session, { method: 'POST' });
                setDownloadProgress((prev) => (prev ? { ...prev, status: 'cancelled' } : prev));
              }}
              currentMapBounds={capturedExtentBounds}
              customBoundaryGeoJson={capturedBoundaryGeoJson}
              onImportLayer={async (file, name, layerContent) => {
                const fd = new FormData();
                fd.append('file', file);
                fd.append('name', name);
                fd.append('layer_content', layerContent);
                const created = await apiFetch<MapDataset>('/map-datasets/import', session, {
                  method: 'POST',
                  body: fd,
                });
                const nextList = [created, ...mapDatasets];
                setMapDatasets(nextList);
                await offlineStore.saveMapDatasets(nextList);
                if (created.format === 'mbtiles') {
                  const cached = await cacheTilesForDataset(created, session);
                  created.offline_cached_tiles = cached;
                }
                showToast(`Imported & saved to ${created.coverage?.save_path || saveDir}`);
                return created;
              }}
              onDownloadExtent={async (payload) => {
                const started = await apiFetch<{
                  job_id: string;
                  save_path: string;
                  total_tiles: number;
                  min_zoom: number;
                  max_zoom: number;
                  zoom_layers: { z: number; total: number; completed: number; status: 'pending' | 'downloading' | 'done' }[];
                }>('/map-datasets/download-jobs', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                });

                setDownloadProgress({
                  jobId: started.job_id,
                  label: payload.name,
                  savePath: started.save_path,
                  percent: 0,
                  downloadedBytes: 0,
                  completedTiles: 0,
                  totalTiles: started.total_tiles,
                  currentZoom: started.min_zoom,
                  minZoom: started.min_zoom,
                  maxZoom: started.max_zoom,
                  zoomLayers: started.zoom_layers,
                  elapsedSeconds: 0,
                  etaSeconds: null,
                  status: 'running',
                });

                let finalDataset: MapDataset | null = null;
                while (true) {
                  await new Promise((r) => setTimeout(r, 350));
                  const job = await apiFetch<{
                    status: 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';
                    save_path: string;
                    total_tiles: number;
                    completed_tiles: number;
                    downloaded_bytes: number;
                    percent: number;
                    elapsed_seconds: number;
                    eta_seconds: number | null;
                    current_zoom: number;
                    min_zoom: number;
                    max_zoom: number;
                    zoom_layers: { z: number; total: number; completed: number; status: 'pending' | 'downloading' | 'done' }[];
                    dataset: MapDataset | null;
                    error: string | null;
                  }>(`/map-datasets/download-jobs/${started.job_id}`, session);

                  setDownloadProgress({
                    jobId: started.job_id,
                    label: payload.name,
                    savePath: job.save_path,
                    percent: job.percent,
                    downloadedBytes: job.downloaded_bytes,
                    completedTiles: job.completed_tiles,
                    totalTiles: job.total_tiles,
                    currentZoom: job.current_zoom,
                    minZoom: job.min_zoom,
                    maxZoom: job.max_zoom,
                    zoomLayers: job.zoom_layers,
                    elapsedSeconds: job.elapsed_seconds,
                    etaSeconds: job.eta_seconds,
                    status: job.status,
                    error: job.error,
                  });

                  if (job.status === 'failed' || job.status === 'cancelled') {
                    throw new Error(job.error || `Extent download ${job.status}`);
                  }
                  if (job.status === 'completed' && job.dataset) {
                    finalDataset = job.dataset;
                    break;
                  }
                }

                const freshDatasets = await apiFetch<MapDataset[]>('/map-datasets', session);
                setMapDatasets(freshDatasets);
                await offlineStore.saveMapDatasets(freshDatasets);
                if ((finalDataset.coverage?.tile_count ?? 0) <= 5000) {
                  const cached = await cacheTilesForDataset(finalDataset, session);
                  finalDataset.offline_cached_tiles = cached;
                }
                const missingNow = finalDataset.coverage?.missing_tiles ?? 0;
                const savedPath = finalDataset.coverage?.save_path || started.save_path;
                const savedName = savedPath.split(/[\\/]/).pop() || '';
                const alsoToBrowser = savedName ? await saveFileToBrowser(savedName) : false;
                showToast(
                  missingNow > 0
                    ? `Download finished with ${missingNow} missing tiles — run "Complete Missing Tiles" to fill the gaps. ${savedPath}${alsoToBrowser ? ' · and to your browser Downloads' : ''}`
                    : `Download complete! ${savedPath}${alsoToBrowser ? ' · and to your browser Downloads' : ''}`
                );
                return finalDataset;
              }}
              onGenerateHybridSuite={async (payload) => {
                const started = await apiFetch<{
                  job_id: string;
                  save_path: string;
                  total_tiles: number;
                  min_zoom: number;
                  max_zoom: number;
                }>('/map-datasets/generate-hybrid-suite', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                });
                setDownloadProgress({
                  jobId: started.job_id,
                  label: `${payload.name} (SATELLITE HYBRID – TERRAIN & BATHYMETRY)`,
                  savePath: started.save_path,
                  percent: 0,
                  downloadedBytes: 0,
                  completedTiles: 0,
                  totalTiles: started.total_tiles,
                  currentZoom: started.min_zoom,
                  minZoom: started.min_zoom,
                  maxZoom: started.max_zoom,
                  elapsedSeconds: 0,
                  etaSeconds: null,
                  status: 'running',
                });
                while (true) {
                  await new Promise((r) => setTimeout(r, 450));
                  const job = await apiFetch<{
                    status: 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';
                    save_path: string;
                    total_tiles: number;
                    completed_tiles: number;
                    downloaded_bytes: number;
                    percent: number;
                    elapsed_seconds: number;
                    eta_seconds: number | null;
                    current_zoom: number;
                    min_zoom: number;
                    max_zoom: number;
                    datasets?: MapDataset[];
                    error: string | null;
                  }>(`/map-datasets/download-jobs/${started.job_id}`, session);
                  setDownloadProgress({
                    jobId: started.job_id,
                    label: `${payload.name} (SATELLITE HYBRID – TERRAIN & BATHYMETRY)`,
                    savePath: job.save_path,
                    percent: job.percent,
                    downloadedBytes: job.downloaded_bytes,
                    completedTiles: job.completed_tiles,
                    totalTiles: job.total_tiles,
                    currentZoom: job.current_zoom,
                    minZoom: job.min_zoom,
                    maxZoom: job.max_zoom,
                    elapsedSeconds: job.elapsed_seconds,
                    etaSeconds: job.eta_seconds,
                    status: job.status,
                    error: job.error,
                  });
                  if (job.status === 'failed' || job.status === 'cancelled') {
                    throw new Error(job.error || `Suite generation ${job.status}`);
                  }
                  if (job.status === 'completed') {
                    const freshDatasets = await apiFetch<MapDataset[]>('/map-datasets', session);
                    setMapDatasets(freshDatasets);
                    await offlineStore.saveMapDatasets(freshDatasets);
                    for (const ds of job.datasets || []) {
                      if (ds.format === 'mbtiles' && (ds.coverage?.tile_count ?? 0) <= 5000) {
                        await cacheTilesForDataset(ds, session).catch(() => {});
                      }
                    }
                    const suiteMissing = (job.datasets || []).reduce((n, d) => n + (d.coverage?.missing_tiles ?? 0), 0);
                    showToast(
                      suiteMissing > 0
                        ? `Hybrid Suite generated (${(job.datasets || []).length} layers) with ${suiteMissing} missing tiles — run "Complete Missing Tiles" to fill the gaps. Saved in ${job.save_path}`
                        : `Hybrid Suite generated (${(job.datasets || []).length} layers) in ${job.save_path}`
                    );
                    break;
                  }
                }
              }}
              onEstimateExtent={(payload) =>
                apiFetch('/map-datasets/extent-estimate', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                })
              }
              onProbeMaxZoom={(payload) =>
                apiFetch('/map-datasets/probe-max-zoom', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                })
              }
              onProbeAllLayers={(payload) =>
                apiFetch('/map-datasets/probe-all-layers', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                })
              }
              onLookupPlace={(query) =>
                apiFetch('/map-datasets/lookup-place', session, {
                  method: 'POST',
                  body: JSON.stringify({ query }),
                })
              }
              onLookupPlaces={(queries) =>
                apiFetch('/map-datasets/lookup-places', session, {
                  method: 'POST',
                  body: JSON.stringify({ queries }),
                })
              }
              onSearchCopernicus={(payload) =>
                apiFetch('/map-datasets/providers/copernicus/search', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                })
              }
              onSearchOpenAerialMap={(payload) =>
                apiFetch('/map-datasets/providers/openaerialmap/search', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                })
              }
              onSearchGeofabrik={(q) =>
                apiFetch(`/map-datasets/providers/geofabrik/search?query=${encodeURIComponent(q)}`, session)
              }
              onExportTopoJson={async (ds) => {
                const res = await fetch(`/api/v1/map-datasets/${ds.id}/export-topojson`, {
                  headers: {
                    Authorization: `Bearer ${session.token}`,
                    'X-Auth-Token': session.token,
                    'X-Organization-Id': session.activeOrgId,
                  },
                });
                if (!res.ok) throw new Error('TopoJSON export failed');
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${ds.name}.topojson`;
                a.click();
                URL.revokeObjectURL(url);
                showToast(`Exported ${ds.name}.topojson`);
              }}
              onCountryPlan={(payload) =>
                apiFetch('/map-datasets/country-plan', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                })
              }
              onExportStitchedImage={async (payload) => {
                const info = await apiFetch<{
                  filename: string;
                  save_path: string;
                  width: number;
                  height: number;
                  zoom: number;
                  format: string;
                  size_bytes: number;
                }>('/map-datasets/export-stitched-image', session, {
                  method: 'POST',
                  body: JSON.stringify(payload),
                });
                const dlRes = await fetch(`/api/v1/map-datasets/download-saved-file?filename=${encodeURIComponent(info.filename)}`, {
                  headers: {
                    Authorization: `Bearer ${session.token}`,
                    'X-Auth-Token': session.token,
                    'X-Organization-Id': session.activeOrgId,
                  },
                });
                if (dlRes.ok) {
                  const blob = await dlRes.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = info.filename;
                  a.click();
                  URL.revokeObjectURL(url);
                }
                showToast(`Full-scale ${info.width}×${info.height}px image saved to ${info.save_path}`);
                return info;
              }}
              onDownloadFullBundle={handleDownloadFullBundle}
              onToggleDataset={async (id, isActive) => {
                if (!isOffline) {
                  await apiFetch(`/map-datasets/${id}?is_active=${isActive}`, session, { method: 'PATCH' });
                }
                const next = mapDatasets.map((d) => (d.id === id ? { ...d, is_active: isActive } : d));
                setMapDatasets(next);
                await offlineStore.saveMapDatasets(next);
              }}
              onDeleteDataset={async (id) => {
                await apiFetch(`/map-datasets/${id}`, session, { method: 'DELETE' });
                await offlineStore.clearDatasetTiles(id);
                const next = mapDatasets.filter((d) => d.id !== id);
                setMapDatasets(next);
                await offlineStore.saveMapDatasets(next);
                showToast('Map layer & offline cache deleted');
              }}
              onDownloadDatasetFile={async (ds) => {
                const startMs = performance.now();
                const targetPath = ds.coverage?.save_path || `${saveDir}/${ds.name}.${ds.format === 'mbtiles' ? 'mbtiles' : 'geojson'}`;
                const res = await fetch(`/api/v1/map-datasets/${ds.id}/download`, {
                  headers: {
                    Authorization: `Bearer ${session.token}`,
                    'X-Auth-Token': session.token,
                    'X-Organization-Id': session.activeOrgId,
                  },
                });
                if (!res.ok) {
                  throw new Error(`Download failed (${res.status})`);
                }
                const serverSavePath = res.headers.get('X-Save-Path') || targetPath;
                const totalHeader = Number(res.headers.get('Content-Length') || 0);
                const totalBytes = totalHeader > 0 ? totalHeader : ds.size_bytes || null;

                setDownloadProgress({
                  label: ds.name,
                  savePath: serverSavePath,
                  percent: 0,
                  downloadedBytes: 0,
                  totalBytes,
                  elapsedSeconds: 0,
                  etaSeconds: null,
                  status: 'running',
                });

                const chunks: Uint8Array[] = [];
                let loaded = 0;
                const reader = res.body?.getReader();
                if (reader) {
                  while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (value) {
                      chunks.push(value);
                      loaded += value.byteLength;
                      const elapsed = Math.max(0.05, (performance.now() - startMs) / 1000);
                      const speed = loaded / elapsed;
                      const eta = totalBytes && speed > 0 ? Math.max(0, (totalBytes - loaded) / speed) : null;
                      const pct = totalBytes ? Math.min(100, (loaded / totalBytes) * 100) : 50;
                      setDownloadProgress({
                        label: ds.name,
                        savePath: serverSavePath,
                        percent: pct,
                        downloadedBytes: loaded,
                        totalBytes,
                        elapsedSeconds: elapsed,
                        etaSeconds: eta,
                        status: 'running',
                      });
                    }
                  }
                } else {
                  const ab = await res.arrayBuffer();
                  chunks.push(new Uint8Array(ab));
                  loaded = ab.byteLength;
                }

                const blob = new Blob(chunks as BlobPart[]);
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = ds.format === 'mbtiles' ? `${ds.name}.mbtiles` : `${ds.name}.geojson`;
                a.click();
                URL.revokeObjectURL(url);

                const totalElapsed = (performance.now() - startMs) / 1000;
                setDownloadProgress({
                  label: ds.name,
                  savePath: serverSavePath,
                  percent: 100,
                  downloadedBytes: loaded,
                  totalBytes: loaded,
                  elapsedSeconds: totalElapsed,
                  etaSeconds: 0,
                  status: 'completed',
                });
                showToast(`Download complete! Saved at ${serverSavePath}`);
              }}
              onCacheOffline={async (ds) => {
                const cnt = await cacheTilesForDataset(ds, session);
                showToast(`Stored ${cnt} tiles in IndexedDB for offline use`);
              }}
              onClearOfflineCache={async (ds) => {
                await offlineStore.clearDatasetTiles(ds.id);
                setMapDatasets((p) => p.map((d) => (d.id === ds.id ? { ...d, offline_cached_tiles: 0 } : d)));
                showToast(`Cleared browser offline tile cache for "${ds.name}"`);
              }}
              onCompleteMbtiles={async (ds) => {
                type RepairReport = {
                  expected: number;
                  present_before: number;
                  missing_before: number;
                  filled: number;
                  still_missing: number;
                  tile_count: number;
                };
                const started = await apiFetch<{
                  job_id: string;
                  status: 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';
                  total_tiles: number;
                  save_path: string;
                  repair_report?: RepairReport;
                }>('/map-datasets/complete-mbtiles', session, {
                  method: 'POST',
                  body: JSON.stringify({ dataset_id: ds.id }),
                });

                setDownloadProgress({
                  jobId: started.job_id,
                  label: `${ds.name} — Complete Missing Tiles`,
                  savePath: started.save_path,
                  percent: 0,
                  downloadedBytes: 0,
                  completedTiles: 0,
                  totalTiles: started.total_tiles,
                  currentZoom: ds.coverage?.minzoom,
                  minZoom: ds.coverage?.minzoom,
                  maxZoom: ds.coverage?.maxzoom,
                  elapsedSeconds: 0,
                  etaSeconds: null,
                  status: 'running',
                });

                let report = started.repair_report;
                while (true) {
                  await new Promise((r) => setTimeout(r, 350));
                  const job = await apiFetch<{
                    status: 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';
                    percent: number;
                    downloaded_bytes: number;
                    completed_tiles: number;
                    total_tiles: number;
                    elapsed_seconds: number;
                    eta_seconds: number | null;
                    error: string | null;
                    repair_report?: RepairReport;
                  }>(`/map-datasets/download-jobs/${started.job_id}`, session);
                  setDownloadProgress((prev) =>
                    prev
                      ? {
                          ...prev,
                          percent: job.percent,
                          downloadedBytes: job.downloaded_bytes,
                          completedTiles: job.completed_tiles,
                          totalTiles: job.total_tiles,
                          elapsedSeconds: job.elapsed_seconds,
                          etaSeconds: job.eta_seconds,
                          status: job.status,
                          error: job.error,
                        }
                      : prev
                  );
                  if (job.status === 'failed' || job.status === 'cancelled') {
                    setDownloadProgress(null);
                    throw new Error(job.error || `Tile completion ${job.status}`);
                  }
                  if (job.status === 'completed') {
                    report = job.repair_report ?? report;
                    break;
                  }
                }

                const fresh = await apiFetch<MapDataset[]>('/map-datasets', session);
                setMapDatasets(fresh);
                await offlineStore.saveMapDatasets(fresh);
                setDownloadProgress(null);
                const r = report;
                if (r) {
                  showToast(
                    r.missing_before === 0
                      ? `"${ds.name}" is already complete — ${r.tile_count} tiles verified`
                      : `Filled ${r.filled} of ${r.missing_before} missing tiles — ${r.still_missing} still missing (${r.tile_count} total tiles)`
                  );
                  return r;
                }
                return { expected: 0, present_before: 0, missing_before: 0, filled: 0, still_missing: 0, tile_count: 0 };
              }}
              onZoomToLayer={(ds) => {
                if (ds.coverage?.bounds && ds.coverage.bounds.length === 4) {
                  setFocusBounds(ds.coverage.bounds as [number, number, number, number]);
                }
                setTab('map');
              }}
              onPickExtentOnMap={() => {
                setExtentDrawMode(true);
                setTab('map');
                showToast('Click vertices on the map to draw boundary, or click Use Extent');
              }}
              onExtentOutlineChange={handleExtentOutlineChange}
            />
          )}

          {tab === 'companies' && (
            <CompaniesPage
              t={t}
              companies={companies}
              categories={categories}
              statuses={statuses}
              onOpenAdd={() => { setEditingCompany(null); setPickedCoords(null); setModalOpen(true); }}
              onEdit={(c) => { setEditingCompany(c); setPickedCoords(null); setModalOpen(true); }}
              onDelete={handleDeleteCompany}
              onBulkDelete={handleBulkDelete}
              onExportCsv={() => handleExport('csv')}
            />
          )}

          {tab === 'forms' && (
            <FormBuilderPage
              t={t}
              forms={forms}
              activeFormId={activeFormId}
              onSelectForm={setActiveFormId}
              onSaveDraft={handleUpdateFormSchema}
              onPublishForm={handlePublishForm}
              onCreateForm={handleCreateForm}
            />
          )}

          {tab === 'sync' && (
            <SyncCentrePage
              t={t}
              isOffline={isOffline}
              onToggleOffline={() => setIsOffline(!isOffline)}
              syncQueue={syncQueue}
              conflicts={conflicts}
              lastSyncAt={lastSyncAt}
              syncing={syncing}
              onSyncNow={handleSyncNow}
              onResolveConflict={async (id, strategy) => {
                await apiFetch(`/sync/conflicts/${id}/resolve`, session, {
                  method: 'POST',
                  body: JSON.stringify({ resolution: strategy }),
                });
                await loadWorkspace(session);
                showToast('Conflict resolved');
              }}
              onDiscardOp={async (opId) => {
                await offlineStore.clearSyncOps([opId]);
                setSyncQueue((p) => p.filter((x) => x.operation_id !== opId));
              }}
            />
          )}

          {tab === 'data' && <DataHubPage t={t} onExport={handleExport} onImportFile={handleImportFile} />}

          {tab === 'security' && <SecurityPage t={t} roles={roles} users={users} auditLogs={auditLogs} />}

          {tab === 'settings' && (
            <SettingsPage
              t={t}
              lang={lang}
              onChangeLang={setLang}
              theme={theme}
              onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              categories={categories}
              statuses={statuses}
              onAddCategory={async (name, color) => {
                const c = await apiFetch<CategoryItem>('/categories', session, {
                  method: 'POST',
                  body: JSON.stringify({ name, color }),
                });
                setCategories((p) => [...p, c]);
                showToast(`Category "${name}" added`);
              }}
              onCreateBackup={async () => {
                const res = await apiFetch<{ id: string; name: string; manifest: Record<string, unknown> }>('/backup', session, { method: 'POST' });
                const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${res.name}.json`;
                a.click();
                URL.revokeObjectURL(url);
                showToast('Backup archive created & downloaded');
              }}
            />
          )}
        </main>
      </div>

      {modalOpen && (
        <AddCompanyModal
          t={t}
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          initialCompany={editingCompany}
          initialCoords={pickedCoords}
          categories={categories}
          statuses={statuses}
          activeForm={activeForm}
          canEditSchema={canEditSchema}
          onSaveCompany={handleSaveCompany}
          onUpdateFormSchema={handleUpdateFormSchema}
          onRequestPickOnMap={() => {
            setModalOpen(false);
            setTab('map');
            setPickModeActive(true);
            showToast('Click anywhere on the map to select coordinates');
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-70 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
