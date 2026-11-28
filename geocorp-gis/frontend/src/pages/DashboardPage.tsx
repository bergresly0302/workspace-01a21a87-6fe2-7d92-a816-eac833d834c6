import React from 'react';
import { Building2, MapPin, RefreshCw, Plus, Map as MapIcon, Download, Layers, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Button, Card, Badge } from '../components/ui/Primitives';
import type { TranslationKey } from '../lib/i18n';
import type { CategoryItem, Company, FormDef, SyncOp } from '../types';

interface Props {
  t: (k: TranslationKey) => string;
  companies: Company[];
  categories: CategoryItem[];
  forms: FormDef[];
  syncQueue: SyncOp[];
  isOffline: boolean;
  onNavigate: (tab: string) => void;
  onOpenAddCompany: () => void;
  onSyncNow: () => void;
  onExportCsv: () => void;
}

export const DashboardPage: React.FC<Props> = ({
  t,
  companies,
  categories,
  forms,
  syncQueue,
  isOffline,
  onNavigate,
  onOpenAddCompany,
  onSyncNow,
  onExportCsv,
}) => {
  const mappedCount = companies.filter((c) => c.latitude != null && c.longitude != null).length;
  const activeCount = companies.filter((c) => c.status === 'Active').length;

  const byCategory = categories.map((cat) => ({
    ...cat,
    count: companies.filter((c) => c.category === cat.name).length,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">{t('opsDashboard')}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t('opsSubtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={<Download className="w-4 h-4" />} onClick={onExportCsv}>
            {t('exportCsv')}
          </Button>
          <Button variant="secondary" icon={<MapIcon className="w-4 h-4" />} onClick={() => onNavigate('map')}>
            {t('openGisMap')}
          </Button>
          <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={onOpenAddCompany}>
            {t('addCompany')}
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('totalCompanies')}</span>
            <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600"><Building2 className="w-4 h-4" /></div>
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">{companies.length}</div>
          <div className="mt-1 text-xs text-slate-500">{activeCount} {t('activeStatusSummary')} · {companies.length - activeCount} {t('otherStatusSummary')}</div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('geolocatedPins')}</span>
            <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600"><MapPin className="w-4 h-4" /></div>
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">{mappedCount}</div>
          <div className="mt-1 text-xs text-slate-500">
            {companies.length ? Math.round((mappedCount / companies.length) * 100) : 0}{t('mappedPctText')}
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('activeFormSchemas')}</span>
            <div className="p-2 rounded-lg bg-violet-50 dark:bg-violet-950/60 text-violet-600"><Layers className="w-4 h-4" /></div>
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">{forms.length}</div>
          <div className="mt-1 text-xs text-slate-500">
            {t('fieldTypesEnabled')}
          </div>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('syncQueueLabel')}</span>
            <div className={`p-2 rounded-lg ${syncQueue.length > 0 ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'}`}>
              <RefreshCw className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">{syncQueue.length}</span>
            <Badge tone={isOffline ? 'amber' : syncQueue.length ? 'blue' : 'emerald'}>
              {isOffline ? t('offline') : syncQueue.length ? t('queued') : t('online')}
            </Badge>
          </div>
          <div className="mt-2">
            <button
              onClick={syncQueue.length > 0 && !isOffline ? onSyncNow : () => onNavigate('sync')}
              className="text-xs font-medium text-blue-600 hover:underline cursor-pointer"
            >
              {syncQueue.length > 0 && !isOffline ? t('pushQueuedNow') : t('openSyncCentre')}
            </button>
          </div>
        </Card>
      </div>

      {/* Category Breakdown & Recent Companies */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card title={t('companiesByCategory')} subtitle={t('companiesByCategorySub')} className="lg:col-span-1">
          <div className="p-5 space-y-3.5">
            {byCategory.map((cat) => {
              const pct = companies.length ? Math.round((cat.count / companies.length) * 100) : 0;
              return (
                <div key={cat.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: cat.color }} />
                      {cat.name}
                    </span>
                    <span className="font-mono-tabular text-slate-500">{cat.count} ({pct}%)</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full rounded-full transition-all duration-300" style={{ width: `${pct}%`, backgroundColor: cat.color }} />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card
          title={t('recentRegistrations')}
          subtitle={t('recentRegistrationsSub')}
          className="lg:col-span-2"
          action={<Button size="sm" variant="ghost" onClick={() => onNavigate('companies')}>{t('viewAll')}</Button>}
        >
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {companies.slice(0, 6).map((c) => {
              const catObj = categories.find((x) => x.name === c.category);
              return (
                <div key={c.id} className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm text-slate-900 dark:text-white truncate">{c.name}</span>
                      <Badge dotColor={catObj?.color || '#2563EB'}>{c.category}</Badge>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {[c.city, c.country].filter(Boolean).join(', ') || 'No city'} · {c.contact_person || 'No contact'}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {c.latitude != null ? (
                      <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-mono-tabular text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" /> {c.latitude.toFixed(3)}, {c.longitude?.toFixed(3)}
                      </span>
                    ) : (
                      <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-amber-600">
                        <AlertTriangle className="w-3.5 h-3.5" /> {t('unmapped')}
                      </span>
                    )}
                    <Badge tone={c.status === 'Active' ? 'emerald' : c.status === 'Pending Review' ? 'amber' : 'slate'}>
                      {c.status}
                    </Badge>
                  </div>
                </div>
              );
            })}
            {companies.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">{t('noCompaniesYet')}</div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
