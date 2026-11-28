import React, { useState } from 'react';
import { Plus, X, Trash2, Settings2, Star, GripVertical, Eye, EyeOff } from 'lucide-react';
import type { FormFieldDef, SelectionOption } from '../types';

interface Props {
  field: FormFieldDef;
  value: unknown;
  allValues: Record<string, unknown>;
  onChange: (val: unknown) => void;
  customizeMode?: boolean;
  canEditSchema?: boolean;
  onUpdateField?: (updated: FormFieldDef) => void;
  onRemoveField?: (field: FormFieldDef) => void;
}

export const DynamicFieldRenderer: React.FC<Props> = ({
  field,
  value,
  allValues,
  onChange,
  customizeMode = false,
  canEditSchema = false,
  onUpdateField,
  onRemoveField,
}) => {
  const [manageOptionsOpen, setManageOptionsOpen] = useState(false);
  const [newOptionText, setNewOptionText] = useState('');
  const [optionError, setOptionError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  if (field.archived) return null;

  // Conditional visibility check
  const cond = field.config?.conditional;
  if (cond?.field_key && String(allValues[cond.field_key] ?? '') !== cond.equals) {
    return null;
  }

  const isSelectionType = ['dropdown', 'multi_select', 'radio', 'checkbox', 'tags', 'importance_priority', 'status', 'entity_type', 'category'].includes(field.type);
  const activeOptions: SelectionOption[] = (field.config?.options || []).filter((o) => !o.is_archived);

  const handleAddOption = () => {
    const label = newOptionText.trim();
    if (!label) {
      setOptionError('Enter option text first.');
      return;
    }
    if ((field.config?.options || []).some((o) => o.label.toLowerCase() === label.toLowerCase() && !o.is_archived)) {
      setOptionError('Option already exists.');
      return;
    }
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `opt_${Date.now()}`;
    const newOpt: SelectionOption = {
      id: `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      value: slug,
      label,
      is_default: false,
      is_archived: false,
    };
    onUpdateField?.({
      ...field,
      config: {
        ...(field.config || {}),
        options: [...(field.config?.options || []), newOpt],
      },
    });
    setNewOptionText('');
    setOptionError('');
  };

  const handleRemoveOption = (optId: string) => {
    onUpdateField?.({
      ...field,
      config: {
        ...(field.config || {}),
        options: (field.config?.options || []).filter((o) => o.id !== optId),
      },
    });
  };

  const handleRenameOption = (optId: string, newLabel: string) => {
    onUpdateField?.({
      ...field,
      config: {
        ...(field.config || {}),
        options: (field.config?.options || []).map((o) => (o.id === optId ? { ...o, label: newLabel } : o)),
      },
    });
  };

  const evalFormula = (): string => {
    const expr = field.config?.formula || '';
    if (!expr) return '—';
    try {
      const sanitized = expr.replace(/[a-zA-Z_][a-zA-Z0-9_]*/g, (tok) => {
        const v = Number(allValues[tok]);
        return Number.isFinite(v) ? String(v) : '0';
      });
      if (!/^[0-9+\-*/().\s]+$/.test(sanitized)) return 'Invalid formula';
      const res = Function(`"use strict"; return (${sanitized})`)();
      if (!Number.isFinite(res)) return '—';
      return Number(res).toLocaleString(undefined, { maximumFractionDigits: 2 });
    } catch {
      return '—';
    }
  };

  const inputCls =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20';

  const renderControl = () => {
    switch (field.type) {
      case 'long_text':
      case 'description':
      case 'rich_text':
      case 'audit_note':
        return (
          <textarea
            rows={3}
            className={inputCls}
            value={String(value ?? '')}
            placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}...`}
            onChange={(e) => onChange(e.target.value)}
          />
        );
      case 'integer':
      case 'decimal':
      case 'currency':
      case 'percentage':
      case 'port_number':
      case 'duration':
        return (
          <div className="relative flex items-center">
            {field.type === 'currency' && (
              <span className="absolute left-3 text-xs font-semibold text-slate-500">{field.config?.currency || 'USD'}</span>
            )}
            <input
              type="number"
              step={field.type === 'integer' || field.type === 'port_number' ? '1' : 'any'}
              className={`${inputCls} font-mono-tabular ${field.type === 'currency' ? 'pl-12' : ''}`}
              value={value === undefined || value === null ? '' : String(value)}
              placeholder={field.placeholder || '0'}
              onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
            />
            {field.type === 'percentage' && <span className="absolute right-3 text-xs font-semibold text-slate-500">%</span>}
          </div>
        );
      case 'percentage_slider': {
        const pct = Number(value ?? 50);
        return (
          <div className="flex items-center gap-3">
            <input type="range" min={0} max={100} value={pct} onChange={(e) => onChange(Number(e.target.value))} className="flex-1 accent-blue-600" />
            <span className="font-mono-tabular text-xs font-semibold w-10 text-right">{pct}%</span>
          </div>
        );
      }
      case 'rating': {
        const stars = Number(value ?? 0);
        return (
          <div className="flex items-center gap-1 py-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" onClick={() => onChange(n)} className="p-0.5 cursor-pointer">
                <Star className={`w-5 h-5 ${n <= stars ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-600'}`} />
              </button>
            ))}
            <span className="ml-2 text-xs text-slate-500">{stars}/5</span>
          </div>
        );
      }
      case 'date':
        return <input type="date" className={inputCls} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
      case 'time':
        return <input type="time" className={inputCls} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
      case 'datetime':
        return <input type="datetime-local" className={inputCls} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
      case 'boolean':
        return (
          <label className="inline-flex items-center gap-2.5 cursor-pointer py-1.5">
            <input
              type="checkbox"
              checked={Boolean(value)}
              onChange={(e) => onChange(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-sm text-slate-700 dark:text-slate-300">{Boolean(value) ? 'Yes / Enabled' : 'No / Disabled'}</span>
          </label>
        );
      case 'color':
        return (
          <div className="flex items-center gap-2.5">
            <input
              type="color"
              value={String(value || field.config?.default || '#2563EB')}
              onChange={(e) => onChange(e.target.value)}
              className="h-9 w-12 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent"
            />
            <input
              type="text"
              value={String(value || field.config?.default || '#2563EB')}
              onChange={(e) => onChange(e.target.value)}
              className={`${inputCls} font-mono-tabular`}
            />
          </div>
        );
      case 'password':
        return (
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              className={`${inputCls} pr-9`}
              value={String(value ?? '')}
              onChange={(e) => onChange(e.target.value)}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        );
      case 'formula':
        return (
          <div className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <span className="font-mono-tabular text-sm font-semibold text-blue-700 dark:text-blue-400">{evalFormula()}</span>
            <span className="text-[11px] font-mono-tabular text-slate-500">ƒx = {field.config?.formula || '—'}</span>
          </div>
        );
      case 'dropdown':
      case 'importance_priority':
      case 'status':
      case 'entity_type':
      case 'category':
        return (
          <select className={inputCls} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
            <option value="">Select {field.label}...</option>
            {activeOptions.map((o) => (
              <option key={o.id} value={o.label}>
                {o.label}
              </option>
            ))}
            {field.config?.allow_other_text && <option value="__other__">Other (specify)...</option>}
          </select>
        );
      case 'radio':
        return (
          <div className="flex flex-wrap gap-3 py-1">
            {activeOptions.map((o) => (
              <label key={o.id} className="inline-flex items-center gap-1.5 text-sm cursor-pointer">
                <input
                  type="radio"
                  name={field.key}
                  checked={value === o.label}
                  onChange={() => onChange(o.label)}
                  className="text-blue-600"
                />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
        );
      case 'multi_select':
      case 'checkbox':
      case 'tags': {
        const selected = Array.isArray(value) ? (value as string[]) : [];
        const toggle = (lbl: string) => {
          onChange(selected.includes(lbl) ? selected.filter((x) => x !== lbl) : [...selected, lbl]);
        };
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              {activeOptions.map((o) => {
                const active = selected.includes(o.label);
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => toggle(o.label)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-blue-400'
                    }`}
                  >
                    {o.label}
                  </button>
                );
              })}
              {activeOptions.length === 0 && (
                <span className="text-xs text-slate-400 italic">No options configured yet. Use Manage Options below.</span>
              )}
            </div>
          </div>
        );
      }
      case 'repeating_section': {
        const rows = Array.isArray(value) ? (value as Record<string, string>[]) : [];
        const subfields = field.config?.subfields || ['Site Name', 'City', 'Notes'];
        return (
          <div className="space-y-2 border border-slate-200 dark:border-slate-700 rounded-lg p-3 bg-slate-50/70 dark:bg-slate-800/40">
            {rows.map((row, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-700">
                {subfields.map((sf) => (
                  <input
                    key={sf}
                    type="text"
                    placeholder={sf}
                    value={row[sf] || ''}
                    onChange={(e) => {
                      const next = [...rows];
                      next[idx] = { ...next[idx], [sf]: e.target.value };
                      onChange(next);
                    }}
                    className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1 text-xs"
                  />
                ))}
                <button
                  type="button"
                  onClick={() => onChange(rows.filter((_, i) => i !== idx))}
                  className="text-xs text-rose-600 hover:underline justify-self-start cursor-pointer"
                >
                  Remove row
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => onChange([...rows, {}])}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Repeating Entry
            </button>
          </div>
        );
      }
      default:
        return (
          <input
            type={field.type === 'email' ? 'email' : field.type === 'url' ? 'url' : field.type === 'phone' ? 'tel' : 'text'}
            className={inputCls}
            value={String(value ?? '')}
            placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}...`}
            onChange={(e) => onChange(e.target.value)}
          />
        );
    }
  };

  return (
    <div className={`space-y-1.5 ${field.type === 'repeating_section' || field.type === 'long_text' ? 'sm:col-span-2' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
          <span>{field.label}</span>
          {field.required && <span className="text-rose-500">*</span>}
          <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
            {field.type}
          </span>
        </label>
        <div className="flex items-center gap-1">
          {isSelectionType && canEditSchema && (
            <button
              type="button"
              onClick={() => setManageOptionsOpen(!manageOptionsOpen)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/60 cursor-pointer"
            >
              <Settings2 className="w-3 h-3" /> {manageOptionsOpen ? 'Done' : 'Edit Options'}
            </button>
          )}
          {customizeMode && canEditSchema && onRemoveField && (
            <button
              type="button"
              onClick={() => onRemoveField(field)}
              title="Archive or Remove Field"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" /> Remove
            </button>
          )}
        </div>
      </div>

      {renderControl()}

      {/* Inline Custom Selection Field Options Editor directly inside Add Company */}
      {isSelectionType && manageOptionsOpen && canEditSchema && (
        <div className="mt-2 p-3 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-slate-800/80 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-blue-900 dark:text-blue-200">
              Custom Selection Options ({activeOptions.length})
            </span>
            <span className="text-[11px] text-slate-500">Add or remove text options live</span>
          </div>

          <div className="flex gap-1.5">
            <input
              type="text"
              value={newOptionText}
              onChange={(e) => { setNewOptionText(e.target.value); setOptionError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddOption(); } }}
              placeholder="Add option text (e.g., Aerospace)..."
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAddOption}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
          {optionError && <p className="text-[11px] text-rose-600">{optionError}</p>}

          <div className="space-y-1 max-h-40 overflow-y-auto">
            {activeOptions.map((opt) => (
              <div key={opt.id} className="flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1">
                <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={opt.label}
                  onChange={(e) => handleRenameOption(opt.id, e.target.value)}
                  className="flex-1 bg-transparent text-xs text-slate-800 dark:text-slate-200 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleRemoveOption(opt.id)}
                  title="Remove option"
                  className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
