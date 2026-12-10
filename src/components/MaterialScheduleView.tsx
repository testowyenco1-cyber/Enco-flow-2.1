import React, { useMemo, useState } from 'react';
import type { DoorOrder, ItemStatus, Order } from '../types/enco';
import { getDepartureDateUrgency, ORDER_STATUS_META } from '../types/enco';
import { buildMaterialScheduleRows, type MaterialScheduleRow } from '../../shared/domain/materialSchedule';
import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Search,
  Table2,
  X,
} from 'lucide-react';

interface MaterialScheduleViewProps {
  orders: Order[];
  doorOrders?: DoorOrder[];
  onSelectOrder: (orderId: string) => void;
  onBackToOrders?: () => void;
}

type ScheduleFilter = 'all' | 'upcoming14' | 'in_progress' | 'ready' | 'attention';

const SCHEDULE_COLUMNS: Array<{ key: string; label: string; minWidth: string }> = [
  { key: 'col1', label: 'Data wyjazdu/gotowości', minWidth: 'min-w-[125px]' },
  { key: 'col2', label: 'Nazwa tematu', minWidth: 'min-w-[200px]' },
  { key: 'col3', label: 'Typ stacji', minWidth: 'min-w-[130px]' },
  { key: 'col4', label: 'Nr ZL', minWidth: 'min-w-[110px]' },
  { key: 'col5', label: 'SN', minWidth: 'min-w-[165px]' },
  { key: 'col6', label: 'Drzwi', minWidth: 'min-w-[155px]' },
  { key: 'col7', label: 'Wkładki bezpiecznikowe', minWidth: 'min-w-[140px]' },
  { key: 'col8', label: 'NN', minWidth: 'min-w-[140px]' },
  { key: 'col9', label: 'Nr NN', minWidth: 'min-w-[105px]' },
  { key: 'col10', label: 'Szafka', minWidth: 'min-w-[160px]' },
  { key: 'col11', label: 'Przekładniki, sensory', minWidth: 'min-w-[175px]' },
  { key: 'col12', label: 'CPZ, SZK (kpl)', minWidth: 'min-w-[130px]' },
  { key: 'col13', label: 'Most kablowy SN', minWidth: 'min-w-[155px]' },
  { key: 'col14', label: 'Pokrywy/wkłady', minWidth: 'min-w-[170px]' },
  { key: 'col15', label: 'Kombajn/inne', minWidth: 'min-w-[160px]' },
  { key: 'col16', label: 'Opisy', minWidth: 'min-w-[180px]' },
];

function getCellTone(status: ItemStatus): string {
  switch (status) {
    case 'READY':
      return 'text-emerald-800 font-semibold';
    case 'PROBLEM':
      return 'text-rose-700 font-semibold';
    case 'IN_PROGRESS':
      return 'text-amber-800 font-medium';
    case 'ORDERED':
      return 'text-blue-800 font-medium';
    default:
      return 'text-slate-700';
  }
}

function getStatusDotLabel(status: ItemStatus): string {
  switch (status) {
    case 'READY':
      return 'Gotowe';
    case 'PROBLEM':
      return 'Problem';
    case 'IN_PROGRESS':
      return 'W realizacji';
    case 'ORDERED':
      return 'Zlecone';
    case 'NOT_APPLICABLE':
      return 'Nie dotyczy';
    default:
      return 'Nie zlecone';
  }
}

export const MaterialScheduleView: React.FC<MaterialScheduleViewProps> = ({
  orders,
  doorOrders = [],
  onSelectOrder,
  onBackToOrders,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<ScheduleFilter>('all');
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});

  const rows = useMemo<MaterialScheduleRow[]>(
    () => buildMaterialScheduleRows(orders, doorOrders),
    [orders, doorOrders],
  );

  const isWithin14Days = (row: MaterialScheduleRow): boolean => {
    if (!row.col1DataWyjazduRaw || row.orderStatus === 'READY') return false;
    const urgency = getDepartureDateUrgency(row.col1DataWyjazduRaw, false);
    return urgency.status === 'overdue' || (urgency.daysDiff >= 0 && urgency.daysDiff <= 14);
  };

  const counts = useMemo(() => {
    let upcoming14 = 0;
    let inProgress = 0;
    let ready = 0;
    let attention = 0;
    for (const row of rows) {
      if (isWithin14Days(row)) upcoming14 += 1;
      if (row.orderStatus === 'IN_PROGRESS') inProgress += 1;
      if (row.orderStatus === 'READY') ready += 1;
      if (
        row.orderStatus === 'PROBLEM' ||
        (row.col1DataWyjazduRaw &&
          row.orderStatus !== 'READY' &&
          getDepartureDateUrgency(row.col1DataWyjazduRaw, false).status === 'overdue')
      ) {
        attention += 1;
      }
    }
    return { all: rows.length, upcoming14, inProgress, ready, attention };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows
      .filter((row) => {
        if (filterMode === 'upcoming14' && !isWithin14Days(row)) return false;
        if (filterMode === 'in_progress' && row.orderStatus !== 'IN_PROGRESS') return false;
        if (filterMode === 'ready' && row.orderStatus !== 'READY') return false;
        if (
          filterMode === 'attention' &&
          row.orderStatus !== 'PROBLEM' &&
          !(
            row.col1DataWyjazduRaw &&
            row.orderStatus !== 'READY' &&
            getDepartureDateUrgency(row.col1DataWyjazduRaw, false).status === 'overdue'
          )
        ) {
          return false;
        }
        if (!q) return true;
        return [
          row.col1DataWyjazdu,
          row.col2NazwaTematu,
          row.client,
          row.col3TypStacji,
          row.col4NrZL,
          row.col5SN,
          row.col6Drzwi,
          row.col7WkladkiBezpiecznikowe,
          row.col8NN,
          row.col9NrNN,
          row.col10Szafka,
          row.col11PrzekladnikiSensory,
          row.col12CpzSzkKpl,
          row.col13MostKablowySN,
          row.col14PokrywyWklady,
          row.col15KombajnInne,
          row.col16Opisy,
        ].some((field) => String(field || '').toLowerCase().includes(q));
      })
      .sort((a, b) => {
        const dA = a.col1DataWyjazduRaw || '9999-99-99';
        const dB = b.col1DataWyjazduRaw || '9999-99-99';
        if (dA !== dB) return dA.localeCompare(dB);
        return a.col4NrZL.localeCompare(b.col4NrZL, 'pl', { numeric: true });
      });
  }, [rows, filterMode, searchQuery]);

  const toggleExpand = (orderId: string) => {
    setExpandedOrderIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const handleExportCsv = () => {
    const header = SCHEDULE_COLUMNS.map((c) => c.label);
    const escapeCell = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
    const body = filteredRows.map((row) =>
      [
        row.col1DataWyjazdu,
        row.col2NazwaTematu,
        row.col3TypStacji,
        row.col4NrZL,
        row.col5SN,
        row.col6Drzwi,
        row.col7WkladkiBezpiecznikowe,
        row.col8NN,
        row.col9NrNN,
        row.col10Szafka,
        row.col11PrzekladnikiSensory,
        row.col12CpzSzkKpl,
        row.col13MostKablowySN,
        row.col14PokrywyWklady,
        row.col15KombajnInne,
        row.col16Opisy,
      ]
        .map(escapeCell)
        .join(';'),
    );
    const csvContent = `\uFEFF${header.map(escapeCell).join(';')}\n${body.join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ENCO_Zestawienie_materialowe_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-5">
      {/* Header & Primary Toolbar */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>Plan realizacji</span>
              <span aria-hidden="true">/</span>
              <span>Widok 2</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Table2 className="w-5 h-5 text-slate-800 shrink-0" />
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                Zestawienie techniczno-materiałowe
              </h1>
            </div>
            <p className="text-xs text-slate-600 max-w-3xl">
              Wspólne zestawienie 16 kolumn zasilane bezpośrednio z kart zleceń i struktury stacji A–N. Rozwiń wiersz, aby zobaczyć szczegóły stacji i odbiory w Pyskowicach.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onBackToOrders && (
              <button
                type="button"
                onClick={onBackToOrders}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                Plan realizacji (Widok 1)
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRows.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Eksportuj CSV</span>
            </button>
          </div>
        </div>

        {/* Search & Segmented Filters */}
        <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3 pt-3 border-t border-slate-200">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Szukaj po ZL, temacie, SN, NN, szafce, drzwiach, wkładkach lub opisach..."
              className="w-full text-xs pl-9 pr-8 py-2 border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-1 focus:ring-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Wyczyść szukanie"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'all', label: `Wszystkie (${counts.all})` },
                { id: 'upcoming14', label: `Wyjazd ≤ 14 dni (${counts.upcoming14})` },
                { id: 'in_progress', label: `W realizacji (${counts.inProgress})` },
                { id: 'ready', label: `Gotowe (${counts.ready})` },
                { id: 'attention', label: `Wymaga uwagi (${counts.attention})` },
              ] as Array<{ id: ScheduleFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
                  filterMode === tab.id
                    ? 'bg-white text-slate-900 font-semibold shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 16-Column Data Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <Table2 className="w-9 h-9 text-slate-300 mx-auto" />
            <h2 className="text-sm font-semibold text-slate-800">
              Brak pozycji w zestawieniu dla wybranych kryteriów
            </h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Zmień frazę wyszukiwania lub przywróć widok wszystkich aktywnych zleceń.
            </p>
            {(searchQuery || filterMode !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilterMode('all');
                }}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Pokaż wszystkie pozycje
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <th className="w-9 px-2 py-2.5 text-center font-semibold border-r border-slate-200" aria-label="Rozwiń szczegóły stacji" />
                  {SCHEDULE_COLUMNS.map((col) => (
                    <th
                      key={col.key}
                      className={`px-3 py-2.5 font-semibold text-[11px] leading-tight border-r border-slate-200 last:border-r-0 ${col.minWidth}`}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredRows.map((row) => {
                  const isExpanded = Boolean(expandedOrderIds[row.orderId]);
                  const orderMeta = ORDER_STATUS_META[row.orderStatus];
                  return (
                    <React.Fragment key={row.orderId}>
                      <tr
                        onClick={() => toggleExpand(row.orderId)}
                        className={`transition-colors cursor-pointer ${
                          isExpanded ? 'bg-blue-50/40' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-2 py-2.5 text-center border-r border-slate-200 align-top">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(row.orderId);
                            }}
                            aria-expanded={isExpanded}
                            aria-label={`Rozwiń szczegóły ${row.col4NrZL}`}
                            className="p-0.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                          >
                            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          </button>
                        </td>

                        {/* 1. Data wyjazdu/gotowości */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          <div>{row.col1DataWyjazdu}</div>
                          <div className="text-[10px] font-sans text-slate-500 mt-0.5">{orderMeta?.label || row.orderStatus}</div>
                        </td>

                        {/* 2. Nazwa tematu */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top">
                          <div className="font-semibold text-slate-900">{row.col2NazwaTematu}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{row.client}</div>
                        </td>

                        {/* 3. Typ stacji */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top font-mono tabular-nums text-slate-800">
                          {row.col3TypStacji}
                        </td>

                        {/* 4. Nr ZL */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectOrder(row.orderId);
                            }}
                            className="font-mono tabular-nums font-bold text-blue-700 hover:text-blue-900 hover:underline cursor-pointer"
                            title="Otwórz szczegółową kartę zlecenia (Widok 3)"
                          >
                            {row.col4NrZL}
                          </button>
                        </td>

                        {/* 5. SN */}
                        <td className={`px-3 py-2.5 border-r border-slate-200 align-top ${getCellTone(row.col5SNStatus)}`}>
                          <div>{row.col5SN}</div>
                          <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                            {getStatusDotLabel(row.col5SNStatus)}
                          </div>
                        </td>

                        {/* 6. Drzwi */}
                        <td className={`px-3 py-2.5 border-r border-slate-200 align-top ${getCellTone(row.col6DrzwiStatus)}`}>
                          {row.col6Drzwi}
                        </td>

                        {/* 7. Wkładki bezpiecznikowe */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top font-mono tabular-nums text-slate-800">
                          {row.col7WkladkiBezpiecznikowe}
                        </td>

                        {/* 8. NN */}
                        <td className={`px-3 py-2.5 border-r border-slate-200 align-top ${getCellTone(row.col8NNStatus)}`}>
                          {row.col8NN}
                        </td>

                        {/* 9. Nr NN */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top font-mono tabular-nums text-slate-800">
                          {row.col9NrNN}
                        </td>

                        {/* 10. Szafka */}
                        <td className={`px-3 py-2.5 border-r border-slate-200 align-top ${getCellTone(row.col10SzafkaStatus)}`}>
                          {row.col10Szafka}
                        </td>

                        {/* 11. Przekładniki, sensory */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top text-slate-800">
                          {row.col11PrzekladnikiSensory}
                        </td>

                        {/* 12. CPZ, SZK (kpl) */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top text-slate-800">
                          {row.col12CpzSzkKpl}
                        </td>

                        {/* 13. Most kablowy SN */}
                        <td className={`px-3 py-2.5 border-r border-slate-200 align-top ${getCellTone(row.col13MostStatus)}`}>
                          {row.col13MostKablowySN}
                        </td>

                        {/* 14. Pokrywy/wkłady */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top text-slate-800">
                          {row.col14PokrywyWklady}
                        </td>

                        {/* 15. Kombajn/inne */}
                        <td className="px-3 py-2.5 border-r border-slate-200 align-top text-slate-800">
                          {row.col15KombajnInne}
                        </td>

                        {/* 16. Opisy */}
                        <td className="px-3 py-2.5 align-top text-slate-700">
                          {row.col16Opisy}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={17} className="px-5 py-4 border-t border-slate-200">
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="text-xs text-slate-700">
                                  <span className="font-semibold text-slate-900">
                                    Rozbicie stacji w zleceniu {row.col4NrZL}
                                  </span>
                                  <span className="mx-2 text-slate-400">·</span>
                                  <span className="tabular-nums">
                                    Liczba stacji: {row.stationCount}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onSelectOrder(row.orderId)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  <span>Otwórz kartę ZL</span>
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                {row.stations.map((st) => (
                                  <div
                                    key={st.stationId}
                                    className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                                      <div className="text-xs font-semibold text-slate-900">
                                        <span className="font-mono text-blue-700">{st.stationCode}</span>
                                        <span className="mx-1.5 text-slate-400">·</span>
                                        <span>{st.stationName}</span>
                                        <span className="mx-1.5 text-slate-400">·</span>
                                        <span className="font-mono text-slate-600">{st.stationSize}</span>
                                      </div>
                                      <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                                        Gotowe: {st.readyCount}/{st.totalItems} · Pyskowice: {st.pyskowiceCount}/{st.pyskowiceTotal}
                                      </div>
                                    </div>

                                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                                      <div>
                                        <dt className="text-slate-500">SN</dt>
                                        <dd className="font-medium text-slate-900">
                                          {st.snLabel} · {st.snPyskowice ? 'W Pyskowicach' : 'Oczekuje na Pyskowice'}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-slate-500">NN</dt>
                                        <dd className="font-medium text-slate-900">
                                          {st.nnLabel} · {st.nnPyskowice ? 'W Pyskowicach' : 'Oczekuje na Pyskowice'}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-slate-500">Drzwi</dt>
                                        <dd className="font-medium text-slate-900">{st.drzwiLabel}</dd>
                                      </div>
                                      <div>
                                        <dt className="text-slate-500">Telemechanika</dt>
                                        <dd className="font-medium text-slate-900">
                                          {st.szafkaLabel} · {st.szafkaPyskowice ? 'W Pyskowicach' : 'Oczekuje na Pyskowice'}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt className="text-slate-500">Most SN</dt>
                                        <dd className="font-medium text-slate-900">{st.mostLabel}</dd>
                                      </div>
                                      <div>
                                        <dt className="text-slate-500">Transformator</dt>
                                        <dd className="font-medium text-slate-900">
                                          {st.trafoLabel} · {st.trafoPyskowice ? 'W Pyskowicach' : 'Oczekuje na Pyskowice'}
                                        </dd>
                                      </div>
                                      <div className="sm:col-span-2">
                                        <dt className="text-slate-500">Pokrywy i wkłady</dt>
                                        <dd className="font-medium text-slate-900">{st.pokrywyWkladyLabel}</dd>
                                      </div>
                                    </dl>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
