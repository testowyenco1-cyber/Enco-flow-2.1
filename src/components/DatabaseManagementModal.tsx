import React, { useEffect, useMemo, useState } from 'react';
import {
  X, Database, Building2, CircuitBoard, Layers, Boxes, RefreshCw, Save,
  AlertCircle, CheckCircle2, ChevronRight, Plus, Pencil, Trash2, Search,
  Copy, ChevronDown, ChevronUp,
} from 'lucide-react';

type DatabaseKey = 'sn-catalog' | 'door-catalog' | 'obudowa-variants' | 'sn-switchgear';
type DatabaseDefinition = {
  key: DatabaseKey;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  endpoint: string;
  responseKey: string;
  kind: 'object' | 'array';
};

const DATABASES: DatabaseDefinition[] = [
  { key: 'sn-catalog', title: 'Producenci i modele SN', description: 'Zarządzaj producentami rozdzielnic SN oraz modelami przypisanymi do każdego producenta.', icon: CircuitBoard, endpoint: '/api/sn-catalog', responseKey: 'catalog', kind: 'object' },
  { key: 'door-catalog', title: 'Katalog ślusarki drzwi', description: 'Katalog wariantów drzwi i kombinacji elementów ślusarki.', icon: Layers, endpoint: '/api/door-catalog', responseKey: 'variants', kind: 'array' },
  { key: 'obudowa-variants', title: 'Warianty obudów', description: 'Wspólny katalog niestandardowych wymiarów obudów BEK i NZ.', icon: Boxes, endpoint: '/api/obudowa-variants', responseKey: 'variants', kind: 'array' },
  { key: 'sn-switchgear', title: 'Zestawienie rozdzielnic SN', description: 'Rejestr rozdzielnic, ich ilości, dostaw, lokalizacji i powiązań ze zleceniami.', icon: Database, endpoint: '/api/sn-switchgear', responseKey: 'records', kind: 'array' },
];

type DoorVariant = {
  id: string;
  grupa: 'NZ' | 'NZ — rama BEK' | 'BEK';
  numer: string;
  wymiarZewnetrzny: string;
  swiatloOtworu: string;
  kolor: string;
  kraty: string;
  opis: string;
  [key: string]: any;
};

type ObudowaVariant = {
  id: string;
  type: 'BEK' | 'NZ';
  name: string;
  width: number;
  depth: number;
  height: number;
  heightTypeLabel?: string;
  isCustom?: boolean;
  [key: string]: any;
};

type SNRecord = {
  id: string;
  type: 'SIEMENS' | 'XIRIA' | 'RM_AIRSET' | 'RM_AIRSET_STOEN';
  category: 'DELIVERED' | 'TO_DELIVER' | 'WAREHOUSE';
  rodzaj: string;
  ilosc: number;
  terminDostawy: string;
  dostarczono?: boolean;
  nrZamowienia: string;
  projekt: string;
  linkedOrderId?: string;
  lokalizacja: string;
  [key: string]: any;
};

type EditorKind = 'producer' | 'model' | 'door' | 'obudowa' | 'sn-record';
type EditorState = {
  kind: EditorKind;
  value: Record<string, any>;
  originalId?: string;
  parent?: string;
};

interface DatabaseManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenCustomers: () => void;
}

const SN_TYPES = [
  { value: 'SIEMENS', label: 'SIEMENS' },
  { value: 'XIRIA', label: 'XIRIA' },
  { value: 'RM_AIRSET', label: 'RM AirSeT' },
  { value: 'RM_AIRSET_STOEN', label: 'RM AirSeT – STOEN' },
] as const;
const SN_CATEGORIES = [
  { value: 'TO_DELIVER', label: 'Do dostarczenia' },
  { value: 'DELIVERED', label: 'Dostarczone' },
  { value: 'WAREHOUSE', label: 'Wolne na magazynie' },
] as const;

const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100';
const selectClass = inputClass;
const buttonBase = 'inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';
const makeId = (prefix: string) => prefix + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
const formatDimension = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' m' : '—';
};

export const DatabaseManagementModal: React.FC<DatabaseManagementModalProps> = ({ isOpen, onClose, onOpenCustomers }) => {
  const [activeKey, setActiveKey] = useState<DatabaseKey>('sn-catalog');
  const [value, setValue] = useState<any>(null);
  const [originalIds, setOriginalIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState('');
  const [snTypeFilter, setSnTypeFilter] = useState('ALL');
  const [snCategoryFilter, setSnCategoryFilter] = useState('ALL');
  const [expandedProducers, setExpandedProducers] = useState<string[]>([]);
  const [editor, setEditor] = useState<EditorState | null>(null);

  const active = DATABASES.find((database) => database.key === activeKey) || DATABASES[0];

  const loadDatabase = async (key: DatabaseKey) => {
    const definition = DATABASES.find((database) => database.key === key) || DATABASES[0];
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(definition.endpoint);
      const data = await response.json();
      if (!response.ok || !data?.success) throw new Error(data?.error || 'Nie udało się pobrać danych.');
      const loaded = key === 'sn-catalog'
        ? {
            producers: Array.isArray(data.producers) ? data.producers : [],
            modelsByProducer: data.modelsByProducer && typeof data.modelsByProducer === 'object' ? data.modelsByProducer : {},
          }
        : data[definition.responseKey];
      if (key !== 'sn-catalog' && !Array.isArray(loaded)) throw new Error('Serwer zwrócił nieoczekiwany format danych.');
      if (loaded === undefined || loaded === null) throw new Error('Serwer nie zwrócił danych katalogu.');
      setValue(loaded);
      setOriginalIds(Array.isArray(loaded) ? loaded.map((entry: any) => String(entry?.id ?? '')).filter(Boolean) : []);
      setDirty(false);
      setSearch('');
      setSnTypeFilter('ALL');
      setSnCategoryFilter('ALL');
      if (key === 'sn-catalog') setExpandedProducers(Array.isArray(loaded.producers) ? loaded.producers.slice(0, 1) : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd odczytu bazy danych.');
      setValue(null);
      setOriginalIds([]);
      setDirty(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) void loadDatabase(activeKey);
  }, [isOpen, activeKey]);

  const requestClose = () => {
    if (dirty && !window.confirm('Masz niezapisane zmiany. Zamknąć bazę bez zapisywania?')) return;
    setEditor(null);
    onClose();
  };

  const selectDatabase = (key: DatabaseKey) => {
    if (key === activeKey) return;
    if (dirty && !window.confirm('Masz niezapisane zmiany w obecnym katalogu. Przełączyć bez zapisywania?')) return;
    setDirty(false);
    setEditor(null);
    setActiveKey(key);
  };

  const refresh = () => {
    if (dirty && !window.confirm('Odświeżenie odrzuci niezapisane zmiany. Kontynuować?')) return;
    void loadDatabase(activeKey);
  };

  const markDirty = () => {
    setDirty(true);
    setNotice('');
    setError('');
  };

  const saveDatabase = async () => {
    if (value === null) return;
    if (active.kind === 'array' && !Array.isArray(value)) {
      setError('Nieprawidłowy format danych katalogu.');
      return;
    }
    if (activeKey === 'sn-catalog') {
      if (!Array.isArray(value.producers) || !value.modelsByProducer || typeof value.modelsByProducer !== 'object') {
        setError('Słownik SN musi zawierać producentów i przypisane im modele.');
        return;
      }
    }
    if (activeKey === 'obudowa-variants') {
      const invalid = (value as ObudowaVariant[]).some((item) =>
        !item.id || !['BEK', 'NZ'].includes(item.type) || !String(item.name || '').trim() ||
        !Number.isFinite(Number(item.width)) || Number(item.width) <= 0 ||
        !Number.isFinite(Number(item.depth)) || Number(item.depth) <= 0 ||
        !Number.isFinite(Number(item.height)) || Number(item.height) <= 0
      );
      if (invalid) {
        setError('Każdy wariant obudowy wymaga typu, nazwy oraz dodatnich wymiarów szerokości, głębokości i wysokości.');
        return;
      }
    }
    if (activeKey === 'door-catalog') {
      const invalid = (value as DoorVariant[]).some((item) => !item.id || !['NZ', 'NZ — rama BEK', 'BEK'].includes(item.grupa));
      if (invalid) {
        setError('Każda pozycja ślusarki musi mieć identyfikator i poprawną grupę.');
        return;
      }
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      let body: Record<string, unknown>;
      if (activeKey === 'sn-catalog') body = { action: 'replaceCatalog', catalog: value };
      else if (activeKey === 'door-catalog') body = { variants: value };
      else if (activeKey === 'obudowa-variants') body = { variants: value };
      else {
        const newIds = (value as SNRecord[]).map((entry) => String(entry?.id ?? '')).filter(Boolean);
        body = { records: value, deletedIds: originalIds.filter((id) => !newIds.includes(id)) };
      }
      const response = await fetch(active.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok || !data?.success) throw new Error(data?.error || 'Nie udało się zapisać bazy danych.');
      const savedValue = activeKey === 'sn-catalog'
        ? {
            producers: Array.isArray(data.producers) ? data.producers : value.producers,
            modelsByProducer: data.modelsByProducer || value.modelsByProducer,
          }
        : data[active.responseKey];
      const normalizedSaved = savedValue === undefined || savedValue === null ? value : savedValue;
      setValue(normalizedSaved);
      setOriginalIds(Array.isArray(normalizedSaved) ? normalizedSaved.map((entry: any) => String(entry?.id ?? '')).filter(Boolean) : []);
      setDirty(false);
      setNotice('Zmiany zapisano na serwerze.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd zapisu bazy danych.');
    } finally {
      setSaving(false);
    }
  };

  const openEditor = (kind: EditorKind, item?: Record<string, any>, parent?: string) => {
    let next: Record<string, any>;
    if (item) next = { ...item };
    else if (kind === 'producer') next = { name: '' };
    else if (kind === 'model') next = { name: '' };
    else if (kind === 'door') next = { id: makeId('door_variant'), grupa: 'NZ', numer: '', wymiarZewnetrzny: '', swiatloOtworu: '', kolor: '', kraty: '', opis: '' };
    else if (kind === 'obudowa') next = { id: makeId('obudowa_variant'), type: 'NZ', name: '', width: '', depth: '', height: '2.66', heightTypeLabel: 'Wysokość zewnętrzna obudowy', isCustom: true };
    else next = { id: makeId('sn'), type: 'SIEMENS', category: 'TO_DELIVER', rodzaj: '', ilosc: 1, terminDostawy: '', dostarczono: false, nrZamowienia: '', projekt: '', linkedOrderId: '', lokalizacja: '' };
    const originalId = kind === 'producer' || kind === 'model' ? item?.name : item?.id;
    setEditor({ kind, value: next, originalId: originalId ? String(originalId) : undefined, parent });
  };

  const updateEditor = (key: string, nextValue: any) => {
    setEditor((current) => current ? { ...current, value: { ...current.value, [key]: nextValue } } : current);
  };

  const commitEditor = () => {
    if (!editor || !value) return;
    const draft = { ...editor.value };
    if (editor.kind === 'producer') {
      const name = String(draft.name || '').trim();
      if (!name) { setError('Wpisz nazwę producenta.'); return; }
      const currentProducers: string[] = value.producers || [];
      const duplicate = currentProducers.some((entry) => entry.toLocaleLowerCase('pl') === name.toLocaleLowerCase('pl') && entry !== editor.originalId);
      if (duplicate) { setError('Producent o takiej nazwie już istnieje.'); return; }
      const oldName = editor.originalId;
      const producers = oldName
        ? currentProducers.map((entry) => entry === oldName ? name : entry)
        : [...currentProducers, name];
      const modelsByProducer = { ...(value.modelsByProducer || {}) };
      if (oldName && oldName !== name) {
        modelsByProducer[name] = modelsByProducer[oldName] || [];
        delete modelsByProducer[oldName];
      }
      if (!modelsByProducer[name]) modelsByProducer[name] = [];
      setValue({ producers, modelsByProducer });
      setExpandedProducers((current) => current.map((entry) => entry === oldName ? name : entry).concat(oldName ? [] : [name]));
    } else if (editor.kind === 'model') {
      const name = String(draft.name || '').trim();
      const parent = editor.parent || '';
      if (!name || !parent) { setError('Wpisz nazwę modelu.'); return; }
      const models = [...(value.modelsByProducer[parent] || [])] as string[];
      if (models.some((entry) => entry.toLocaleLowerCase('pl') === name.toLocaleLowerCase('pl') && entry !== editor.originalId)) {
        setError('Ten model jest już przypisany do wybranego producenta.');
        return;
      }
      const nextModels = editor.originalId
        ? models.map((entry) => entry === editor.originalId ? name : entry)
        : [...models, name];
      setValue({ ...value, modelsByProducer: { ...value.modelsByProducer, [parent]: nextModels } });
    } else if (editor.kind === 'door') {
      const item = draft as DoorVariant;
      if (!String(item.id || '').trim()) { setError('Brakuje identyfikatora pozycji.'); return; }
      const rows = [...(value as DoorVariant[])];
      const index = rows.findIndex((entry) => entry.id === item.id);
      if (index >= 0) rows[index] = item;
      else rows.push(item);
      setValue(rows);
    } else if (editor.kind === 'obudowa') {
      const item = { ...draft, type: draft.type, name: String(draft.name || '').trim(), width: Number(draft.width), depth: Number(draft.depth), height: Number(draft.height), isCustom: true } as ObudowaVariant;
      if (!item.name || !['BEK', 'NZ'].includes(item.type) || item.width <= 0 || item.depth <= 0 || item.height <= 0 ||
          !Number.isFinite(item.width) || !Number.isFinite(item.depth) || !Number.isFinite(item.height)) {
        setError('Uzupełnij nazwę, typ oraz dodatnie wymiary obudowy.');
        return;
      }
      const rows = [...(value as ObudowaVariant[])];
      const index = rows.findIndex((entry) => entry.id === item.id);
      if (index >= 0) rows[index] = item;
      else rows.push(item);
      setValue(rows);
    } else {
      const item = { ...draft, ilosc: Math.max(0, Number(draft.ilosc) || 0) } as SNRecord;
      if (!item.id || !['SIEMENS', 'XIRIA', 'RM_AIRSET', 'RM_AIRSET_STOEN'].includes(item.type) ||
          !['DELIVERED', 'TO_DELIVER', 'WAREHOUSE'].includes(item.category)) {
        setError('Sprawdź typ rozdzielnicy i kategorię magazynową.');
        return;
      }
      const rows = [...(value as SNRecord[])];
      const index = rows.findIndex((entry) => entry.id === item.id);
      if (index >= 0) rows[index] = item;
      else rows.push(item);
      setValue(rows);
    }
    setDirty(true);
    setNotice('');
    setError('');
    setEditor(null);
  };

  const removeProducer = (producer: string) => {
    if (!window.confirm('Usunąć producenta „' + producer + '” wraz z przypisanymi modelami ze wspólnego słownika?')) return;
    const producers = (value.producers || []).filter((entry: string) => entry !== producer);
    const modelsByProducer = { ...value.modelsByProducer };
    delete modelsByProducer[producer];
    setValue({ producers, modelsByProducer });
    setDirty(true);
    setNotice('');
  };

  const removeModel = (producer: string, model: string) => {
    if (!window.confirm('Usunąć model „' + model + '” producenta ' + producer + '?')) return;
    setValue({ ...value, modelsByProducer: { ...value.modelsByProducer, [producer]: (value.modelsByProducer[producer] || []).filter((entry: string) => entry !== model) } });
    setDirty(true);
    setNotice('');
  };

  const removeRow = (id: string, label: string) => {
    if (!window.confirm('Usunąć pozycję „' + label + '” z katalogu?')) return;
    setValue((current: any[]) => current.filter((entry) => String(entry.id) !== String(id)));
    setDirty(true);
    setNotice('');
  };

  const filteredDoors = useMemo(() => {
    const rows = Array.isArray(value) ? value as DoorVariant[] : [];
    const query = search.trim().toLocaleLowerCase('pl');
    return rows.filter((entry) => !query || [entry.grupa, entry.numer, entry.wymiarZewnetrzny, entry.swiatloOtworu, entry.kolor, entry.kraty, entry.opis].some((field) => String(field || '').toLocaleLowerCase('pl').includes(query)));
  }, [value, search]);

  const filteredObudowy = useMemo(() => {
    const rows = Array.isArray(value) ? value as ObudowaVariant[] : [];
    const query = search.trim().toLocaleLowerCase('pl');
    return rows.filter((entry) => !query || [entry.type, entry.name, entry.width, entry.depth, entry.height].some((field) => String(field ?? '').toLocaleLowerCase('pl').includes(query)));
  }, [value, search]);

  const filteredSNRecords = useMemo(() => {
    const rows = Array.isArray(value) ? value as SNRecord[] : [];
    const query = search.trim().toLocaleLowerCase('pl');
    return rows.filter((entry) => {
      if (snTypeFilter !== 'ALL' && entry.type !== snTypeFilter) return false;
      if (snCategoryFilter !== 'ALL' && entry.category !== snCategoryFilter) return false;
      return !query || [entry.rodzaj, entry.terminDostawy, entry.nrZamowienia, entry.projekt, entry.lokalizacja, entry.type].some((field) => String(field || '').toLocaleLowerCase('pl').includes(query));
    });
  }, [value, search, snTypeFilter, snCategoryFilter]);

  const count = Array.isArray(value) ? value.length : Array.isArray(value?.producers) ? value.producers.length : 0;

  if (!isOpen) return null;

  const renderLabel = (label: string, content: React.ReactNode, optional = false) => (
    <label className="block text-xs font-semibold text-slate-700">
      {label}{optional && <span className="ml-1 font-normal text-slate-400">(opcjonalnie)</span>}
      {content}
    </label>
  );

  const textField = (key: string, label: string, optional = false, type = 'text') => renderLabel(label,
    <input className={inputClass} type={type} value={String(editor?.value[key] ?? '')} onChange={(event) => updateEditor(key, type === 'number' ? (event.target.value === '' ? '' : Number(event.target.value)) : event.target.value)} />,
    optional
  );

  const selectField = (key: string, label: string, options: { value: string; label: string }[]) => renderLabel(label,
    <select className={selectClass} value={String(editor?.value[key] ?? '')} onChange={(event) => updateEditor(key, event.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Bazy danych ENCO FLOW">
      <section className="flex max-h-[94vh] w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4 sm:px-6">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-blue-50 p-2.5 text-blue-700"><Database className="h-5 w-5" /></span>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Bazy danych</h2>
              <p className="mt-1 text-xs text-slate-500">Wspólne słowniki i katalogi wykorzystywane w ENCO Flow</p>
            </div>
          </div>
          <button type="button" onClick={requestClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Zamknij"><X className="h-5 w-5" /></button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[275px_minmax(0,1fr)]">
          <aside className="max-h-52 space-y-1 overflow-y-auto border-b border-slate-200 bg-white p-3 md:max-h-none md:border-b-0 md:border-r">
            <button type="button" onClick={() => { if (dirty && !window.confirm('Masz niezapisane zmiany. Przejść do bazy klientów bez zapisywania?')) return; onClose(); onOpenCustomers(); }} className="flex w-full items-center gap-3 rounded-xl border border-transparent px-3 py-3 text-left hover:border-slate-200 hover:bg-slate-50">
              <Building2 className="h-4 w-4 shrink-0 text-slate-600" />
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-800">Baza klientów</span><span className="mt-0.5 block text-[11px] text-slate-500">Firmy i osoby kontaktowe</span></span>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>
            <div className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">Słowniki i katalogi</div>
            {DATABASES.map((database) => {
              const Icon = database.icon;
              return <button key={database.key} type="button" onClick={() => selectDatabase(database.key)} className={'flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition-colors ' + (activeKey === database.key ? 'border-blue-200 bg-blue-50 text-blue-800' : 'border-transparent text-slate-700 hover:border-slate-200 hover:bg-slate-50')}>
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 text-sm font-semibold leading-snug">{database.title}</span>
                {activeKey === database.key && <ChevronRight className="h-4 w-4 shrink-0" />}
              </button>;
            })}
          </aside>

          <main className="flex min-h-0 flex-col overflow-hidden">
            <div className="border-b border-slate-200 bg-white px-5 py-4 sm:px-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h3 className="text-sm font-bold text-slate-900">{active.title}</h3><p className="mt-1 text-xs leading-relaxed text-slate-500">{active.description}</p></div>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={loading || saving} onClick={refresh} className={buttonBase + ' border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}><RefreshCw className={'h-3.5 w-3.5 ' + (loading ? 'animate-spin' : '')} />Odśwież</button>
                  <button type="button" disabled={loading || saving || !dirty} onClick={() => void saveDatabase()} className={buttonBase + ' border-blue-600 bg-blue-600 text-white hover:bg-blue-700'}><Save className="h-3.5 w-3.5" />{saving ? 'Zapisywanie…' : dirty ? 'Zapisz zmiany' : 'Zapisano'}</button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[11px] text-slate-500"><span className="rounded-full bg-slate-100 px-2 py-1 font-semibold text-slate-700">{count} {activeKey === 'sn-catalog' ? 'producentów' : 'rekordów'}</span>{dirty ? <span className="font-semibold text-amber-700">Niezapisane zmiany</span> : <span className="text-emerald-700">Dane zgodne z serwerem</span>}</div>
                {activeKey !== 'sn-catalog' && <div className="relative min-w-48 flex-1 sm:max-w-xs"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Szukaj w katalogu…" className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs outline-none focus:border-blue-500" /></div>}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              {loading ? <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">Ładowanie danych…</div> : value === null ? <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">Nie udało się załadować katalogu. Użyj przycisku „Odśwież”, aby spróbować ponownie.</div> : (
                <>
                  {activeKey === 'sn-catalog' && <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-bold text-slate-900">Producenci rozdzielnic SN</h4><p className="mt-1 text-xs text-slate-500">Każdy producent ma własną listę dostępnych modeli.</p></div><button type="button" onClick={() => openEditor('producer')} className={buttonBase + ' border-blue-600 bg-blue-600 text-white hover:bg-blue-700'}><Plus className="h-4 w-4" />Dodaj producenta</button></div>
                    {(value.producers || []).map((producer: string) => {
                      const models: string[] = value.modelsByProducer?.[producer] || [];
                      const expanded = expandedProducers.includes(producer);
                      return <article key={producer} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                          <button type="button" onClick={() => setExpandedProducers((current) => expanded ? current.filter((entry) => entry !== producer) : [...current, producer])} className="flex min-w-0 flex-1 items-center gap-2 text-left"><span className="rounded-lg bg-blue-50 p-2 text-blue-700"><CircuitBoard className="h-4 w-4" /></span><span className="min-w-0"><span className="block truncate text-sm font-bold text-slate-900">{producer}</span><span className="block text-[11px] text-slate-500">{models.length} {models.length === 1 ? 'model' : 'modeli'}</span></span>{expanded ? <ChevronUp className="ml-auto h-4 w-4 text-slate-400" /> : <ChevronDown className="ml-auto h-4 w-4 text-slate-400" />}</button>
                          <button type="button" onClick={() => openEditor('producer', { name: producer })} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-blue-700" title="Edytuj producenta"><Pencil className="h-4 w-4" /></button>
                          <button type="button" onClick={() => removeProducer(producer)} className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700" title="Usuń producenta"><Trash2 className="h-4 w-4" /></button>
                        </div>
                        {expanded && <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3"><div className="mb-2 flex items-center justify-between gap-2"><p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Modele producenta</p><button type="button" onClick={() => openEditor('model', undefined, producer)} className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"><Plus className="h-3.5 w-3.5" />Dodaj model</button></div><div className="flex flex-wrap gap-2">{models.map((model) => <div key={model} className="inline-flex max-w-full items-center gap-1 rounded-lg border border-slate-200 bg-white py-1 pl-3 pr-1"><span className="break-all text-xs font-medium text-slate-800">{model}</span><button type="button" onClick={() => openEditor('model', { name: model }, producer)} className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700" title="Edytuj model"><Pencil className="h-3.5 w-3.5" /></button><button type="button" onClick={() => removeModel(producer, model)} className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700" title="Usuń model"><Trash2 className="h-3.5 w-3.5" /></button></div>)}{models.length === 0 && <p className="text-xs text-slate-500">Brak modeli. Dodaj pierwszy model dla tego producenta.</p>}</div></div>}
                      </article>;
                    })}
                    {(value.producers || []).length === 0 && <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center"><CircuitBoard className="mx-auto mb-2 h-8 w-8 text-slate-300" /><p className="text-sm font-semibold text-slate-700">Brak producentów w słowniku</p><p className="mt-1 text-xs text-slate-500">Dodaj producenta, a następnie przypisz do niego modele.</p></div>}
                  </section>}

                  {activeKey === 'door-catalog' && <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-bold text-slate-900">Warianty ślusarki</h4><p className="mt-1 text-xs text-slate-500">Dane prezentowane w tabeli, a edytowane w osobnym formularzu.</p></div><button type="button" onClick={() => openEditor('door')} className={buttonBase + ' border-blue-600 bg-blue-600 text-white hover:bg-blue-700'}><Plus className="h-4 w-4" />Dodaj wariant</button></div>
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[850px] border-collapse text-left"><thead className="bg-slate-100"><tr>{['Grupa','Nr','Wymiar zewnętrzny','Światło otworu','Kolor','Kraty','Opis','Akcje'].map((head) => <th key={head} className="border-b border-slate-200 px-3 py-3 text-[11px] font-bold uppercase tracking-wide text-slate-600">{head}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{filteredDoors.map((entry) => <tr key={entry.id} className="hover:bg-blue-50/40"><td className="px-3 py-3"><span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-700">{entry.grupa}</span></td><td className="px-3 py-3 text-xs font-semibold text-slate-900">{entry.numer || '—'}</td><td className="px-3 py-3 text-xs text-slate-700">{entry.wymiarZewnetrzny || '—'}</td><td className="px-3 py-3 text-xs text-slate-700">{entry.swiatloOtworu || '—'}</td><td className="px-3 py-3 text-xs text-slate-700">{entry.kolor || '—'}</td><td className="px-3 py-3 text-xs text-slate-700">{entry.kraty || '—'}</td><td className="max-w-xs px-3 py-3 text-xs text-slate-700">{entry.opis || '—'}</td><td className="whitespace-nowrap px-3 py-3"><div className="flex items-center gap-1"><button type="button" onClick={() => openEditor('door', entry)} className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 hover:text-blue-700" title="Edytuj"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => openEditor('door', { ...entry, id: makeId('door_variant'), numer: entry.numer ? entry.numer + ' kopia' : '' })} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" title="Duplikuj"><Copy className="h-4 w-4" /></button><button type="button" onClick={() => removeRow(entry.id, entry.numer || entry.wymiarZewnetrzny || entry.grupa)} className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700" title="Usuń"><Trash2 className="h-4 w-4" /></button></div></td></tr>)}{filteredDoors.length === 0 && <tr><td colSpan={8} className="p-10 text-center text-xs text-slate-500">Brak wariantów pasujących do wyszukiwania.</td></tr>}</tbody></table></div></div>
                  </section>}

                  {activeKey === 'obudowa-variants' && <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-bold text-slate-900">Niestandardowe wymiary obudów</h4><p className="mt-1 text-xs text-slate-500">Oddzielne oznaczenia BEK i NZ, z kompletem wymiarów.</p></div><button type="button" onClick={() => openEditor('obudowa')} className={buttonBase + ' border-blue-600 bg-blue-600 text-white hover:bg-blue-700'}><Plus className="h-4 w-4" />Dodaj wariant</button></div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">BEK</p><p className="mt-1 text-2xl font-bold text-slate-900">{(value as ObudowaVariant[]).filter((entry) => entry.type === 'BEK').length}</p><p className="text-xs text-slate-500">wariantów obudowy wewnętrznej</p></div><div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">NZ</p><p className="mt-1 text-2xl font-bold text-slate-900">{(value as ObudowaVariant[]).filter((entry) => entry.type === 'NZ').length}</p><p className="text-xs text-slate-500">wariantów obudowy zewnętrznej</p></div></div>
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[680px] border-collapse text-left"><thead className="bg-slate-100"><tr>{['Typ','Nazwa wariantu','Szerokość','Głębokość','Wysokość','Opis wysokości','Akcje'].map((head) => <th key={head} className="border-b border-slate-200 px-3 py-3 text-[11px] font-bold uppercase tracking-wide text-slate-600">{head}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{filteredObudowy.map((entry) => <tr key={entry.id} className="hover:bg-blue-50/40"><td className="px-3 py-3"><span className={'rounded-md px-2 py-1 text-[11px] font-bold ' + (entry.type === 'BEK' ? 'bg-violet-50 text-violet-700' : 'bg-blue-50 text-blue-700')}>{entry.type}</span></td><td className="px-3 py-3 text-xs font-semibold text-slate-900">{entry.name}</td><td className="px-3 py-3 text-xs text-slate-700">{formatDimension(entry.width)}</td><td className="px-3 py-3 text-xs text-slate-700">{formatDimension(entry.depth)}</td><td className="px-3 py-3 text-xs text-slate-700">{formatDimension(entry.height)}</td><td className="px-3 py-3 text-xs text-slate-600">{entry.heightTypeLabel || '—'}</td><td className="whitespace-nowrap px-3 py-3"><div className="flex items-center gap-1"><button type="button" onClick={() => openEditor('obudowa', entry)} className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 hover:text-blue-700" title="Edytuj"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => openEditor('obudowa', { ...entry, id: makeId('obudowa_variant'), name: entry.name + ' kopia' })} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" title="Duplikuj"><Copy className="h-4 w-4" /></button><button type="button" onClick={() => removeRow(entry.id, entry.name)} className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700" title="Usuń"><Trash2 className="h-4 w-4" /></button></div></td></tr>)}{filteredObudowy.length === 0 && <tr><td colSpan={7} className="p-10 text-center text-xs text-slate-500">Brak wariantów pasujących do wyszukiwania.</td></tr>}</tbody></table></div></div>
                  </section>}

                  {activeKey === 'sn-switchgear' && <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-bold text-slate-900">Rejestr rozdzielnic SN</h4><p className="mt-1 text-xs text-slate-500">Zarządzanie rekordami magazynowymi i dostawami.</p></div><button type="button" onClick={() => openEditor('sn-record')} className={buttonBase + ' border-blue-600 bg-blue-600 text-white hover:bg-blue-700'}><Plus className="h-4 w-4" />Dodaj rekord</button></div>
                    <div className="flex flex-wrap gap-2"><select aria-label="Filtr typu rozdzielnicy" value={snTypeFilter} onChange={(event) => setSnTypeFilter(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><option value="ALL">Wszystkie typy</option>{SN_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}</select><select aria-label="Filtr kategorii magazynowej" value={snCategoryFilter} onChange={(event) => setSnCategoryFilter(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><option value="ALL">Wszystkie kategorie</option>{SN_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}</select><span className="self-center text-xs text-slate-500">Widoczne: {filteredSNRecords.length} / {(value as SNRecord[]).length}</span></div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3"><div className="rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="text-[11px] font-semibold text-amber-800">Do dostarczenia</p><p className="mt-1 text-xl font-bold text-amber-950">{(value as SNRecord[]).filter((entry) => entry.category === 'TO_DELIVER').length}</p></div><div className="rounded-lg border border-blue-200 bg-blue-50 p-3"><p className="text-[11px] font-semibold text-blue-800">Dostarczone</p><p className="mt-1 text-xl font-bold text-blue-950">{(value as SNRecord[]).filter((entry) => entry.category === 'DELIVERED').length}</p></div><div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p className="text-[11px] font-semibold text-emerald-800">Wolne na magazynie</p><p className="mt-1 text-xl font-bold text-emerald-950">{(value as SNRecord[]).filter((entry) => entry.category === 'WAREHOUSE').length}</p></div></div>
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[1000px] border-collapse text-left"><thead className="bg-slate-100"><tr>{['Typ','Kategoria','Rodzaj / konfiguracja','Ilość','Termin dostawy','Nr zamówienia','Projekt / ZL','Lokalizacja','Akcje'].map((head) => <th key={head} className="border-b border-slate-200 px-3 py-3 text-[11px] font-bold uppercase tracking-wide text-slate-600">{head}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{filteredSNRecords.map((entry) => <tr key={entry.id} className="hover:bg-blue-50/40"><td className="px-3 py-3 text-xs font-semibold text-slate-900">{SN_TYPES.find((type) => type.value === entry.type)?.label || entry.type}</td><td className="px-3 py-3 text-xs text-slate-700">{SN_CATEGORIES.find((category) => category.value === entry.category)?.label || entry.category}</td><td className="max-w-sm px-3 py-3 text-xs text-slate-800">{entry.rodzaj || '—'}</td><td className="px-3 py-3 text-xs font-semibold text-slate-800">{entry.ilosc}</td><td className="px-3 py-3 text-xs text-slate-700">{entry.terminDostawy || '—'}</td><td className="px-3 py-3 text-xs text-slate-700">{entry.nrZamowienia || '—'}</td><td className="px-3 py-3 text-xs text-slate-700">{entry.projekt || '—'}</td><td className="px-3 py-3 text-xs text-slate-700">{entry.lokalizacja || '—'}</td><td className="whitespace-nowrap px-3 py-3"><div className="flex items-center gap-1"><button type="button" onClick={() => openEditor('sn-record', entry)} className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 hover:text-blue-700" title="Edytuj"><Pencil className="h-4 w-4" /></button><button type="button" onClick={() => openEditor('sn-record', { ...entry, id: makeId('sn'), nrZamowienia: entry.nrZamowienia ? entry.nrZamowienia + ' kopia' : '' })} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" title="Duplikuj"><Copy className="h-4 w-4" /></button><button type="button" onClick={() => removeRow(entry.id, entry.rodzaj || entry.id)} className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700" title="Usuń"><Trash2 className="h-4 w-4" /></button></div></td></tr>)}{filteredSNRecords.length === 0 && <tr><td colSpan={9} className="p-10 text-center text-xs text-slate-500">Brak rekordów pasujących do filtrów.</td></tr>}</tbody></table></div></div>
                  </section>}
                </>
              )}

              {error && <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700"><AlertCircle className="h-4 w-4 shrink-0" />{error}</div>}
              {notice && <div role="status" className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-700"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
            </div>
          </main>
        </div>

        <footer className="flex justify-end border-t border-slate-200 bg-white px-5 py-3"><button type="button" onClick={requestClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Zamknij</button></footer>
      </section>

      {editor && <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true" aria-label="Edycja rekordu bazy danych"><form onSubmit={(event) => { event.preventDefault(); commitEditor(); }} className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><div><h3 className="text-base font-bold text-slate-900">{editor.kind === 'producer' ? (editor.originalId ? 'Edytuj producenta' : 'Dodaj producenta') : editor.kind === 'model' ? (editor.originalId ? 'Edytuj model' : 'Dodaj model') : editor.kind === 'door' ? (editor.originalId ? 'Edytuj wariant ślusarki' : 'Dodaj wariant ślusarki') : editor.kind === 'obudowa' ? (editor.originalId ? 'Edytuj wariant obudowy' : 'Dodaj wariant obudowy') : (editor.originalId ? 'Edytuj rekord rozdzielnicy' : 'Dodaj rekord rozdzielnicy')}</h3><p className="mt-1 text-xs text-slate-500">Pola są opisane nazwami używanymi w ENCO Flow.</p></div><button type="button" onClick={() => setEditor(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Zamknij"><X className="h-5 w-5" /></button></header>
        <div className="grid max-h-[65vh] grid-cols-1 gap-4 overflow-y-auto p-5 sm:grid-cols-2">
          {editor.kind === 'producer' && textField('name', 'Nazwa producenta')}
          {editor.kind === 'model' && <><div className="sm:col-span-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">Producent: <strong>{editor.parent}</strong></div><div className="sm:col-span-2">{textField('name', 'Nazwa modelu')}</div></>}
          {editor.kind === 'door' && <>
            {selectField('grupa', 'Grupa', [{ value: 'NZ', label: 'NZ' }, { value: 'NZ — rama BEK', label: 'NZ — rama BEK' }, { value: 'BEK', label: 'BEK' }])}
            {textField('numer', 'Numer / oznaczenie', true)}
            {textField('wymiarZewnetrzny', 'Wymiar zewnętrzny', true)}
            {textField('swiatloOtworu', 'W świetle otworu', true)}
            {textField('kolor', 'Kolor', true)}
            {textField('kraty', 'Kraty', true)}
            <div className="sm:col-span-2">{renderLabel('Opis', <textarea className={inputClass} rows={3} value={String(editor.value.opis ?? '')} onChange={(event) => updateEditor('opis', event.target.value)} /> , true)}</div>
          </>}
          {editor.kind === 'obudowa' && <>
            {renderLabel('Typ obudowy', <select className={selectClass} value={String(editor.value.type)} onChange={(event) => { const nextType = event.target.value; updateEditor('type', nextType); if (editor.value.heightTypeLabel === 'Wysokość zewnętrzna obudowy' || editor.value.heightTypeLabel === 'Wysokość wewnętrzna pomieszczeń' || !editor.value.heightTypeLabel) updateEditor('heightTypeLabel', nextType === 'BEK' ? 'Wysokość wewnętrzna pomieszczeń' : 'Wysokość zewnętrzna obudowy'); if (Number(editor.value.height) === 2.66 || Number(editor.value.height) === 2.4) updateEditor('height', nextType === 'BEK' ? 2.4 : 2.66); }}><option value="NZ">NZ — obudowa zewnętrzna</option><option value="BEK">BEK — obudowa wewnętrzna</option></select>)}
            {textField('name', 'Nazwa wariantu')}
            {textField('width', 'Szerokość [m]', false, 'number')}
            {textField('depth', 'Głębokość [m]', false, 'number')}
            {textField('height', 'Wysokość [m]', false, 'number')}
            <div className="sm:col-span-2">{textField('heightTypeLabel', 'Opis rodzaju wysokości', true)}</div>
            <div className="sm:col-span-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">Wymiary zapisujemy w metrach, np. 2,10 oznacza 2,10 m. Warianty dodane tutaj są oznaczane jako niestandardowe.</div>
          </>}
          {editor.kind === 'sn-record' && <>
            {selectField('type', 'Typ rozdzielnicy', SN_TYPES.map((entry) => ({ value: entry.value, label: entry.label })))}
            {selectField('category', 'Kategoria magazynowa', SN_CATEGORIES.map((entry) => ({ value: entry.value, label: entry.label })))}
            <div className="sm:col-span-2">{textField('rodzaj', 'Rodzaj / konfiguracja')}</div>
            {textField('ilosc', 'Ilość', false, 'number')}
            {textField('terminDostawy', 'Termin dostawy', true)}
            {textField('nrZamowienia', 'Nr zamówienia', true)}
            {textField('projekt', 'Projekt / ZL', true)}
            {textField('lokalizacja', 'Lokalizacja', true)}
            <div className="sm:col-span-2">{textField('linkedOrderId', 'ID powiązanego zlecenia', true)}</div>
            <div className="sm:col-span-2">{renderLabel('Dostarczono', <select className={selectClass} value={String(Boolean(editor.value.dostarczono))} onChange={(event) => updateEditor('dostarczono', event.target.value === 'true')}><option value="false">Nie</option><option value="true">Tak</option></select>, true)}</div>
          </>}
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3"><button type="button" onClick={() => setEditor(null)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Anuluj</button><button type="submit" className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"><Save className="h-4 w-4" />Zatwierdź</button></footer>
      </form></div>}
    </div>
  );
};
