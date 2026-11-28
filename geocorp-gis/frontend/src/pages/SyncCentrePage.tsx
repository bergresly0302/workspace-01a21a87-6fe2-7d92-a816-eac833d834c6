import React from 'react';
import { RefreshCw, Wifi, WifiOff, CheckCircle2, AlertTriangle, Database, Trash2 } from 'lucide-react';
import { Button, Card, Badge } from '../components/ui/Primitives';
import type { TranslationKey } from '../lib/i18n';
import type { ConflictRecord, SyncOp } from '../types';

interface Props {
  t: (k: TranslationKey) => string;
  isOffline: boolean;
  onToggleOffline: () => void;
  syncQueue: SyncOp[];
  conflicts: ConflictRecord[];
  lastSyncAt: string | null;
  syncing: boolean;
  onSyncNow: () => void;
  onResolveConflict: (id: string, strategy: 'local' | 'server') => void;
  onDiscardOp: (opId: string) => void;
}

export const SyncCentrePage: React.FC<Props> = ({
  t,
  isOffline,
  onToggleOffline,
  syncQueue,
  conflicts,
  lastSyncAt,
  syncing,
  onSyncNow,
  onResolveConflict,
  onDiscardOp,
}) => {
  const openConflicts = conflicts.filter((c) => c.status === 'open');
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">{t('syncTitle')}</h1>
          <p className="text-sm text-slate-500">{t('syncSubtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={isOffline ? 'secondary' : 'ghost'}
            icon={isOffline ? <WifiOff className="w-4 h-4 text-amber-600" /> : <Wifi className="w-4 h-4 text-emerald-600" />}
            onClick={onToggleOffline}
          >
            {isOffline ? t('offline') : t('online')}
          </Button>
          <Button variant="primary" loading={syncing} disabled={isOffline} icon={<RefreshCw className="w-4 h-4" />} onClick={onSyncNow}>
            {t('syncNow')} ({syncQueue.length})
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('connectionState')}</div>
          <div className="mt-2 flex items-center gap-2">
            <Badge tone={isOffline ? 'amber' : 'emerald'}>{isOffline ? t('offline') : t('online')}</Badge>
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('pendingOutbox')}</div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular">{syncQueue.length}</div>
          <p className="text-xs text-slate-500 mt-1">{lastSyncAt ? new Date(lastSyncAt).toLocaleString() : '—'}</p>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('openConflicts')}</div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-amber-600">{openConflicts.length}</div>
        </Card>
      </div>

      {openConflicts.length > 0 && (
        <Card title="Sync Conflicts Requiring Review" subtitle="Choose which record version should prevail">
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {openConflicts.map((cf) => (
              <div key={cf.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-4 h-4" />
                    {cf.company_name} (v{cf.local_version} local vs v{cf.server_version} server)
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Local: {JSON.stringify(cf.local_value).slice(0, 90)} · Server: {JSON.stringify(cf.server_value).slice(0, 90)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => onResolveConflict(cf.id, 'server')}>{t('keepServer')}</Button>
                  <Button size="sm" variant="primary" onClick={() => onResolveConflict(cf.id, 'local')}>{t('keepLocal')}</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Local Outbox Queue (IndexedDB)" subtitle="Queued creates, updates, form schema changes, and deletes">
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {syncQueue.map((op) => (
            <div key={op.operation_id} className="px-5 py-3 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Database className="w-4 h-4 text-blue-600 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-white">
                    <Badge tone="blue" className="mr-2">{op.op_type.toUpperCase()}</Badge>
                    {op.entity_type} · <span className="font-mono-tabular text-xs">{op.entity_id}</span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">Queued {new Date(op.created_at).toLocaleString()}</div>
                </div>
              </div>
              <Button size="sm" variant="ghost" icon={<Trash2 className="w-3.5 h-3.5 text-rose-500" />} onClick={() => onDiscardOp(op.operation_id)}>
                {t('discardBtn')}
              </Button>
            </div>
          ))}
          {syncQueue.length === 0 && (
            <div className="p-8 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
              All local IndexedDB changes are synchronized with the server.
            </div>
          )}
        </div>
      </Card>
    </div>
  );
};
