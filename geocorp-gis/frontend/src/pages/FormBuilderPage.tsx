import React, { useState } from 'react';
import { Plus, Trash2, CheckCircle2, Search, Eye, ArrowUp, ArrowDown, X, Layers } from 'lucide-react';
import { Button, Card, Badge } from '../components/ui/Primitives';
import { DynamicFieldRenderer } from '../components/DynamicFieldRenderer';
import fieldRegistry from '../data/field_types_registry.json';
import type { TranslationKey } from '../lib/i18n';
import type { FieldTypeInfo, FormDef, FormFieldDef, SelectionOption } from '../types';

interface Props {
  t: (k: TranslationKey) => string;
  forms: FormDef[];
  activeFormId: string | null;
  onSelectForm: (id: string) => void;
  onSaveDraft: (form: FormDef) => Promise<void>;
  onPublishForm: (formId: string, notes: string) => Promise<void>;
  onCreateForm: (name: string) => Promise<void>;
}

const ALL_TYPES: FieldTypeInfo[] = [
  ...(fieldRegistry.field_types as FieldTypeInfo[]),
  ...(fieldRegistry.extended_types as FieldTypeInfo[]).map((t) => ({ ...t, category: 'extended' })),
];

export const FormBuilderPage: React.FC<Props> = ({
  t,
  forms,
  activeFormId,
  onSelectForm,
  onSaveDraft,
  onPublishForm,
  onCreateForm,
}) => {
  const activeForm = forms.find((f) => f.id === activeFormId) || forms[0] || null;
  const [paletteQuery, setPaletteQuery] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState<string>(activeForm?.draft_schema_json.sections[0]?.id || '');
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [previewValues, setPreviewValues] = useState<Record<string, unknown>>({});
  const [versionNotes, setVersionNotes] = useState('');
  const [newFormName, setNewFormName] = useState('');
  const [newOptText, setNewOptText] = useState('');

  if (!activeForm) {
    return (
      <Card className="p-8 text-center space-y-3">
        <p className="text-sm text-slate-500">No form schemas yet.</p>
        <Button variant="primary" onClick={() => onCreateForm('Standard Company Registration')}>
          Create First Form Schema
        </Button>
      </Card>
    );
  }

  const sections = activeForm.draft_schema_json.sections;
  const currentSection = sections.find((s) => s.id === selectedSectionId) || sections[0];
  let selectedField: FormFieldDef | null = null;
  let selectedFieldSecId = '';
  for (const s of sections) {
    const found = s.fields.find((f) => f.id === selectedFieldId);
    if (found) {
      selectedField = found;
      selectedFieldSecId = s.id;
      break;
    }
  }

  const updateSections = async (nextSections: typeof sections) => {
    await onSaveDraft({
      ...activeForm,
      draft_schema_json: { sections: nextSections },
    });
  };

  const addFieldOfType = async (t: FieldTypeInfo) => {
    const targetSecId = currentSection?.id || sections[0]?.id;
    if (!targetSecId) return;
    const newF: FormFieldDef = {
      id: `f-${Date.now()}`,
      key: `${t.type_key}_${Math.random().toString(36).slice(2, 5)}`,
      label: t.label,
      type: t.type_key,
      required: false,
      searchable: true,
      filterable: true,
      config: ['dropdown', 'multi_select', 'radio', 'checkbox', 'tags'].includes(t.type_key)
        ? { options: [{ id: `o-${Date.now()}-1`, value: 'option_1', label: 'Option 1' }, { id: `o-${Date.now()}-2`, value: 'option_2', label: 'Option 2' }] }
        : {},
    };
    const next = sections.map((s) => (s.id === targetSecId ? { ...s, fields: [...s.fields, newF] } : s));
    await updateSections(next);
    setSelectedFieldId(newF.id);
  };

  const updateSelectedField = async (patch: Partial<FormFieldDef>) => {
    if (!selectedField) return;
    const next = sections.map((s) =>
      s.id === selectedFieldSecId
        ? { ...s, fields: s.fields.map((f) => (f.id === selectedField!.id ? { ...f, ...patch } : f)) }
        : s
    );
    await updateSections(next);
  };

  const moveField = async (secId: string, idx: number, dir: -1 | 1) => {
    const sec = sections.find((s) => s.id === secId);
    if (!sec) return;
    const target = idx + dir;
    if (target < 0 || target >= sec.fields.length) return;
    const arr = [...sec.fields];
    [arr[idx], arr[target]] = [arr[target], arr[idx]];
    await updateSections(sections.map((s) => (s.id === secId ? { ...s, fields: arr } : s)));
  };

  const filteredPalette = ALL_TYPES.filter(
    (t) =>
      !paletteQuery.trim() ||
      t.label.toLowerCase().includes(paletteQuery.toLowerCase()) ||
      t.category.toLowerCase().includes(paletteQuery.toLowerCase())
  );

  const isSelection = selectedField && ['dropdown', 'multi_select', 'radio', 'checkbox', 'tags', 'importance_priority', 'status', 'entity_type', 'category'].includes(selectedField.type);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">{t('formBuilderTitle')}</h1>
          <p className="text-sm text-slate-500">{t('formBuilderSubtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeForm.id}
            onChange={(e) => onSelectForm(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
          >
            {forms.map((f) => (
              <option key={f.id} value={f.id}>{f.name} (v{f.active_version || 1})</option>
            ))}
          </select>
          <Button variant={previewMode ? 'primary' : 'secondary'} icon={<Eye className="w-4 h-4" />} onClick={() => setPreviewMode(!previewMode)}>
            {previewMode ? 'Exit Preview' : 'Live Preview'}
          </Button>
          <Button
            variant="primary"
            icon={<CheckCircle2 className="w-4 h-4" />}
            onClick={() => onPublishForm(activeForm.id, versionNotes || 'Published from Form Builder')}
          >
            Publish v{(activeForm.active_version || 0) + 1}
          </Button>
        </div>
      </div>

      {/* Create New Form + Version Notes bar */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="flex gap-2">
          <input
            value={newFormName}
            onChange={(e) => setNewFormName(e.target.value)}
            placeholder="New form schema name..."
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
          />
          <Button
            variant="secondary"
            icon={<Plus className="w-4 h-4" />}
            disabled={!newFormName.trim()}
            onClick={() => { onCreateForm(newFormName.trim()); setNewFormName(''); }}
          >
            New Form
          </Button>
        </div>
        <input
          value={versionNotes}
          onChange={(e) => setVersionNotes(e.target.value)}
          placeholder="Release notes for next publish (e.g., Added Logistics Sector options)..."
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
        />
      </div>

      {previewMode ? (
        <Card title={`Live Interactive Preview — ${activeForm.name}`} subtitle="Test conditional visibility, custom selections, and formula fields">
          <div className="p-5 space-y-6">
            {sections.map((s) => (
              <div key={s.id} className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                  {s.name}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {s.fields.map((f) => (
                    <DynamicFieldRenderer
                      key={f.id}
                      field={f}
                      value={previewValues[f.key]}
                      allValues={previewValues}
                      onChange={(v) => setPreviewValues((p) => ({ ...p, [f.key]: v }))}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Palette: All 60+5 Field Types */}
          <Card title="Field Types (65)" subtitle="Click any type to insert" className="lg:col-span-3">
            <div className="p-3 border-b border-slate-100 dark:border-slate-800">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  value={paletteQuery}
                  onChange={(e) => setPaletteQuery(e.target.value)}
                  placeholder="Filter 65 field types..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-2 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="max-h-[520px] overflow-y-auto p-2 space-y-1">
              {filteredPalette.map((t) => (
                <button
                  key={t.type_key}
                  onClick={() => addFieldOfType(t)}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs hover:bg-blue-50 dark:hover:bg-slate-800 text-left transition cursor-pointer"
                >
                  <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                    {t.number}. {t.label}
                  </span>
                  <Badge tone="slate" className="text-[10px] shrink-0">{t.category}</Badge>
                </button>
              ))}
            </div>
          </Card>

          {/* Center Canvas: Sections & Fields */}
          <Card
            title="Form Structure Canvas"
            subtitle="Select a field to customize its label, type, or selection options"
            className="lg:col-span-5"
            action={
              <Button
                size="sm"
                variant="secondary"
                icon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => {
                  const id = `sec-${Date.now()}`;
                  updateSections([...sections, { id, name: `Section ${sections.length + 1}`, fields: [] }]);
                  setSelectedSectionId(id);
                }}
              >
                Add Section
              </Button>
            }
          >
            <div className="p-4 space-y-4 max-h-[580px] overflow-y-auto">
              {sections.map((sec) => (
                <div
                  key={sec.id}
                  onClick={() => setSelectedSectionId(sec.id)}
                  className={`p-3 rounded-xl border transition space-y-2 ${
                    currentSection?.id === sec.id
                      ? 'border-blue-400 bg-blue-50/20 dark:bg-blue-950/20'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Layers className="w-3.5 h-3.5 text-blue-600" />
                      <input
                        value={sec.name}
                        onChange={(e) =>
                          updateSections(sections.map((s) => (s.id === sec.id ? { ...s, name: e.target.value } : s)))
                        }
                        className="text-xs font-bold uppercase tracking-wider bg-transparent focus:outline-none text-slate-700 dark:text-slate-200"
                      />
                    </div>
                    {sections.length > 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          updateSections(sections.filter((s) => s.id !== sec.id));
                        }}
                        className="text-xs text-rose-500 hover:underline cursor-pointer"
                      >
                        Remove Section
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {sec.fields.map((f, idx) => (
                      <div
                        key={f.id}
                        onClick={(e) => { e.stopPropagation(); setSelectedFieldId(f.id); }}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border cursor-pointer transition ${
                          selectedField?.id === f.id
                            ? 'border-blue-600 bg-white dark:bg-slate-800 shadow-xs'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-300'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {f.label} {f.required && <span className="text-rose-500">*</span>}
                            {f.archived && <Badge tone="amber" className="ml-1">Archived</Badge>}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-400">{f.key} · {f.type}</div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button onClick={(e) => { e.stopPropagation(); moveField(sec.id, idx, -1); }} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={(e) => { e.stopPropagation(); moveField(sec.id, idx, 1); }} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              updateSections(
                                sections.map((s) => (s.id === sec.id ? { ...s, fields: s.fields.filter((x) => x.id !== f.id) } : s))
                              );
                            }}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                    {sec.fields.length === 0 && (
                      <div className="text-xs text-slate-400 italic py-3 text-center">Click a field type on the left to add it here.</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Right Properties Inspector */}
          <Card title="Field Properties" subtitle="Configure label, type, and selection options" className="lg:col-span-4">
            {selectedField ? (
              <div className="p-4 space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold mb-1">Field Name (Label)</label>
                  <input
                    value={selectedField.label}
                    onChange={(e) => updateSelectedField({ label: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Field Type (65 Available)</label>
                  <select
                    value={selectedField.type}
                    onChange={(e) => updateSelectedField({ type: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
                  >
                    {ALL_TYPES.map((t) => (
                      <option key={t.type_key} value={t.type_key}>{t.number}. {t.label} ({t.type_key})</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedField.required)}
                      onChange={(e) => updateSelectedField({ required: e.target.checked })}
                    />
                    Required
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedField.archived)}
                      onChange={(e) => updateSelectedField({ archived: e.target.checked })}
                    />
                    Archived
                  </label>
                </div>

                {isSelection && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <label className="block text-xs font-bold text-blue-700 dark:text-blue-400">
                      Selection Options ({(selectedField.config?.options || []).length})
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        value={newOptText}
                        onChange={(e) => setNewOptText(e.target.value)}
                        placeholder="Add option text..."
                        className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                      />
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          if (!newOptText.trim()) return;
                          const opts: SelectionOption[] = [
                            ...(selectedField!.config?.options || []),
                            { id: `opt-${Date.now()}`, value: newOptText.trim().toLowerCase().replace(/\s+/g, '_'), label: newOptText.trim() },
                          ];
                          updateSelectedField({ config: { ...(selectedField!.config || {}), options: opts } });
                          setNewOptText('');
                        }}
                      >
                        Add
                      </Button>
                    </div>
                    <div className="space-y-1 max-h-48 overflow-y-auto">
                      {(selectedField.config?.options || []).map((opt) => (
                        <div key={opt.id} className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                          <span>{opt.label}</span>
                          <button
                            onClick={() => {
                              const opts = (selectedField!.config?.options || []).filter((x) => x.id !== opt.id);
                              updateSelectedField({ config: { ...(selectedField!.config || {}), options: opts } });
                            }}
                            className="text-rose-500 hover:text-rose-700 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedField.type === 'formula' && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">Formula Expression</label>
                    <input
                      value={selectedField.config?.formula || ''}
                      onChange={(e) => updateSelectedField({ config: { ...(selectedField!.config || {}), formula: e.target.value } })}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-mono-tabular"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">Select a field in the center canvas to inspect and modify it.</div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};
