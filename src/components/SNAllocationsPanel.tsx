import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, CheckCircle2, PackageCheck, RefreshCw, RotateCcw, Truck } from 'lucide-react';
import type { Order } from '../types/enco';
import type { UserRoleProfile } from '../types/userRole';

type SnAllocationStatus =
  | 'RESERVED'
  | 'SENT_TO_PYSKOWICE'
  | 'RECEIVED_PYSKOWICE'
  | 'INSTALLED'
  | 'DEMOUNTED'
  | 'CANCELLED';

interface SnAllocation {
  id: string;
  inventoryId: string;
  orderId: string;
  stationId: string;
  quantity: number;
  status: SnAllocationStatus;
  notes: string;
  inventoryType: string;
  inventoryDescription: string;
  orderNumber: string;
  projectName: string;
  stationCode: string;
  stationName: string;
  stationSize: string;
  createdAt: string;
  updatedAt: string;
}

interface SnInventoryRecord {
  id: string;
  type: string;
  category: 'DELIVERED' | 'TO_DELIVER' | 'WAREHOUSE';
  rodzaj: string;
  ilosc: number;
}

interface SnAvailability {
  inventoryId: string;
  totalQuantity: number;
  allocatedQuantity: number;
  availableQuantity: number;
}

interface Props {
  orders: Order[];
  records: SnInventoryRecord[];
  currentProfile: UserRoleProfile;
  refreshToken: number;
  onNavigateToOrder: (orderId: string) => void;
}

const STATUS_LABELS: Record<SnAllocationStatus, string> = {
  RESERVED: 'Zarezerwowano',
  SENT_TO_PYSKOWICE: 'Wysłano do Pyskowic',
  RECEIVED_PYSKOWICE: 'Przyjęto w Pyskowicach',
  INSTALLED: 'Zamontowano',
  DEMOUNTED: 'Zdemontowano — wróciło do magazynu',
  CANCELLED: 'Anulowano',
};

const STATUS_TONES: Record<SnAllocationStatus, string> = {
  RESERVED: 'border-amber-200 bg-amber-50 text-amber-800',
  SENT_TO_PYSKOWICE: 'border-blue-200 bg-blue-50 text-blue-800',
  RECEIVED_PYSKOWICE: 'border-violet-200 bg-violet-50 text-violet-800',
  INSTALLED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  DEMOUNTED: 'border-slate-200 bg-slate-100 text-slate-700',
  CANCELLED: 'border-rose-200 bg-rose-50 text-rose-700',
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('pl-PL');
}

export const SNAllocationsPanel: React.FC<Props> = ({
  orders,
  records,
  currentProfile,
  refreshToken,
  onNavigateToOrder,
}) => {
  const [allocations, setAllocations] = useState<SnAllocation[]>([]);
  const [availability, setAvailability] = useState<SnAvailability[]>([]);
  const [selectedInventoryId, setSelectedInventoryId] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [selectedStationId, setSelectedStationId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const departmentText = currentProfile.department.toLocaleLowerCase('pl');
  const canReserve = currentProfile.canEditAll || departmentText.includes('zaopatrzenie') || departmentText.includes('logistyka');
  const canOperatePyskowice = currentProfile.canEditAll || departmentText.includes('pyskowice');

  const activeOrders = useMemo(
    () => orders.filter((order) => !order.archivedAt && Array.isArray(order.stations) && order.stations.length > 0),
    [orders],
  );
  const warehouseRecords = useMemo(
    () => records.filter((record) => record.category === 'WAREHOUSE'),
    [records],
  );
  const availabilityById = useMemo(
    () => new Map(availability.map((entry) => [entry.inventoryId, entry])),
    [availability],
  );
  const allocatableRecords = useMemo(
    () => warehouseRecords.filter((record) => (availabilityById.get(record.id)?.availableQuantity ?? record.ilosc) > 0),
    [warehouseRecords, availabilityById],
  );
  const selectedOrder = activeOrders.find((order) => order.id === selectedOrderId);
  const selectedStations = selectedOrder?.stations || [];
  const selectedAvailability = selectedInventoryId ? availabilityById.get(selectedInventoryId) : undefined;
  const selectedStock = allocatableRecords.find((record) => record.id === selectedInventoryId);
  const availableQuantity = selectedAvailability?.availableQuantity ?? selectedStock?.ilosc ?? 0;

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [allocationsResponse, availabilityResponse] = await Promise.all([
        fetch('/api/sn-switchgear/allocations', { credentials: 'same-origin' }),
        fetch('/api/sn-switchgear/availability', { credentials: 'same-origin' }),
      ]);
      const [allocationsPayload, availabilityPayload] = await Promise.all([
        allocationsResponse.json().catch(() => null),
        availabilityResponse.json().catch(() => null),
      ]);
      if (!allocationsResponse.ok || !allocationsPayload?.success || !Array.isArray(allocationsPayload.allocations)) {
        throw new Error(allocationsPayload?.error || 'Nie udało się pobrać alokacji SN.');
      }
      if (!availabilityResponse.ok || !availabilityPayload?.success || !Array.isArray(availabilityPayload.availability)) {
        throw new Error(availabilityPayload?.error || 'Nie udało się pobrać dostępności magazynu SN.');
      }
      setAllocations(allocationsPayload.allocations);
      setAvailability(availabilityPayload.availability);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Błąd pobierania alokacji SN.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadData(); }, [refreshToken]);

  useEffect(() => {
    if (!allocatableRecords.some((record) => record.id === selectedInventoryId)) {
      setSelectedInventoryId(allocatableRecords[0]?.id || '');
    }
  }, [allocatableRecords, selectedInventoryId]);

  useEffect(() => {
    if (!activeOrders.some((order) => order.id === selectedOrderId)) {
      const firstOrder = activeOrders[0];
      setSelectedOrderId(firstOrder?.id || '');
      setSelectedStationId(firstOrder?.stations?.[0]?.id || '');
    }
  }, [activeOrders, selectedOrderId]);

  useEffect(() => {
    if (!selectedStations.some((station) => station.id === selectedStationId)) {
      setSelectedStationId(selectedStations[0]?.id || '');
    }
  }, [selectedStations, selectedStationId]);

  const createAllocation = async () => {
    if (!canReserve || !selectedInventoryId || !selectedOrderId || !selectedStationId) return;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > availableQuantity) {
      setError(`W magazynie dostępne są ${availableQuantity} szt.`);
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/sn-switchgear/allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          inventoryId: selectedInventoryId,
          orderId: selectedOrderId,
          stationId: selectedStationId,
          quantity,
          notes,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || 'Nie udało się utworzyć rezerwacji SN.');
      }
      setNotice('Rozdzielnica została zarezerwowana dla wybranej stacji.');
      setNotes('');
      setQuantity(1);
      await loadData();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Błąd rezerwacji SN.');
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (allocation: SnAllocation, status: SnAllocationStatus) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/sn-switchgear/allocations/${encodeURIComponent(allocation.id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ status }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || 'Nie udało się zmienić statusu rezerwacji.');
      }
      setNotice(`Zmieniono status alokacji: ${STATUS_LABELS[status].toLocaleLowerCase('pl')}.`);
      await loadData();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Błąd zmiany statusu alokacji.');
    } finally {
      setSaving(false);
    }
  };

  const allocationActions = (allocation: SnAllocation) => {
    if (allocation.status === 'RESERVED' && canReserve) {
      return (
        <div className="flex flex-wrap gap-1">
          <button type="button" disabled={saving} onClick={() => void updateStatus(allocation, 'SENT_TO_PYSKOWICE')} className="rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50">
            <Truck className="mr-1 inline h-3 w-3" />Wyślij
          </button>
          <button type="button" disabled={saving} onClick={() => void updateStatus(allocation, 'CANCELLED')} className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50">
            Anuluj
          </button>
        </div>
      );
    }
    if (allocation.status === 'SENT_TO_PYSKOWICE' && canOperatePyskowice) {
      return (
        <button type="button" disabled={saving} onClick={() => void updateStatus(allocation, 'RECEIVED_PYSKOWICE')} className="rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-[11px] font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50">
          <PackageCheck className="mr-1 inline h-3 w-3" />Potwierdź odbiór
        </button>
      );
    }
    if (allocation.status === 'RECEIVED_PYSKOWICE' && canOperatePyskowice) {
      return (
        <div className="flex flex-wrap gap-1">
          <button type="button" disabled={saving} onClick={() => void updateStatus(allocation, 'INSTALLED')} className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
            <CheckCircle2 className="mr-1 inline h-3 w-3" />Zamontowano
          </button>
          <button type="button" disabled={saving} onClick={() => void updateStatus(allocation, 'DEMOUNTED')} className="rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">
            <RotateCcw className="mr-1 inline h-3 w-3" />Demontaż
          </button>
        </div>
      );
    }
    if (allocation.status === 'INSTALLED' && canOperatePyskowice) {
      return (
        <button type="button" disabled={saving} onClick={() => void updateStatus(allocation, 'DEMOUNTED')} className="rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">
          <RotateCcw className="mr-1 inline h-3 w-3" />Demontaż
        </button>
      );
    }
    return <span className="text-[11px] text-slate-400">—</span>;
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Alokacje rozdzielnic SN</h2>
          <p className="mt-0.5 text-xs text-slate-500">Rezerwacja dla stacji, wysyłka, odbiór w Pyskowicach, montaż i demontaż.</p>
        </div>
        <button type="button" onClick={() => void loadData()} disabled={loading || saving} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          <RefreshCw className="h-3.5 w-3.5" />Odśwież alokacje
        </button>
      </div>

      {canReserve && (
        <div className="grid gap-3 border-b border-slate-200 bg-slate-50 p-4 lg:grid-cols-[1.4fr_1.2fr_1.2fr_100px_1.2fr_auto] lg:items-end">
          <label className="block min-w-0">
            <span className="mb-1 block text-[11px] font-semibold text-slate-700">Rozdzielnica z magazynu</span>
            <select value={selectedInventoryId} onChange={(event) => setSelectedInventoryId(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" disabled={allocatableRecords.length === 0 || saving}>
              {allocatableRecords.length === 0 && <option value="">Brak wolnych sztuk</option>}
              {allocatableRecords.map((record) => {
                const available = availabilityById.get(record.id)?.availableQuantity ?? record.ilosc;
                return <option key={record.id} value={record.id}>{record.rodzaj || record.id} · dostępne: {available}</option>;
              })}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-[11px] font-semibold text-slate-700">Zlecenie</span>
            <select value={selectedOrderId} onChange={(event) => {
              const nextOrderId = event.target.value;
              setSelectedOrderId(nextOrderId);
              setSelectedStationId(activeOrders.find((order) => order.id === nextOrderId)?.stations?.[0]?.id || '');
            }} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" disabled={activeOrders.length === 0 || saving}>
              {activeOrders.map((order) => <option key={order.id} value={order.id}>{order.orderNumber} · {order.projectName}</option>)}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-[11px] font-semibold text-slate-700">Stacja</span>
            <select value={selectedStationId} onChange={(event) => setSelectedStationId(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" disabled={selectedStations.length === 0 || saving}>
              {selectedStations.map((station) => <option key={station.id} value={station.id}>{station.stationCode} · {station.stationName}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-700">Ilość</span>
            <input type="number" min={1} max={Math.max(1, availableQuantity)} value={quantity} onChange={(event) => setQuantity(Math.max(1, Number(event.target.value) || 1))} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" disabled={saving || availableQuantity < 1} />
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-[11px] font-semibold text-slate-700">Uwagi</span>
            <input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Opcjonalnie" className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs" disabled={saving} />
          </label>
          <button type="button" onClick={() => void createAllocation()} disabled={saving || loading || !selectedInventoryId || !selectedOrderId || !selectedStationId || quantity > availableQuantity || availableQuantity < 1} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50">
            <ArrowDownToLine className="h-3.5 w-3.5" />Rezerwuj
          </button>
        </div>
      )}

      {error && <div role="alert" className="border-b border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">{error}</div>}
      {notice && <div role="status" className="border-b border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700">{notice}</div>}

      {loading ? (
        <div className="p-8 text-center text-sm text-slate-500">Pobieranie alokacji…</div>
      ) : allocations.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500">Brak rezerwacji rozdzielnic SN.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="bg-slate-100 text-[10px] font-bold uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-3 py-2">Rozdzielnica</th>
                <th className="px-3 py-2">Zlecenie / stacja</th>
                <th className="px-3 py-2">Ilość</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Aktualizacja</th>
                <th className="px-3 py-2">Uwagi</th>
                <th className="px-3 py-2">Akcje</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {allocations.map((allocation) => (
                <tr key={allocation.id} className="align-top hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900">{allocation.inventoryDescription || allocation.inventoryType}</div>
                    <div className="mt-0.5 text-[10px] text-slate-500">{allocation.inventoryType} · ID {allocation.inventoryId}</div>
                  </td>
                  <td className="px-3 py-2">
                    <button type="button" onClick={() => onNavigateToOrder(allocation.orderId)} className="font-semibold text-blue-700 hover:underline">{allocation.orderNumber} · {allocation.projectName}</button>
                    <div className="mt-0.5 text-[10px] text-slate-500">{allocation.stationCode} · {allocation.stationName} · {allocation.stationSize}</div>
                  </td>
                  <td className="px-3 py-2 font-semibold tabular-nums text-slate-800">{allocation.quantity} szt.</td>
                  <td className="px-3 py-2">
                    <span className={`inline-flex rounded-full border px-2 py-1 text-[10px] font-semibold ${STATUS_TONES[allocation.status]}`}>{STATUS_LABELS[allocation.status]}</span>
                  </td>
                  <td className="px-3 py-2 text-[10px] text-slate-600">{formatDate(allocation.updatedAt)}</td>
                  <td className="max-w-[200px] whitespace-normal px-3 py-2 text-[10px] text-slate-600">{allocation.notes || '—'}</td>
                  <td className="px-3 py-2">{allocationActions(allocation)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
