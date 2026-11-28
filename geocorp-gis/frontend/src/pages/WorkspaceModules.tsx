import React, { useState } from 'react';
import { Upload, Download, ShieldCheck, History, Archive, Sun, Moon, Plus, Languages } from 'lucide-react';
import { Button, Card, Badge } from '../components/ui/Primitives';
import type { Lang, TranslationKey } from '../lib/i18n';
import type { AuditLogItem, CategoryItem, RoleDef, StatusItem, UserAccount } from '../types';

interface DataHubProps {
  t: (k: TranslationKey) => string;
  onExport: (format: 'csv' | 'json' | 'geojson') => void;
  onImportFile: (file: File) => Promise<{ imported_count: number; skipped_count: number }>;
}

export const DataHubPage: React.FC<DataHubProps> = ({ t, onExport, onImportFile }) => {
  const [resultMsg, setResultMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const res = await onImportFile(file);
      setResultMsg(`Imported ${res.imported_count} companies (${res.skipped_count} skipped).`);
    } catch (err) {
      setResultMsg(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">{t('dataHubTitle')}</h1>
        <p className="text-sm text-slate-500">{t('dataHubSubtitle')}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card title={t('exportSpatialCard')} subtitle={t('exportSpatialSub')}>
          <div className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Button variant="secondary" icon={<Download className="w-4 h-4" />} onClick={() => onExport('csv')}>
              {t('exportCsv')}
            </Button>
            <Button variant="secondary" icon={<Download className="w-4 h-4" />} onClick={() => onExport('json')}>
              {t('exportJson')}
            </Button>
            <Button variant="primary" icon={<Download className="w-4 h-4" />} onClick={() => onExport('geojson')}>
              {t('exportGeoJson')}
            </Button>
          </div>
        </Card>

        <Card title={t('importCompaniesCard')} subtitle={t('importCompaniesSub')}>
          <div className="p-5 space-y-3">
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 hover:border-blue-500 transition cursor-pointer">
              <Upload className="w-6 h-6 text-blue-600 mb-2" />
              <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                {busy ? 'Importing records...' : 'Click to choose CSV or JSON file'}
              </span>
              <span className="text-xs text-slate-400 mt-1">Supports name, category, status, city, country, latitude, longitude</span>
              <input type="file" accept=".csv,.json" onChange={handleFile} className="hidden" />
            </label>
            {resultMsg && (
              <div className="px-3 py-2 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-xs font-medium text-blue-700 dark:text-blue-300">
                {resultMsg}
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};

interface SecurityProps {
  t: (k: TranslationKey) => string;
  roles: RoleDef[];
  users: UserAccount[];
  auditLogs: AuditLogItem[];
}

export const SecurityPage: React.FC<SecurityProps> = ({ t, roles, users, auditLogs }) => {
  const [subTab, setSubTab] = useState<'roles' | 'users' | 'audit'>('roles');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">{t('securityTitle')}</h1>
          <p className="text-sm text-slate-500">{t('securitySubtitle')}</p>
        </div>
        <div className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
          {(['roles', 'users', 'audit'] as const).map((tabId) => (
            <button
              key={tabId}
              onClick={() => setSubTab(tabId)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                subTab === tabId ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs' : 'text-slate-500'
              }`}
            >
              {tabId === 'roles' ? t('rbacMatrixTab') : tabId === 'users' ? `${t('usersTab')} (${users.length})` : `${t('auditTab')} (${auditLogs.length})`}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'roles' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {roles.map((r) => (
            <Card key={r.id} className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-600" />
                  <h3 className="text-sm font-bold">{r.name}</h3>
                </div>
                <Badge tone="blue">{r.permissions.length} perms</Badge>
              </div>
              <p className="text-xs text-slate-500">{r.description}</p>
              <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
                {r.permissions.map((p) => (
                  <span key={p} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono-tabular text-slate-600 dark:text-slate-300">
                    {p}
                  </span>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      {subTab === 'users' && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
                  <th className="py-3 px-4">Name</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-4 font-medium">{u.name}</td>
                    <td className="py-3 px-4 font-mono-tabular text-xs">{u.email}</td>
                    <td className="py-3 px-4"><Badge tone="blue">{u.role_name || u.role_id}</Badge></td>
                    <td className="py-3 px-4"><Badge tone={u.is_active ? 'emerald' : 'slate'}>{u.is_active ? 'Active' : 'Disabled'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {subTab === 'audit' && (
        <Card>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[520px] overflow-y-auto">
            {auditLogs.map((a) => (
              <div key={a.id} className="px-5 py-3 flex items-center justify-between gap-4 text-xs">
                <div className="flex items-center gap-3">
                  <History className="w-4 h-4 text-slate-400 shrink-0" />
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">{a.action}</span>
                    <span className="text-slate-500"> on {a.entity_type} ({a.entity_id || '—'})</span>
                    <div className="text-slate-400 mt-0.5">{a.actor_email || 'system'}</div>
                  </div>
                </div>
                <span className="font-mono-tabular text-slate-400 shrink-0">{new Date(a.created_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
};

interface SettingsProps {
  t: (k: TranslationKey) => string;
  lang: Lang;
  onChangeLang: (l: Lang) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  categories: CategoryItem[];
  statuses: StatusItem[];
  onAddCategory: (name: string, color: string) => Promise<void>;
  onCreateBackup: () => Promise<void>;
}

export const SettingsPage: React.FC<SettingsProps> = ({
  t,
  lang,
  onChangeLang,
  theme,
  onToggleTheme,
  categories,
  statuses,
  onAddCategory,
  onCreateBackup,
}) => {
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState('#2563EB');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">{t('settingsTitle')}</h1>
        <p className="text-sm text-slate-500">{t('settingsSubtitle')}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card title={t('languageTitle')} subtitle={t('languageSub')}>
          <div className="p-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Languages className="w-4 h-4 text-blue-600" />
              <span>{lang === 'ar' ? 'العربية (RTL)' : 'English (LTR)'}</span>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant={lang === 'en' ? 'primary' : 'secondary'} onClick={() => onChangeLang('en')}>
                English
              </Button>
              <Button size="sm" variant={lang === 'ar' ? 'primary' : 'secondary'} onClick={() => onChangeLang('ar')}>
                العربية
              </Button>
            </div>
          </div>
        </Card>

        <Card title={t('appearanceTitle')} subtitle={t('appearanceSub')}>
          <div className="p-5 flex items-center justify-between">
            <div className="text-sm font-medium">{t('activeThemeLabel')}: <span className="font-bold">{theme === 'dark' ? t('darkLabel') : t('lightLabel')}</span></div>
            <Button variant="secondary" icon={theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />} onClick={onToggleTheme}>
              {theme === 'dark' ? t('lightLabel') : t('darkLabel')}
            </Button>
          </div>
        </Card>

        <Card title={t('backupTitle')} subtitle={t('backupSub')}>
          <div className="p-5 flex items-center justify-between">
            <div className="text-xs text-slate-500">JSON</div>
            <Button variant="primary" icon={<Archive className="w-4 h-4" />} onClick={onCreateBackup}>
              {t('downloadBackup')}
            </Button>
          </div>
        </Card>

        <Card title={t('categoriesColorsTitle')} subtitle={t('categoriesColorsSub')}>
          <div className="p-5 space-y-3">
            <div className="flex gap-2">
              <input
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="..."
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
              />
              <input type="color" value={catColor} onChange={(e) => setCatColor(e.target.value)} className="h-9 w-10 rounded cursor-pointer" />
              <Button
                variant="primary"
                icon={<Plus className="w-4 h-4" />}
                disabled={!catName.trim()}
                onClick={async () => { await onAddCategory(catName.trim(), catColor); setCatName(''); }}
              >
                {t('addBtn')}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <Badge key={c.id} dotColor={c.color}>{c.name}</Badge>
              ))}
            </div>
          </div>
        </Card>

        <Card title={t('statusTaxonomyTitle')} subtitle={t('statusTaxonomySub')}>
          <div className="p-5 flex flex-wrap gap-2">
            {statuses.map((s) => (
              <Badge key={s.id} dotColor={s.color}>{s.name}</Badge>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
};
