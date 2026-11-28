import React, { useState, useMemo } from 'react';
import { Plus, Settings2, MapPin, Search, X, Check, AlertTriangle, Archive, Trash2 } from 'lucide-react';
import { Button, Modal } from './ui/Primitives';
import { DynamicFieldRenderer } from './DynamicFieldRenderer';
import fieldRegistry from '../data/field_types_registry.json';
import type { TranslationKey } from '../lib/i18n';
import type { CategoryItem, Company, FieldTypeInfo, FormDef, FormFieldDef, SelectionOption, StatusItem } from '../types';

interface Props {
  t: (k: TranslationKey) => string;
  open: boolean;
  onClose: () => void;
  initialCompany?: Company | null;
  initialCoords?: { lat: number; lng: number } | null;
  categories: CategoryItem[];
  statuses: StatusItem[];
  activeForm: FormDef | null;
  canEditSchema: boolean;
  onSaveCompany: (payload: Partial<Company>, mode: 'save' | 'another' | 'draft') => Promise<void>;
  onUpdateFormSchema: (updatedForm: FormDef) => Promise<void>;
  onRequestPickOnMap?: (draftSnapshot: Partial<Company>) => void;
}

const ALL_FIELD_TYPES: FieldTypeInfo[] = [
  ...(fieldRegistry.field_types as FieldTypeInfo[]),
  ...(fieldRegistry.extended_types as FieldTypeInfo[]).map((t) => ({ ...t, category: 'extended' })),
];

const CATEGORY_LABELS: Record<string, string> = {
  text: '1. Text Fields (11)',
  numeric: '2. Numeric Fields (6)',
  date_time: '3. Date & Time (3)',
  selection: '4. Selection Fields (5)',
  classification: '5. Classification (4)',
  geographic: '6. Geographic (6)',
  media: '7. Media & Attachments (4)',
  advanced: '8. Advanced (3)',
  additional: '9. Additional (18)',
  extended: 'Extended Variants & Layout (5)',
};

export const AddCompanyModal: React.FC<Props> = ({
  t,
  open,
  onClose,
  initialCompany,
  initialCoords,
  categories,
  statuses,
  activeForm,
  canEditSchema,
  onSaveCompany,
  onUpdateFormSchema,
  onRequestPickOnMap,
}) => {
  const [customizeMode, setCustomizeMode] = useState(false);
  const [addFieldOpen, setAddFieldOpen] = useState(false);
  const [removingField, setRemovingField] = useState<FormFieldDef | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [name, setName] = useState(initialCompany?.name || '');
  const [category, setCategory] = useState(initialCompany?.category || categories[0]?.name || 'Manufacturing');
  const [status, setStatus] = useState(initialCompany?.status || statuses[0]?.name || 'Active');
  const [registrationNumber, setRegistrationNumber] = useState(initialCompany?.registration_number || '');
  const [contactPerson, setContactPerson] = useState(initialCompany?.contact_person || '');
  const [telephone, setTelephone] = useState(initialCompany?.telephone || '');
  const [email, setEmail] = useState(initialCompany?.email || '');
  const [website, setWebsite] = useState(initialCompany?.website || '');
  const [city, setCity] = useState(initialCompany?.city || '');
  const [country, setCountry] = useState(initialCompany?.country || '');
  const [address, setAddress] = useState(initialCompany?.address || '');
  const [latitude, setLatitude] = useState<string>(
    initialCoords?.lat !== undefined ? initialCoords.lat.toFixed(6) : initialCompany?.latitude != null ? String(initialCompany.latitude) : ''
  );
  const [longitude, setLongitude] = useState<string>(
    initialCoords?.lng !== undefined ? initialCoords.lng.toFixed(6) : initialCompany?.longitude != null ? String(initialCompany.longitude) : ''
  );
  const [description, setDescription] = useState(initialCompany?.description || '');
  const [customValues, setCustomValues] = useState<Record<string, unknown>>(initialCompany?.custom_fields_json || {});

  // Inline "+ Add New Field" drawer state
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldType, setNewFieldType] = useState<string>('short_text');
  const [typeQuery, setTypeQuery] = useState('');
  const [newFieldRequired, setNewFieldRequired] = useState(false);
  const [newFieldSectionId, setNewFieldSectionId] = useState<string>(activeForm?.draft_schema_json.sections[0]?.id || '');
  const [newFieldOptions, setNewFieldOptions] = useState<SelectionOption[]>([]);
  const [newOptInput, setNewOptInput] = useState('');
  const [newFormulaExpr, setNewFormulaExpr] = useState('');

  const filteredTypes = useMemo(() => {
    const q = typeQuery.trim().toLowerCase();
    if (!q) return ALL_FIELD_TYPES;
    return ALL_FIELD_TYPES.filter(
      (t) => t.label.toLowerCase().includes(q) || t.type_key.toLowerCase().includes(q) || t.category.toLowerCase().includes(q)
    );
  }, [typeQuery]);

  const groupedTypes = useMemo(() => {
    const groups: Record<string, FieldTypeInfo[]> = {};
    for (const t of filteredTypes) {
      groups[t.category] = groups[t.category] || [];
      groups[t.category].push(t);
    }
    return groups;
  }, [filteredTypes]);

  const isSelectionNewType = ['dropdown', 'multi_select', 'radio', 'checkbox', 'tags', 'importance_priority', 'status', 'entity_type', 'category'].includes(newFieldType);

  const handleUpdateField = async (sectionId: string, updated: FormFieldDef) => {
    if (!activeForm) return;
    const nextForm: FormDef = {
      ...activeForm,
      draft_schema_json: {
        sections: activeForm.draft_schema_json.sections.map((s) =>
          s.id === sectionId ? { ...s, fields: s.fields.map((f) => (f.id === updated.id ? updated : f)) } : s
        ),
      },
    };
    await onUpdateFormSchema(nextForm);
  };

  const handleConfirmAddField = async () => {
    if (!activeForm || !newFieldLabel.trim()) return;
    const keySlug = newFieldLabel.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `field_${Date.now()}`;
    const newField: FormFieldDef = {
      id: `f-${Date.now()}`,
      key: keySlug,
      label: newFieldLabel.trim(),
      type: newFieldType,
      required: newFieldRequired,
      searchable: true,
      filterable: true,
      config: {
        ...(isSelectionNewType ? { options: newFieldOptions, allow_other_text: true } : {}),
        ...(newFieldType === 'formula' ? { formula: newFormulaExpr } : {}),
      },
    };
    const targetSec = newFieldSectionId || activeForm.draft_schema_json.sections[0]?.id;
    const nextForm: FormDef = {
      ...activeForm,
      draft_schema_json: {
        sections: activeForm.draft_schema_json.sections.map((s) =>
          s.id === targetSec ? { ...s, fields: [...s.fields, newField] } : s
        ),
      },
    };
    await onUpdateFormSchema(nextForm);
    setNewFieldLabel('');
    setNewFieldOptions([]);
    setNewFormulaExpr('');
    setAddFieldOpen(false);
  };

  const handleRemoveFieldConfirm = async (mode: 'archive' | 'delete') => {
    if (!activeForm || !removingField) return;
    const nextForm: FormDef = {
      ...activeForm,
      draft_schema_json: {
        sections: activeForm.draft_schema_json.sections.map((s) => ({
          ...s,
          fields:
            mode === 'archive'
              ? s.fields.map((f) => (f.id === removingField.id ? { ...f, archived: true } : f))
              : s.fields.filter((f) => f.id !== removingField.id),
        })),
      },
    };
    await onUpdateFormSchema(nextForm);
    setRemovingField(null);
  };

  const submit = async (mode: 'save' | 'another' | 'draft') => {
    setError('');
    if (!name.trim()) {
      setError('Company Name is required.');
      return;
    }
    const latNum = latitude.trim() === '' ? null : Number(latitude);
    const lngNum = longitude.trim() === '' ? null : Number(longitude);
    if (latNum !== null && (Number.isNaN(latNum) || latNum < -90 || latNum > 90)) {
      setError('Latitude must be between -90 and 90.');
      return;
    }
    if (lngNum !== null && (Number.isNaN(lngNum) || lngNum < -180 || lngNum > 180)) {
      setError('Longitude must be between -180 and 180.');
      return;
    }
    setSaving(true);
    try {
      await onSaveCompany(
        {
          id: initialCompany?.id,
          name: name.trim(),
          category,
          status: mode === 'draft' ? 'Pending Review' : status,
          registration_number: registrationNumber,
          contact_person: contactPerson,
          telephone,
          email,
          website,
          address,
          city,
          country,
          description,
          latitude: latNum,
          longitude: lngNum,
          form_id: activeForm?.id || null,
          form_version: activeForm?.active_version || null,
          custom_fields_json: customValues,
        },
        mode
      );
      if (mode === 'another') {
        setName('');
        setRegistrationNumber('');
        setCustomValues({});
      } else {
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initialCompany ? `${t('editCompanyTitle')} — ${initialCompany.name}` : t('addCompanyTitle')}
      subtitle={activeForm ? `Schema: ${activeForm.name} (v${activeForm.active_version || 1})` : 'Dynamic Registration'}
      maxWidth="max-w-5xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-500">
            {canEditSchema ? 'Customize Fields active? Add or remove custom selection options & fields inline.' : 'Read-only schema mode'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
            <Button variant="secondary" loading={saving} onClick={() => submit('draft')}>{t('saveDraft')}</Button>
            {!initialCompany && (
              <Button variant="secondary" loading={saving} onClick={() => submit('another')}>{t('saveAndAnother')}</Button>
            )}
            <Button variant="primary" loading={saving} onClick={() => submit('save')}>
              {initialCompany ? t('saveChanges') : t('saveCompany')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Inline Schema Toolbar right inside Add Company */}
        {canEditSchema && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <Settings2 className="w-4 h-4 text-blue-600" />
              <span className="font-medium">Inline Form Customization:</span>
              <span className="text-slate-500 hidden sm:inline">Modify selection options or add/remove fields directly here.</span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={customizeMode ? 'primary' : 'secondary'}
                icon={<Settings2 className="w-3.5 h-3.5" />}
                onClick={() => setCustomizeMode(!customizeMode)}
              >
                {customizeMode ? t('customizationOn') : t('customizeFields')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => setAddFieldOpen(true)}
              >
                {t('addNewField')}
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div className="px-4 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm">
            {error}
          </div>
        )}

        {/* Core General & Location Sections */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="sm:col-span-2 flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Section A — General & Location Information</h4>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Company Name *</label>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Acme Logistics Ltd." />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Category</label>
              <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Status</label>
              <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>
                {statuses.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Registration Number</label>
            <input className={inputCls} value={registrationNumber} onChange={(e) => setRegistrationNumber(e.target.value)} placeholder="REG-2026-0042" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Contact Person</label>
            <input className={inputCls} value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Full name" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Telephone</label>
            <input className={inputCls} value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="+1 212 555 0199" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Email & Website</label>
            <div className="grid grid-cols-2 gap-2">
              <input className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="info@company.io" />
              <input className={inputCls} value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://..." />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">City</label>
              <input className={inputCls} value={city} onChange={(e) => setCity(e.target.value)} placeholder="Auto-geocodes if coords blank" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Country</label>
              <input className={inputCls} value={country} onChange={(e) => setCountry(e.target.value)} placeholder="Country" />
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">WGS84 Coordinates (Lat, Lng)</label>
              {onRequestPickOnMap && (
                <button
                  type="button"
                  onClick={() => onRequestPickOnMap({ name, category, status, city, country, custom_fields_json: customValues })}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                >
                  <MapPin className="w-3 h-3" /> Choose on Map
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input className={`${inputCls} font-mono-tabular`} value={latitude} onChange={(e) => setLatitude(e.target.value)} placeholder="Lat (-90..90)" />
              <input className={`${inputCls} font-mono-tabular`} value={longitude} onChange={(e) => setLongitude(e.target.value)} placeholder="Lng (-180..180)" />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Description / Street Address</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street address" />
              <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Brief summary" />
            </div>
          </div>
        </div>

        {/* Dynamic Form Sections with Inline Selection Option Editing & Add/Remove Field */}
        {activeForm?.draft_schema_json.sections.map((section) => (
          <div key={section.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">{section.name}</h4>
              {canEditSchema && (
                <button
                  type="button"
                  onClick={() => { setNewFieldSectionId(section.id); setAddFieldOpen(true); }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Field Here
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {section.fields.map((field) => (
                <DynamicFieldRenderer
                  key={field.id}
                  field={field}
                  value={customValues[field.key]}
                  allValues={customValues}
                  onChange={(val) => setCustomValues((prev) => ({ ...prev, [field.key]: val }))}
                  customizeMode={customizeMode}
                  canEditSchema={canEditSchema}
                  onUpdateField={(upd) => handleUpdateField(section.id, upd)}
                  onRemoveField={(f) => setRemovingField(f)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Inline "+ Add New Field" Drawer inside Add Company showing ALL 60+5 field types */}
      {addFieldOpen && (
        <div className="fixed inset-0 z-60 flex justify-end bg-slate-950/50 backdrop-blur-2xs">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 h-full shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">+ Add New Field to Form</h3>
                <p className="text-xs text-slate-500">All 60 core + 5 extended field types available</p>
              </div>
              <button onClick={() => setAddFieldOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1">Field Name (Display Label) *</label>
                <input
                  className={inputCls}
                  value={newFieldLabel}
                  onChange={(e) => setNewFieldLabel(e.target.value)}
                  placeholder="e.g., Warehouse Capacity (sqm)"
                />
                {newFieldLabel && (
                  <p className="text-[11px] font-mono-tabular text-slate-500 mt-1">
                    Internal key: {newFieldLabel.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Target Section</label>
                <select className={inputCls} value={newFieldSectionId} onChange={(e) => setNewFieldSectionId(e.target.value)}>
                  {activeForm?.draft_schema_json.sections.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Field Type Selector (All 65 Types)</label>
                <div className="relative mb-2">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    className={`${inputCls} pl-9`}
                    value={typeQuery}
                    onChange={(e) => setTypeQuery(e.target.value)}
                    placeholder="Search all field types (e.g., dropdown, currency, polygon)..."
                  />
                </div>
                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                  {Object.entries(groupedTypes).map(([cat, list]) => (
                    <div key={cat} className="p-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1.5 mb-1">
                        {CATEGORY_LABELS[cat] || cat}
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        {list.map((t) => {
                          const selected = newFieldType === t.type_key;
                          return (
                            <button
                              key={t.type_key}
                              type="button"
                              onClick={() => setNewFieldType(t.type_key)}
                              className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left transition cursor-pointer ${
                                selected
                                  ? 'bg-blue-600 text-white font-medium'
                                  : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <span className="truncate">{t.number}. {t.label}</span>
                              {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {isSelectionNewType && (
                <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-slate-800/60 space-y-2">
                  <label className="block text-xs font-semibold text-blue-900 dark:text-blue-200">Initial Selection Text Options</label>
                  <div className="flex gap-1.5">
                    <input
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                      value={newOptInput}
                      onChange={(e) => setNewOptInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newOptInput.trim()) {
                          e.preventDefault();
                          setNewFieldOptions((p) => [...p, { id: `o-${Date.now()}`, value: newOptInput.trim().toLowerCase().replace(/\s+/g, '_'), label: newOptInput.trim() }]);
                          setNewOptInput('');
                        }
                      }}
                      placeholder="Type option text & click Add..."
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        if (!newOptInput.trim()) return;
                        setNewFieldOptions((p) => [...p, { id: `o-${Date.now()}`, value: newOptInput.trim().toLowerCase().replace(/\s+/g, '_'), label: newOptInput.trim() }]);
                        setNewOptInput('');
                      }}
                    >
                      Add
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {newFieldOptions.map((o) => (
                      <span key={o.id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs">
                        {o.label}
                        <button type="button" onClick={() => setNewFieldOptions((p) => p.filter((x) => x.id !== o.id))} className="text-rose-500 cursor-pointer">
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {newFieldType === 'formula' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Formula Expression</label>
                  <input className={`${inputCls} font-mono-tabular`} value={newFormulaExpr} onChange={(e) => setNewFormulaExpr(e.target.value)} placeholder="e.g., annual_revenue / employee_count" />
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input type="checkbox" checked={newFieldRequired} onChange={(e) => setNewFieldRequired(e.target.checked)} className="rounded text-blue-600" />
                Mark field as Required
              </label>
            </div>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setAddFieldOpen(false)}>Cancel</Button>
              <Button variant="primary" disabled={!newFieldLabel.trim()} onClick={handleConfirmAddField}>
                Add Field & Keep Editing Form
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Remove / Archive Field Confirmation Dialog */}
      {removingField && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/60">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-amber-100 text-amber-700"><AlertTriangle className="w-5 h-5" /></div>
              <div>
                <h4 className="text-sm font-bold">Remove Field "{removingField.label}"?</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Archiving hides this field from future registrations while preserving all historical company data. Permanent removal removes the field from the draft schema.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setRemovingField(null)}>Cancel</Button>
              <Button variant="secondary" icon={<Archive className="w-3.5 h-3.5" />} onClick={() => handleRemoveFieldConfirm('archive')}>
                Archive Field
              </Button>
              <Button variant="danger" icon={<Trash2 className="w-3.5 h-3.5" />} onClick={() => handleRemoveFieldConfirm('delete')}>
                Remove from Draft
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
