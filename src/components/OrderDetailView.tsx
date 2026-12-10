import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Order, OrderItem, OrderStationRecord, ItemStatus, Attachment, DoorOrder } from '../types/enco';
import { OrderStatusBadge, ItemStatusBadge } from './StatusBadge';
import { StatusSwitcher } from './StatusSwitcher';
import { DepartureBadge } from './DepartureBadge';
import { ItemDetailsCard } from './ItemDetailsCard';
import { AttachmentList } from './AttachmentList';
import { OfferDocumentModal } from './OfferDocumentModal';
import { OrderFilesModal } from './OrderFilesModal';
import { StationStructureANPanel } from './StationStructureANPanel';
import {
  ArrowLeft,
  Building2,
  Calendar,
  CalendarCheck,
  Edit2,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Circle,
  ExternalLink,
  ChevronDown,
  Lock,
  Shield,
  Filter,
  FolderOpen,
  HardDrive,
  ArrowUp,
  Plus,
  Trash2,
  Layers,
  LayoutGrid,
  ListChecks,
} from 'lucide-react';
import { UserRoleProfile, USER_PROFILES, canEditItemType, getItemPermissionHint } from '../types/userRole';
import { getOrderFieldDepartment } from '../utils/departmentOwnership';
import { OrderTasksPanel } from './OrderTasksPanel';
import {
  createNewStationForOrder,
  synchronizeOrderStationsAndItems,
} from '../../shared/domain/stationProjection';
import { normalizeItemType } from '../../shared/domain/itemRegistry';

interface OrderDetailViewProps {
  order: Order;
  doorOrders?: DoorOrder[];
  onBack: () => void;
  onArchive: () => void;
  isArchived: boolean;
  onUpdateOrderStatus: (orderId: string, updatedOrder: Order) => void;
  onOpenDocumentWorkspace: (order: Order) => void;
  onOpenEditOrderModal: () => void;
  onOpenEditItemModal: (item: OrderItem) => void;
  onNavigateToDoorModule?: (numerDokumentu?: string) => void;
  onCreateDoorOrder?: (defaultStationZl?: string, defaultStationName?: string) => void;
  currentProfile?: UserRoleProfile;
  onOrderTasksPanelOpenChange?: (isOpen: boolean) => void;
}

export const OrderDetailView: React.FC<OrderDetailViewProps> = ({
  order,
  doorOrders = [],
  onBack,
  onArchive,
  isArchived,
  onUpdateOrderStatus,
  onOpenDocumentWorkspace,
  onOpenEditOrderModal,
  onOpenEditItemModal,
  onNavigateToDoorModule,
  onCreateDoorOrder,
  currentProfile,
  onOrderTasksPanelOpenChange,
}) => {
  const profile = currentProfile || USER_PROFILES.admin;
  const normalizedOrder = useMemo(() => synchronizeOrderStationsAndItems(order), [order]);
  const stations = normalizedOrder.stations || [];
  const [activeStationId, setActiveStationId] = useState<string>(() => stations[0]?.id || `${order.id}_st_1`);
  const [stationViewMode, setStationViewMode] = useState<'items' | 'structure_an'>('items');
  const [isAddingStation, setIsAddingStation] = useState(false);
  const [newStationCode, setNewStationCode] = useState('');
  const [newStationName, setNewStationName] = useState('');
  const [newStationType, setNewStationType] = useState<'BEK' | 'NZ' | ''>('');
  const [newStationSize, setNewStationSize] = useState('');
  const [isEditingStation, setIsEditingStation] = useState(false);
  const [editStationCode, setEditStationCode] = useState('');
  const [editStationName, setEditStationName] = useState('');
  const [editStationType, setEditStationType] = useState<'BEK' | 'NZ' | ''>('');
  const [editStationSize, setEditStationSize] = useState('');
  const [confirmDeleteStationId, setConfirmDeleteStationId] = useState<string | null>(null);

  useEffect(() => {
    if (!stations.some((st) => st.id === activeStationId)) {
      setActiveStationId(stations[0]?.id || `${normalizedOrder.id}_st_1`);
    }
  }, [normalizedOrder.id, stations, activeStationId]);

  const activeStation = useMemo(
    () => stations.find((st) => st.id === activeStationId) || stations[0],
    [stations, activeStationId],
  );
  const activeItems = activeStation?.items || normalizedOrder.items;

  const [itemsFilter, setItemsFilter] = useState<'all' | 'my_scope'>('all');
  const [showHiddenItems, setShowHiddenItems] = useState(false);
  const hiddenMainPositionTypes = new Set(["OBUDOWA","ROZDZIELNICA_SN","ROZDZIELNICA_NN","TABLICA_POMIAROWA","RPW","MOST","SZAFKA_TELEMECHANIKI","TRANSFORMATOR","TRANSFORMATOR_POTRZEB_WLASNYCH","WSKAZNIKI_ZWARC","RYS_AKCEPTACJA","KOLORY","OPISY","DRZWI","ZAP_SERWISPOL","ZAM_SERWISPOL","ZLECENIE_MONTAZU","POWYKONAWCZA","DATA_WYJAZDU","DODATKOWE"]);
  const isHiddenMainPosition = (item: OrderItem) => item.status === 'NOT_APPLICABLE' && hiddenMainPositionTypes.has(normalizeItemType(item.type));
  const hiddenItems = activeItems.filter(isHiddenMainPosition);
  const visibleItems = activeItems.filter((item) => !isHiddenMainPosition(item));
  const [editingGeneralNotes, setEditingGeneralNotes] = useState(false);
  const [generalNotesInput, setGeneralNotesInput] = useState(order.generalNotes);
  const [isTechnicalSheetOpen, setIsTechnicalSheetOpen] = useState(false);
  const [isOrderFilesModalOpen, setIsOrderFilesModalOpen] = useState(false);
  const [selectedFolderForModal, setSelectedFolderForModal] = useState<string>('01_Dokumentacja_Glowna');

  const [showBackToTop, setShowBackToTop] = useState(false);
  const [isTasksPanelOpen, setIsTasksPanelOpen] = useState(() => {
    try { return window.localStorage.getItem('enco-flow-order-tasks-panel') !== 'collapsed'; }
    catch { return true; }
  });

  const handleTasksPanelOpenChange = useCallback((isOpen: boolean) => {
    setIsTasksPanelOpen(isOpen);
    onOrderTasksPanelOpenChange?.(isOpen);
  }, [onOrderTasksPanelOpenChange]);

  useEffect(() => {
    const updateVisibility = () => setShowBackToTop(window.scrollY > 500);
    updateVisibility();
    window.addEventListener('scroll', updateVisibility, { passive: true });
    return () => window.removeEventListener('scroll', updateVisibility);
  }, []);

  useEffect(() => {
    let targetType = '';
    try {
      targetType = sessionStorage.getItem('enco_dashboard_target_item_type') || '';
      if (targetType) sessionStorage.removeItem('enco_dashboard_target_item_type');
    } catch {}
    if (!targetType) return;
    const timer = window.setTimeout(() => {
      const target = document.getElementById(`item-section-${targetType}`);
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('ring-2', 'ring-blue-500', 'ring-offset-2');
      window.setTimeout(() => target.classList.remove('ring-2', 'ring-blue-500', 'ring-offset-2'), 2200);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [order.id]);

  type LinkedSNRecord = {
    id: string;
    type: string;
    category: string;
    rodzaj: string;
    ilosc: number;
    terminDostawy: string;
    nrZamowienia: string;
    projekt: string;
    linkedOrderId?: string;
    lokalizacja: string;
  };
  const [linkedSNRecords, setLinkedSNRecords] = useState<LinkedSNRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    const loadLinkedSNRecords = async () => {
      try {
        const response = await fetch('/api/sn-switchgear');
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled && data.success && Array.isArray(data.records)) {
          setLinkedSNRecords(data.records);
        }
      } catch {
        // The SN inventory is supplementary; a temporary API issue should not block the order view.
      }
    };
    void loadLinkedSNRecords();
    return () => { cancelled = true; };
  }, [order.id]);

  const orderLabelForSN = `${order.orderNumber} ${order.projectName}`.trim();
  const linkedSNRecordsForOrder = useMemo(() => linkedSNRecords.filter(record => {
    if (record.linkedOrderId === order.id) return true;
    if (record.linkedOrderId && record.linkedOrderId !== order.id) return false;
    const project = (record.projekt || '').trim().toLowerCase();
    return !!project && (
      project === (order.projectName || '').trim().toLowerCase() ||
      project === orderLabelForSN.toLowerCase() ||
      project.startsWith(`${(order.orderNumber || '').trim().toLowerCase()} `)
    );
  }), [linkedSNRecords, order.id, order.orderNumber, order.projectName, orderLabelForSN]);

  const totalOrderAttachments =
    (normalizedOrder.attachments?.length || 0) +
    stations.reduce(
      (stationAcc, st) => stationAcc + st.items.reduce((acc, it) => acc + (it.attachments?.length || 0), 0),
      0,
    );

  const emitUpdatedStations = (
    nextStations: OrderStationRecord[],
    extraOrderPatch: Partial<Order> = {},
  ) => {
    const reindexed = nextStations.map((st, idx) => ({ ...st, positionIndex: idx }));
    const nextOrder = synchronizeOrderStationsAndItems({
      ...normalizedOrder,
      ...extraOrderPatch,
      stations: reindexed,
      items: reindexed[0]?.items || normalizedOrder.items,
      updatedAt: new Date().toISOString(),
    });
    onUpdateOrderStatus(order.id, nextOrder);
  };

  const updateActiveStationItems = (
    updater: (items: OrderItem[]) => OrderItem[],
    extraOrderPatch: Partial<Order> = {},
  ) => {
    const targetId = activeStation?.id;
    const nextStations = stations.map((st) =>
      st.id === targetId
        ? {
            ...st,
            items: updater(st.items),
            updatedAt: new Date().toISOString(),
          }
        : st,
    );
    emitUpdatedStations(nextStations, extraOrderPatch);
  };

  const handleStationChangeFromAN = (updatedStation: OrderStationRecord) => {
    const isPrimary = stations[0]?.id === updatedStation.id;
    const nextStations = stations.map((st) => (st.id === updatedStation.id ? updatedStation : st));
    emitUpdatedStations(
      nextStations,
      isPrimary
        ? {
            departureDate: updatedStation.sectionsAN?.N?.dataTransportu ?? normalizedOrder.departureDate,
            stationSize: updatedStation.stationSize || normalizedOrder.stationSize,
          }
        : {},
    );
  };

  const handleAddStationToOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const created = createNewStationForOrder(normalizedOrder, {
      positionIndex: stations.length,
      stationCode: newStationCode.trim() || `ST-${stations.length + 1}`,
      stationName: newStationName.trim() || `${normalizedOrder.projectName} (${newStationCode.trim() || `ST-${stations.length + 1}`})`,
      stationType: newStationType,
      stationSize: newStationSize.trim() || normalizedOrder.stationSize,
    });
    const nextStations = [...stations, created];
    emitUpdatedStations(nextStations);
    setActiveStationId(created.id);
    setIsAddingStation(false);
    setNewStationCode('');
    setNewStationName('');
    setNewStationType('');
    setNewStationSize('');
  };

  const handleStartEditStation = () => {
    if (!activeStation) return;
    setEditStationCode(activeStation.stationCode || '');
    setEditStationName(activeStation.stationName || '');
    setEditStationType(activeStation.stationType || '');
    setEditStationSize(activeStation.stationSize || '');
    setIsEditingStation(true);
  };

  const handleSaveEditStation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStation) return;
    const nextStations = stations.map((st) =>
      st.id === activeStation.id
        ? {
            ...st,
            stationCode: editStationCode.trim() || st.stationCode,
            stationName: editStationName.trim() || st.stationName,
            stationType: editStationType,
            stationSize: editStationSize.trim(),
            updatedAt: new Date().toISOString(),
          }
        : st,
    );
    const isPrimary = stations[0]?.id === activeStation.id;
    emitUpdatedStations(
      nextStations,
      isPrimary && editStationSize.trim() ? { stationSize: editStationSize.trim() } : {},
    );
    setIsEditingStation(false);
  };

  const handleDeleteStation = (stationId: string) => {
    if (stations.length <= 1) return;
    const nextStations = stations.filter((st) => st.id !== stationId);
    emitUpdatedStations(nextStations);
    setConfirmDeleteStationId(null);
    if (activeStationId === stationId && nextStations[0]) {
      setActiveStationId(nextStations[0].id);
    }
  };

  const handleItemStatusChange = (itemId: string, newStatus: ItemStatus) => {
    updateActiveStationItems((items) =>
      items.map((it) => {
        if (it.id === itemId) {
          return {
            ...it,
            status: newStatus,
            completedDate: newStatus === 'READY' && !it.completedDate && it.type !== 'DATA_WYJAZDU' ? new Date().toISOString().split('T')[0] : it.completedDate,
            updatedAt: new Date().toISOString(),
          };
        }
        return it;
      }),
    );
  };

  const handleUpdateItemNotes = (itemId: string, notes: string) => {
    updateActiveStationItems((items) =>
      items.map((it) =>
        it.id === itemId ? { ...it, notes, updatedAt: new Date().toISOString() } : it,
      ),
    );
  };

  const handleUpdateItemDates = (
    itemId: string,
    orderDate: string,
    plannedDate: string,
    completedDate: string
  ) => {
    const isPrimary = stations[0]?.id === activeStation?.id;
    const isDepartureItem = activeItems.some((item) => item.id === itemId && item.type === 'DATA_WYJAZDU');
    updateActiveStationItems(
      (items) =>
        items.map((it) =>
          it.id === itemId
            ? {
                ...it,
                orderDate,
                plannedDate,
                completedDate,
                updatedAt: new Date().toISOString(),
              }
            : it,
        ),
      isPrimary && isDepartureItem ? { departureDate: plannedDate } : {},
    );
  };

  const handleAddItemAttachment = (itemId: string, attachment: Attachment) => {
    updateActiveStationItems((items) =>
      items.map((it) =>
        it.id === itemId
          ? {
              ...it,
              attachments: [...(it.attachments || []), { ...attachment, stationId: activeStation?.id }],
              updatedAt: new Date().toISOString(),
            }
          : it,
      ),
    );
  };

  const handleDeleteItemAttachment = (itemId: string, attachmentId: string) => {
    updateActiveStationItems((items) =>
      items.map((it) =>
        it.id === itemId
          ? {
              ...it,
              attachments: (it.attachments || []).filter((a) => a.id !== attachmentId),
              updatedAt: new Date().toISOString(),
            }
          : it,
      ),
    );
  };

  const handleUpdateItemDetails = (itemId: string, details: Record<string, any>) => {
    updateActiveStationItems((items) =>
      items.map((it) =>
        it.id === itemId
          ? {
              ...it,
              details,
              updatedAt: new Date().toISOString(),
            }
          : it,
      ),
    );
  };

  const handleAddSwitchgear = (type: 'ROZDZIELNICA_SN' | 'ROZDZIELNICA_NN') => {
    const now = new Date().toISOString();
    const matchingItems = activeItems.filter((item) => item.type === type);
    const number = matchingItems.length + 1;
    const isSN = type === 'ROZDZIELNICA_SN';
    const newItem: OrderItem = {
      id: `item-${type.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      orderId: order.id,
      stationId: activeStation?.id,
      type,
      name: `${isSN ? 'ROZDZIELNICA SN' : 'ROZDZIELNICA NN'} ${number}`,
      shortName: `${isSN ? 'SN' : 'NN'} ${number}`,
      status: 'NOT_ORDERED',
      details: isSN
        ? { producent: '', model: '', typRozdzielnicy: '', konfiguracjaPol: 'L-L-L-T', liczbaPol: '' }
        : { typRozdzielnicy: '', iloscPol: '', planowanaGotowoscTransportu: '' },
      attachments: [],
      createdAt: now,
      updatedAt: now,
    };
    updateActiveStationItems((items) => {
      const updatedItems = [...items];
      const lastMatchingIndex = updatedItems.reduce(
        (lastIndex, item, index) => item.type === type ? index : lastIndex,
        -1
      );
      updatedItems.splice(lastMatchingIndex + 1, 0, newItem);
      return updatedItems;
    });
  };

  const handleAddOrderAttachment = (attachment: Attachment) => {
    onUpdateOrderStatus(order.id, {
      ...normalizedOrder,
      attachments: [...(normalizedOrder.attachments || []), attachment],
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDeleteOrderAttachment = (attachmentId: string) => {
    const matchesAtt = (a: Attachment) => a.id === attachmentId || a.name === attachmentId;
    const nextStations = stations.map((st) => ({
      ...st,
      items: st.items.map((it) => ({
        ...it,
        attachments: (it.attachments || []).filter((a) => !matchesAtt(a)),
      })),
    }));
    const nextOrder = synchronizeOrderStationsAndItems({
      ...normalizedOrder,
      stations: nextStations,
      items: nextStations[0]?.items || normalizedOrder.items,
      attachments: (normalizedOrder.attachments || []).filter((a) => !matchesAtt(a)),
      updatedAt: new Date().toISOString(),
    });
    onUpdateOrderStatus(order.id, nextOrder);
  };

  const handleSaveGeneralNotes = () => {
    onUpdateOrderStatus(order.id, {
      ...normalizedOrder,
      generalNotes: generalNotesInput,
      updatedAt: new Date().toISOString(),
    });
    setEditingGeneralNotes(false);
  };

  const scrollToItem = (type: string) => {
    const el = document.getElementById(`item-section-${type}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleJumpToItemCard = (itemType: string) => {
    setStationViewMode('items');
    window.setTimeout(() => scrollToItem(itemType), 60);
  };

  const readyItemsCount = activeItems.filter((i) => i.status === 'READY').length;
  const inProgressItemsCount = activeItems.filter((i) => i.status === 'IN_PROGRESS').length;
  const orderedItemsCount = activeItems.filter((i) => i.status === 'ORDERED').length;
  const problemItemsCount = activeItems.filter((i) => i.status === 'PROBLEM').length;
  const orderNumberOwner = getOrderFieldDepartment('orderNumber');
  const clientOwner = getOrderFieldDepartment('client');
  const projectOwner = getOrderFieldDepartment('projectName');
  const departureOwner = getOrderFieldDepartment('departureDate');
  const actualDepartureDate = activeItems.find((item) => item.type === 'DATA_WYJAZDU')?.completedDate || '';

  return (
    <div className="flex flex-col items-stretch gap-4 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1 space-y-8 pb-16">
      {/* Back button & Breadcrumbs */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-2xs hover:border-slate-300 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{isArchived ? 'Wróć do archiwum' : 'Wróć do Centrum Zleceń'}</span>
        </button>

        <div className="flex items-center gap-3">
          <button type="button" onClick={onArchive} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
            {isArchived ? 'Przywróć z archiwum' : 'Archiwizuj zlecenie'}
          </button>
          <div className="text-xs text-slate-500 font-medium">
          Zlecenie: <span className="font-mono font-bold text-slate-900">{order.orderNumber}</span>
          </div>
        </div>
      </div>

      {/* POZIOM 2 — GŁÓWNA BELKA INFORMACYJNA ZLECENIA */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
        {/* Top Header */}
        <div className="p-6 border-b border-slate-100 bg-linear-to-r from-slate-900 via-slate-800 to-slate-900 text-white">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-3 min-w-0">
                <span className="font-mono text-base font-black px-3 py-1 rounded bg-blue-600 text-white tracking-wider">
                  {order.orderNumber}
                </span>
                {orderNumberOwner && (
                  <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${orderNumberOwner.className}`}>
                    {orderNumberOwner.label}
                  </span>
                )}
                <h1 className="min-w-0 break-words text-xl sm:text-2xl font-bold tracking-tight">
                  {order.projectName}
                </h1>
                {projectOwner && projectOwner.key !== 'sales' && (
                  <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${projectOwner.className}`}>
                    {projectOwner.label}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-y-1 gap-x-4 mt-2 text-xs text-slate-300">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 shrink-0 text-blue-400" />
                  <span className="break-words font-medium text-white">{order.client}</span>
                  {clientOwner && clientOwner.key !== 'sales' && (
                    <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${clientOwner.className}`}>
                      {clientOwner.label}
                    </span>
                  )}
                </div>
                {order.contactName && (
                  <div className="inline-flex flex-wrap items-center gap-2 text-slate-200">
                    <span className="text-slate-500">·</span>
                    <span>Kontakt: <strong className="text-white">{order.contactName}</strong></span>
                    {order.contactEmail && <a className="text-blue-200 hover:text-white underline" href={`mailto:${order.contactEmail}`}>{order.contactEmail}</a>}
                    {order.contactPhone && <a className="text-blue-200 hover:text-white underline" href={`tel:${order.contactPhone}`}>{order.contactPhone}</a>}
                  </div>
                )}
                <span className="text-slate-500">·</span>
                <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-blue-400/50 bg-blue-950/70 px-3 py-1.5 shadow-sm">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200">Rozmiar stacji</span>
                  <span className="font-mono text-sm font-black text-white">{order.stationSize || 'Nie określono'}</span>
                </div>
                {order.additionalInfo && (
                  <>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-400">{order.additionalInfo}</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedFolderForModal('01_Dokumentacja_Glowna');
                  setIsOrderFilesModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-100 bg-slate-800 hover:bg-slate-700 hover:text-white rounded-lg shadow-2xs border border-slate-600 transition-colors cursor-pointer"
                title="Przeglądaj strukturę folderów i lokalizacji plików na serwerze"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                <span>Foldery zlecenia ({totalOrderAttachments})</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenDocumentWorkspace(order)}
                disabled={!order.items.some((item) => item.type === 'OBUDOWA')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-lg shadow-2xs border border-blue-500 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                title={order.items.some((item) => item.type === 'OBUDOWA') ? "Otwórz Centrum dokumentów dla tego zlecenia" : "Zlecenie nie zawiera pozycji OBUDOWA"}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Formularze dokumentów</span>
              </button>
              <button
                type="button"
                onClick={() => setIsTechnicalSheetOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                title="Otwórz dotychczasową kartę techniczną stacji"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Karta techniczna</span>
              </button>
              <div className="flex flex-wrap items-center gap-1.5">
                <DepartureBadge
                  dateStr={order.departureDate}
                  isCompleted={Boolean(actualDepartureDate)}
                  label="Planowany wyjazd"
                />
                {actualDepartureDate && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800" title="Rzeczywista data wyjazdu">
                    <CalendarCheck className="h-3.5 w-3.5" />
                    <span>Rzeczywisty:</span>
                    <span className="font-mono tabular-nums">{actualDepartureDate.split('-').reverse().join('.')}</span>
                  </span>
                )}
                {departureOwner && (
                  <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${departureOwner.className}`}>
                    {departureOwner.label}
                  </span>
                )}
              </div>
              <OrderStatusBadge status={order.status} size="lg" />
              <button
                type="button"
                onClick={onOpenEditOrderModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-700 transition-colors cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Edytuj zlecenie</span>
              </button>
            </div>
          </div>
        </div>

        {/* General notes & Project-level attachments */}
        <div className="p-6 bg-slate-50/50 grid grid-cols-1 lg:grid-cols-3 gap-6 border-b border-slate-200">
          {/* General Notes */}
          <div className="lg:col-span-2 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Uwagi ogólne do zlecenia
              </span>
              {profile.canEditGeneralNotes && !editingGeneralNotes && (
                <button
                  type="button"
                  onClick={() => {
                    setGeneralNotesInput(order.generalNotes);
                    setEditingGeneralNotes(true);
                  }}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
                >
                  Edytuj uwagi
                </button>
              )}
            </div>

            {editingGeneralNotes ? (
              <div className="space-y-2">
                <textarea
                  rows={3}
                  value={generalNotesInput}
                  onChange={(e) => setGeneralNotesInput(e.target.value)}
                  placeholder="Wpisz ogólne ustalenia, specyfikację, kontakt do inspektora..."
                  className="w-full text-xs p-3 border border-slate-300 rounded-lg bg-white focus:ring-1 focus:ring-blue-500 focus:outline-hidden"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveGeneralNotes}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
                  >
                    Zapisz
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingGeneralNotes(false)}
                    className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-700 cursor-pointer"
                  >
                    Anuluj
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-700 bg-white p-3 rounded-lg border border-slate-200 whitespace-pre-wrap">
                {order.generalNotes || 'Brak uwag ogólnych do projektu.'}
              </p>
            )}
          </div>

          {/* Project-level documentation */}
          <div className="bg-white p-3.5 rounded-lg border border-slate-200">
            <AttachmentList
              attachments={normalizedOrder.attachments || []}
              onAddAttachment={handleAddOrderAttachment}
              onDeleteAttachment={handleDeleteOrderAttachment}
              title="Główna dokumentacja projektu"
              readOnly={!profile.canEditAll}
              canDownload={profile.canDownload}
              orderId={normalizedOrder.id}
              stationId={activeStation?.id}
              orderNumber={normalizedOrder.orderNumber}
              folderCategory="01_Dokumentacja_Glowna"
              currentProfile={profile}
              onOpenFolderManager={(fKey) => {
                setSelectedFolderForModal(fKey || '01_Dokumentacja_Glowna');
                setIsOrderFilesModalOpen(true);
              }}
            />
          </div>
        </div>

        {/* Multi-Station ZL Switcher & View Mode (Elementy vs Struktura A–N) */}
        <div className="px-6 py-4 bg-slate-100/80 border-b border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600 mr-1">
                <Layers className="w-3.5 h-3.5 text-blue-600" />
                Stacje w ZL ({stations.length}):
              </span>
              {stations.map((st) => {
                const stReady = st.items.filter((it) => it.status === 'READY').length;
                const stTotal = st.items.length;
                const isSelected = st.id === activeStation?.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setActiveStationId(st.id);
                      setIsEditingStation(false);
                      setConfirmDeleteStationId(null);
                    }}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900 font-bold shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-blue-400 hover:text-slate-900'
                    }`}
                  >
                    <span className="font-mono">{st.stationCode}</span>
                    <span className="max-w-[160px] truncate">{st.stationName}</span>
                    <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${isSelected ? 'bg-slate-700 text-blue-200' : 'bg-slate-100 text-slate-600'}`}>
                      {stReady}/{stTotal}
                    </span>
                  </button>
                );
              })}

              {(profile.canCreateOrders || profile.canEditOrderMetadata || profile.canEditAll) && (
                <button
                  type="button"
                  onClick={() => {
                    setNewStationCode(`ST-${stations.length + 1}`);
                    setNewStationName(`${normalizedOrder.projectName} (ST-${stations.length + 1})`);
                    setNewStationSize(normalizedOrder.stationSize);
                    setIsAddingStation((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-dashed border-blue-400 bg-white px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Dodaj stację do ZL</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setStationViewMode('items')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold cursor-pointer transition-colors ${
                    stationViewMode === 'items'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Elementy ({visibleItems.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStationViewMode('structure_an')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold cursor-pointer transition-colors ${
                    stationViewMode === 'structure_an'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ListChecks className="w-3.5 h-3.5" />
                  <span>Struktura A–N stacji</span>
                </button>
              </div>
            </div>
          </div>

          {activeStation && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-white rounded-lg border border-slate-200 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold text-slate-900">{activeStation.stationCode}</span>
                <span className="font-semibold text-slate-800">{activeStation.stationName}</span>
                {activeStation.stationType && (
                  <span className="font-mono text-[11px] bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                    {activeStation.stationType}
                  </span>
                )}
                {activeStation.stationSize && (
                  <span className="font-mono text-[11px] text-slate-600">{activeStation.stationSize}</span>
                )}
              </div>

              {(profile.canEditOrderMetadata || profile.canEditAll) && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStartEditStation}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Edit2 className="w-3 h-3" />
                    <span>Edytuj dane stacji</span>
                  </button>
                  {stations.length > 1 && (
                    confirmDeleteStationId === activeStation.id ? (
                      <div className="inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-2 py-1">
                        <span className="text-[11px] font-semibold text-rose-800">Usunąć stację {activeStation.stationCode}?</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteStation(activeStation.id)}
                          className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-rose-700 cursor-pointer"
                        >
                          Potwierdź
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteStationId(null)}
                          className="rounded px-1.5 py-0.5 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Anuluj
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteStationId(activeStation.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Usuń stację</span>
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          )}

          {isAddingStation && (
            <form onSubmit={handleAddStationToOrder} className="rounded-lg border border-blue-200 bg-white p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Kod stacji</label>
                <input
                  type="text"
                  required
                  value={newStationCode}
                  onChange={(e) => setNewStationCode(e.target.value)}
                  placeholder="ST-2"
                  className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nazwa stacji</label>
                <input
                  type="text"
                  required
                  value={newStationName}
                  onChange={(e) => setNewStationName(e.target.value)}
                  placeholder="np. Stacja Trafo nr 2"
                  className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Typ / Rozmiar</label>
                <div className="flex gap-1.5">
                  <select
                    value={newStationType}
                    onChange={(e) => setNewStationType(e.target.value as 'BEK' | 'NZ' | '')}
                    className="text-xs px-2 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Typ</option>
                    <option value="BEK">BEK</option>
                    <option value="NZ">NZ</option>
                  </select>
                  <input
                    type="text"
                    value={newStationSize}
                    onChange={(e) => setNewStationSize(e.target.value)}
                    placeholder="BEK 250/350"
                    className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="submit" className="px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 cursor-pointer">
                  Dodaj stację
                </button>
                <button type="button" onClick={() => setIsAddingStation(false)} className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer">
                  Anuluj
                </button>
              </div>
            </form>
          )}

          {isEditingStation && activeStation && (
            <form onSubmit={handleSaveEditStation} className="rounded-lg border border-slate-300 bg-white p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Kod stacji</label>
                <input
                  type="text"
                  required
                  value={editStationCode}
                  onChange={(e) => setEditStationCode(e.target.value)}
                  className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nazwa stacji</label>
                <input
                  type="text"
                  required
                  value={editStationName}
                  onChange={(e) => setEditStationName(e.target.value)}
                  className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Typ / Rozmiar</label>
                <div className="flex gap-1.5">
                  <select
                    value={editStationType}
                    onChange={(e) => setEditStationType(e.target.value as 'BEK' | 'NZ' | '')}
                    className="text-xs px-2 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Typ</option>
                    <option value="BEK">BEK</option>
                    <option value="NZ">NZ</option>
                  </select>
                  <input
                    type="text"
                    value={editStationSize}
                    onChange={(e) => setEditStationSize(e.target.value)}
                    className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="submit" className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer">
                  Zapisz stację
                </button>
                <button type="button" onClick={() => setIsEditingStation(false)} className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer">
                  Anuluj
                </button>
              </div>
            </form>
          )}
        </div>

        {/* POZIOM 2 — KAFLE WSZYSTKICH ELEMENTÓW LUB STRUKTURA A–N */}
        {stationViewMode === 'structure_an' && activeStation ? (
          <div className="p-6">
            <StationStructureANPanel
              order={normalizedOrder}
              station={activeStation}
              currentProfile={profile}
              onChangeStation={handleStationChangeFromAN}
              onJumpToItemCard={handleJumpToItemCard}
            />
          </div>
        ) : (
        <div className="p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                  Elementy stacji {activeStation ? activeStation.stationCode : ''} ({visibleItems.length})
                </h2>
                {!profile.canEditAll && profile.id !== 'ogolny' && (
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded text-white ${profile.badgeBg}`}>
                    {profile.shortName}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {profile.canEditAll
                  ? 'Zmiany statusu i parametrów są zapisywane lokalnie. Aby wysłać je na serwer, użyj jednego przycisku „Zapisz zmiany” w lewym panelu.'
                  : `Uprawnienia konta „${profile.name}”: edycja wybranych elementów, podgląd pozostałych.`}
              </p>
            </div>

            {/* Scope filter toggle and hidden main positions */}
            <div className="flex flex-wrap items-center gap-2">
              {hiddenItems.length > 0 && (
                <button type="button" onClick={() => setShowHiddenItems((shown) => !shown)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer" aria-expanded={showHiddenItems}>
                  {showHiddenItems ? 'Ukryj ukryte' : `Pokaż ukryte (${hiddenItems.length})`}
                </button>
              )}
              {!profile.canEditAll && profile.id !== 'ogolny' && (
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
                  <button
                    type="button"
                    onClick={() => setItemsFilter('all')}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-all ${
                      itemsFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Wszystkie ({visibleItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setItemsFilter('my_scope')}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-all flex items-center gap-1 ${
                      itemsFilter === 'my_scope'
                        ? 'bg-blue-600 text-white shadow-2xs font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>Moje do edycji ({visibleItems.filter((it) => canEditItemType(profile, it.type)).length})</span>
                  </button>
                </div>
              )}

              {showHiddenItems && hiddenItems.length > 0 && (
                <div className="mb-4 basis-full rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-900">Ukryte pozycje główne</h3>
                  <div className="flex flex-wrap gap-2">
                    {hiddenItems.map((item) => (
                      <div key={item.id} className="flex items-center gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2">
                        <span className="text-xs font-semibold text-slate-800">{item.name}</span>
                        <button type="button" onClick={() => handleItemStatusChange(item.id, 'NOT_ORDERED')} className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700 cursor-pointer" title={`Przywróć pozycję ${item.name} do panelu zlecenia`}>Przywróć</button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Completeness Pill Stats */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-bold text-emerald-900 bg-emerald-100 px-2.5 py-1 rounded-md border border-emerald-300 shadow-2xs">
                  🟢 {readyItemsCount}
                </span>
                {inProgressItemsCount > 0 && (
                  <span className="font-bold text-amber-950 bg-amber-100 px-2.5 py-1 rounded-md border border-amber-300 shadow-2xs">
                    🟡 {inProgressItemsCount}
                  </span>
                )}
                <span className="font-bold text-blue-900 bg-blue-100 px-2.5 py-1 rounded-md border border-blue-300 shadow-2xs">
                  🔵 {orderedItemsCount}
                </span>
                {problemItemsCount > 0 && (
                  <span className="font-black text-white bg-rose-600 px-2.5 py-1 rounded-md border border-rose-700 shadow-xs animate-pulse">
                    🔴 {problemItemsCount}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Elements Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 [&>*]:min-w-0">
            {visibleItems
              .filter((it) => {
                if (itemsFilter === 'my_scope' && !profile.canEditAll) {
                  return canEditItemType(profile, it.type);
                }
                return true;
              })
              .map((item, index) => {
                const isProblem = item.status === 'PROBLEM';
                const isReady = item.status === 'READY';
                const isInProgress = item.status === 'IN_PROGRESS';
                const isOrdered = item.status === 'ORDERED';
                const canEditItem = canEditItemType(profile, item.type);
                const hint = getItemPermissionHint(profile, item.type, item.name);

                return (
                  <div
                    key={item.id}
                    onClick={() => scrollToItem(item.type)}
                    className={`p-3.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between hover:shadow-md ${
                      isProblem
                        ? 'bg-rose-50/90 border-rose-300 border-l-4 border-l-rose-600 ring-1 ring-rose-300/60'
                        : isReady
                        ? 'bg-emerald-50/80 border-emerald-300 border-l-4 border-l-emerald-600'
                        : isInProgress
                        ? 'bg-amber-50/90 border-amber-300 border-l-4 border-l-amber-500'
                        : isOrdered
                        ? 'bg-blue-50/80 border-blue-300 border-l-4 border-l-blue-600'
                        : 'bg-white border-slate-200 border-l-4 border-l-slate-400'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-[11px] font-bold text-slate-400">
                            {String(index + 1).padStart(2, '0')}.
                          </span>
                          <h3 className="text-xs font-bold text-slate-900 break-words min-w-0" title={item.name}>
                            {item.name}
                          </h3>
                          {canEditItem ? (
                            <span className="text-[9px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.2 rounded">
                              ✏️ Edycja
                            </span>
                          ) : (
                            <span
                              className="text-[9px] font-medium bg-slate-200 text-slate-700 border border-slate-300 px-1 py-0.2 rounded inline-flex items-center gap-0.5"
                              title={hint.reason}
                            >
                              <Lock className="w-2.5 h-2.5 text-slate-500" />
                              Podgląd
                            </span>
                          )}
                        </div>

                        {/* Snippet / preview */}
                        <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">
                          {item.type === 'ROZDZIELNICA_SN' && (item.details?.producent || item.details?.model || item.details?.typRozdzielnicy) ? (
                            <span className="text-amber-950 font-medium">
                              <strong className="text-amber-900">{item.details.producent || 'Schneider Electric'}</strong> ·{' '}
                              {item.details.model || item.details.typRozdzielnicy || 'AirSeT'} ·{' '}
                              {item.details.liczbaPol ?? item.details.iloscPol ?? '3'} pola ({item.details.konfiguracjaPol || 'L-L-L-T'})
                            </span>
                          ) : item.type === 'ROZDZIELNICA_NN' && (item.details?.typRozdzielnicy || item.details?.iloscPol) ? (
                            <span className="text-blue-900 font-medium">
                              {item.details.typRozdzielnicy || 'RTS-z'} · {item.details.iloscPol || '8'} pól
                              {item.details.planowanaGotowoscTransportu &&
                                ` · Gotowość: ${item.details.planowanaGotowoscTransportu.split('-').reverse().join('.')}`}
                            </span>
                          ) : item.type === 'OBUDOWA' && (item.details?.typObudowy || item.details?.rozmiar) ? (
                            <span className="text-indigo-950 font-medium">
                              <strong className="text-indigo-900">{item.details.typObudowy || 'BEK'}</strong> ·{' '}
                              {item.details.rozmiar || 'BEK 250/350'}
                              {item.details.dataGotowosci &&
                                ` · Gotowość: ${item.details.dataGotowosci.split('-').reverse().join('.')}`}
                            </span>
                          ) : item.type === 'DRZWI' && item.details?.numerDokumentu ? (
                            <span className="text-amber-950 font-medium">
                              <strong className="text-amber-900 font-mono">{item.details.numerDokumentu}</strong>
                              {item.details.ilosc && ` · ${item.details.ilosc}`}
                              {item.details.typ && ` · ${item.details.typ}`}
                            </span>
                          ) : item.notes ? (
                            item.notes
                          ) : (
                            'Kliknij, aby otworzyć szczegóły...'
                          )}
                        </p>
                      </div>

                      {/* Quick status switcher */}
                      <div onClick={(e) => e.stopPropagation()}>
                        <StatusSwitcher
                          currentStatus={item.status}
                          onChange={(newSt) => handleItemStatusChange(item.id, newSt)}
                          variant="dropdown"
                          readOnly={!canEditItem}
                          readOnlyNotice={hint.reason}
                        />
                      </div>
                    </div>

                    {/* Bottom bar of card */}
                    <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.orderDate && (
                        <span className="font-mono text-blue-700 font-bold bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                          Zlecono: {item.orderDate.split('-').reverse().join('.')}
                        </span>
                      )}
                      {item.plannedDate && (
                        <span className="font-mono text-slate-600">
                          Termin: {item.plannedDate.split('-').reverse().join('.')}
                        </span>
                      )}
                      {item.attachments && item.attachments.length > 0 && (
                        <span>📎 {item.attachments.length}</span>
                      )}
                    </div>

                    <span className="text-blue-600 hover:underline font-medium flex items-center gap-0.5">
                      Szczegóły ↓
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        )}
      </div>

      {/* POZIOM 3 — SZCZEGÓŁY POSZCZEGÓLNYCH ELEMENTÓW (PRZEWIJANIE W DÓŁ) */}
      {stationViewMode === 'items' && (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Szczegółowe informacje o elementach ({activeStation?.stationCode || 'ST-1'})
            </h2>
            <p className="text-xs text-slate-500">
              Parametry techniczne, planowane terminy, uwagi montażowe i pliki dokumentacji
            </p>
          </div>

          {/* Quick jump anchor bar */}
          <div className="flex items-center gap-1.5 text-xs text-slate-500 overflow-x-auto py-1">
            <span className="shrink-0 text-slate-400">Skocz do:</span>
            {visibleItems.slice(0, 8).map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => scrollToItem(it.type)}
                className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 rounded text-[11px] text-slate-700 cursor-pointer shrink-0"
              >
                {it.shortName}
              </button>
            ))}
          </div>
        </div>

        {/* List of full item cards */}
        <div className="space-y-4">
          {visibleItems.map((item) => {
            const itemIndex = activeItems.findIndex((entry) => entry.id === item.id);
            const isLastSNItem = item.type === 'ROZDZIELNICA_SN' && !activeItems.slice(itemIndex + 1).some((entry) => entry.type === 'ROZDZIELNICA_SN');
            const isLastNNItem = item.type === 'ROZDZIELNICA_NN' && !activeItems.slice(itemIndex + 1).some((entry) => entry.type === 'ROZDZIELNICA_NN');
            return (
            <div key={item.id} id={itemIndex === activeItems.findIndex((entry) => entry.type === item.type) ? `item-section-${item.type}` : `item-section-${item.type}-${item.id}`} className="space-y-2">
            {item.type === 'ROZDZIELNICA_SN' && activeItems.find((entry) => entry.type === 'ROZDZIELNICA_SN')?.id === item.id && linkedSNRecordsForOrder.length > 0 && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-blue-900">
                    Rozdzielnica SN z zestawienia
                  </h3>
                  <span className="rounded-full bg-blue-100 px-2 py-1 text-[10px] font-semibold text-blue-800">
                    {linkedSNRecordsForOrder.length} {linkedSNRecordsForOrder.length === 1 ? 'pozycja' : 'pozycje'}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {linkedSNRecordsForOrder.map((record, index) => (
                    <div key={record.id} className="rounded-lg border border-blue-100 bg-white p-3">
                      <div className="mb-2 text-xs font-bold text-slate-800">
                        {index === 0 ? 'Rozdzielnica SN do ZL' : `Rozdzielnica SN do ZL ${index + 1}`}
                      </div>
                      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
                        {[
                          ['Typ zestawienia', record.type === 'SIEMENS' ? 'SIEMENS' : record.type === 'XIRIA' ? 'XIRIA' : record.type === 'RM_AIRSET_STOEN' ? 'RM AirSeT – STOEN' : 'RM AirSeT'],
                          ['Rodzaj', record.rodzaj],
                          ['Ilość', String(record.ilosc ?? '')],
                          ['Status', record.category === 'DELIVERED' ? 'Dostarczone' : record.category === 'TO_DELIVER' ? 'Do dostarczenia' : 'Wolne na magazynie'],
                          ['Termin dostawy', record.terminDostawy === 'dostarczono' ? 'Dostarczono' : record.terminDostawy],
                          ['Nr zamówienia', record.nrZamowienia],
                          ['Lokalizacja', record.lokalizacja],
                        ].filter((entry) => entry[1] && entry[1].trim()).map(([label, value]) => (
                          <div key={label}>
                            <dt className="text-[10px] font-medium text-slate-500">{label}</dt>
                            <dd className="break-words text-xs font-semibold text-slate-800">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <ItemDetailsCard
              item={item}
              orderItems={activeItems}
              orderId={normalizedOrder.id}
              stationId={activeStation?.id}
              orderNumber={normalizedOrder.orderNumber}
              doorOrders={doorOrders}
              onStatusChange={(newStatus) => handleItemStatusChange(item.id, newStatus)}
              onUpdateNotes={(notes) => handleUpdateItemNotes(item.id, notes)}
              onUpdateDates={(orderDate, plannedDate, completedDate) =>
                handleUpdateItemDates(item.id, orderDate, plannedDate, completedDate)
              }
              onUpdateDetails={(newDetails) => handleUpdateItemDetails(item.id, newDetails)}
              onOpenEditModal={() => onOpenEditItemModal(item)}
              onAddAttachment={(attachment) => handleAddItemAttachment(item.id, attachment)}
              onDeleteAttachment={(attachmentId) =>
                handleDeleteItemAttachment(item.id, attachmentId)
              }
              onNavigateToDoorModule={onNavigateToDoorModule}
              onCreateDoorOrderForStation={() =>
                onCreateDoorOrder && onCreateDoorOrder(normalizedOrder.orderNumber, `${activeStation?.stationSize || normalizedOrder.stationSize} ${activeStation?.stationName || normalizedOrder.projectName}`)
              }
              currentProfile={profile}
              onOpenFolderManager={(fKey) => {
                setSelectedFolderForModal(fKey || '01_Dokumentacja_Glowna');
                setIsOrderFilesModalOpen(true);
              }}
            />

            {(isLastSNItem || isLastNNItem) && canEditItemType(profile, item.type) && (
              <div className={`rounded-xl border border-dashed ${isLastSNItem ? 'border-amber-300 bg-amber-50/50' : 'border-blue-300 bg-blue-50/50'} p-3`}>
                <button
                  type="button"
                  onClick={() => handleAddSwitchgear(item.type as 'ROZDZIELNICA_SN' | 'ROZDZIELNICA_NN')}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition-colors cursor-pointer ${isLastSNItem ? 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100' : 'border-blue-300 bg-white text-blue-900 hover:bg-blue-100'}`}
                >
                  <span className="text-base leading-none">+</span>
                  Dodaj rozdzielnicę {isLastSNItem ? 'SN' : 'NN'}
                </button>
                <p className="mt-1 text-[10px] text-slate-500">
                  Nowa rozdzielnica zostanie dodana jako osobna, wyraźnie oddzielona karta w tej sekcji.
                </p>
              </div>
            )}
            </div>
            );
          })}
        </div>
      </div>
      )}

      </div>
      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Skocz do góry"
          title="Skocz do góry"
          style={{ right: isTasksPanelOpen ? 'min(384px, calc(100vw - 40px))' : '1.5rem' }}
          className="fixed bottom-6 z-50 flex h-11 w-11 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 shadow-lg shadow-slate-900/10 transition-[right,background-color,border-color,color] duration-300 hover:border-blue-300 hover:bg-slate-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
        >
          <ArrowUp className="h-5 w-5" />
        </button>
      )}

      <OrderTasksPanel
        orderId={normalizedOrder.id}
        orderNumber={normalizedOrder.orderNumber}
        projectName={normalizedOrder.projectName}
        client={normalizedOrder.client}
        currentProfile={profile}
        onOpenChange={handleTasksPanelOpenChange}
      />

      <OfferDocumentModal
        order={normalizedOrder}
        isOpen={isTechnicalSheetOpen}
        onClose={() => setIsTechnicalSheetOpen(false)}
        canDownload={profile.canDownload}
      />

      {/* Order Files & Folder Locations Modal */}
      <OrderFilesModal
        isOpen={isOrderFilesModalOpen}
        onClose={() => setIsOrderFilesModalOpen(false)}
        orderId={normalizedOrder.id}
        stationId={activeStation?.id}
        orderNumber={normalizedOrder.orderNumber}
        projectName={normalizedOrder.projectName}
        currentProfile={profile}
        initialFolderKey={selectedFolderForModal}
        onAttachmentAdded={(att) => {
          const matchedItem = activeItems.find((it) => {
            if (att.folderCategory === '02_Obudowa_Betonowa' && it.type === 'OBUDOWA') return true;
            if (att.folderCategory === '03_Rozdzielnica_SN' && it.type === 'ROZDZIELNICA_SN') return true;
            if (att.folderCategory === '04_Rozdzielnica_NN' && it.type === 'ROZDZIELNICA_NN') return true;
            if (att.folderCategory === '14_Transformatory' && it.type === 'TRANSFORMATOR') return true;
            if (att.folderCategory === '05_Mosty_i_Szynoprzewody' && it.type === 'MOST') return true;
            if (att.folderCategory === '06_Rysunki_i_Akceptacje' && it.type === 'RYS_AKCEPTACJA') return true;
            if (att.folderCategory === '07_Kolory_i_Elewacja' && it.type === 'KOLORY') return true;
            if (att.folderCategory === '08_Opisy_i_Oznaczenia' && it.type === 'OPISY') return true;
            if (att.folderCategory === '09_Drzwi_i_Slusarka' && it.type === 'DRZWI') return true;
            if (
              att.folderCategory === '10_Podwykonawcy_i_Montaz' &&
              (it.type === 'ZAP_SERWISPOL' || it.type === 'ZAM_SERWISPOL' || it.type === 'ZLECENIE_MONTAZU')
            )
              return true;
            if (att.folderCategory === '11_Telemechanika_i_Lacznosc' && it.type === 'SZAFKA_TELEMECHANIKI') return true;
            if (att.folderCategory === '12_Dokumentacja_Powykonawcza' && it.type === 'POWYKONAWCZA') return true;
            return false;
          });

          if (matchedItem) {
            handleAddItemAttachment(matchedItem.id, att);
          } else {
            handleAddOrderAttachment(att);
          }
        }}
        onAttachmentDeleted={(deletedIdOrName) => {
          handleDeleteOrderAttachment(deletedIdOrName);
        }}
      />
    </div>
  );
};
