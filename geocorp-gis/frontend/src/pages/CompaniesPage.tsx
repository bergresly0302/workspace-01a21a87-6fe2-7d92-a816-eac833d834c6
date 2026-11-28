import React, { useState, useMemo } from 'react';
import { Search, Plus, Edit2, Trash2, Download, CheckSquare, MapPin } from 'lucide-react';
import { Button, Card, Badge } from '../components/ui/Primitives';
import type { TranslationKey } from '../lib/i18n';
import type { CategoryItem, Company, StatusItem } from '../types';

interface Props {
  t: (k: TranslationKey) => string;
  companies: Company[];
  categories: CategoryItem[];
  statuses: StatusItem[];
  onOpenAdd: () => void;
  onEdit: (c: Company) => void;
  onDelete: (id: string) => void;
  onBulkDelete: (ids: string[]) => void;
  onExportCsv: () => void;
}

export const CompaniesPage: React.FC<Props> = ({
  t,
  companies,
  categories,
  statuses,
  onOpenAdd,
  onEdit,
  onDelete,
  onBulkDelete,
  onExportCsv,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return companies.filter((c) => {
      if (categoryFilter !== 'ALL' && c.category !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (!q) return true;
      return `${c.name} ${c.city} ${c.country} ${c.contact_person} ${c.registration_number}`.toLowerCase().includes(q);
    });
  }, [companies, search, categoryFilter, statusFilter]);

  const toggleAll = () => {
    if (selectedIds.length === filtered.length) setSelectedIds([]);
    else setSelectedIds(filtered.map((c) => c.id));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">{t('companiesTitle')}</h1>
          <p className="text-sm text-slate-500">{t('companiesSubtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.length > 0 && (
            <Button
              variant="danger"
              size="sm"
              icon={<Trash2 className="w-3.5 h-3.5" />}
              onClick={() => { onBulkDelete(selectedIds); setSelectedIds([]); }}
            >
              {t('deleteSelected')} ({selectedIds.length})
            </Button>
          )}
          <Button variant="secondary" icon={<Download className="w-4 h-4" />} onClick={onExportCsv}>
            {t('exportCsv')}
          </Button>
          <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={onOpenAdd}>
            {t('addCompany')}
          </Button>
        </div>
      </div>

      <Card>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('searchCompaniesPlaceholder')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 ps-9 pe-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
          >
            <option value="ALL">{t('allCategories')}</option>
            {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
          >
            <option value="ALL">{t('allStatuses')}</option>
            {statuses.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 w-10">
                  <button onClick={toggleAll} className="text-slate-400 hover:text-blue-600 cursor-pointer" title="Select all">
                    <CheckSquare className="w-4 h-4" />
                  </button>
                </th>
                <th className="py-3 px-3">{t('colCompany')}</th>
                <th className="py-3 px-3">{t('colCategory')}</th>
                <th className="py-3 px-3">{t('colStatus')}</th>
                <th className="py-3 px-3">{t('colLocation')}</th>
                <th className="py-3 px-3">{t('colCoordinates')}</th>
                <th className="py-3 px-4 text-end">{t('colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {filtered.map((c) => {
                const catColor = categories.find((x) => x.name === c.category)?.color;
                const checked = selectedIds.includes(c.id);
                return (
                  <tr key={c.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedIds((prev) => (checked ? prev.filter((x) => x !== c.id) : [...prev, c.id]))
                        }
                        className="rounded text-blue-600"
                      />
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{c.name}</div>
                      <div className="text-xs text-slate-500">{c.registration_number || c.contact_person || '—'}</div>
                    </td>
                    <td className="py-3 px-3">
                      <Badge dotColor={catColor}>{c.category}</Badge>
                    </td>
                    <td className="py-3 px-3">
                      <Badge tone={c.status === 'Active' ? 'emerald' : c.status === 'Pending Review' ? 'amber' : 'slate'}>
                        {c.status}
                      </Badge>
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      {[c.city, c.country].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="py-3 px-3 font-mono-tabular text-xs text-slate-500">
                      {c.latitude != null ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-blue-500" />
                          {c.latitude.toFixed(4)}, {c.longitude?.toFixed(4)}
                        </span>
                      ) : (
                        'Unmapped'
                      )}
                    </td>
                    <td className="py-3 px-4 text-end">
                      <div className="inline-flex items-center gap-1">
                        <Button size="sm" variant="ghost" icon={<Edit2 className="w-3.5 h-3.5" />} onClick={() => onEdit(c)}>
                          {t('edit')}
                        </Button>
                        <Button size="sm" variant="ghost" icon={<Trash2 className="w-3.5 h-3.5 text-rose-500" />} onClick={() => onDelete(c.id)} />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                    No matching companies found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
