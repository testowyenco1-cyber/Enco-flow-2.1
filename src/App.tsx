import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Order,
  OrderItem,
  calculateOrderStatus,
  DoorOrder,
  checkDoorOrderOverdue,
  formatDatePL,
  getLocalDateISO,
  fetchCustomObudowaVariantsFromServer,
  setCustomObudowaVariants,
} from './types/enco';
import {
  loadOrders,
  saveOrders,
  createNewOrder,
  loadDoorOrders,
  saveDoorOrders,
  fetchOrdersFromServer,
  saveOrdersToServer,
  hasPendingOrderChanges,
  hasPendingDoorOrderChanges,
  setServerOrdersSnapshot,
  setServerDoorOrdersSnapshot,
  fetchDoorOrdersFromServer,
  saveDoorOrdersToServer,
  getLastServerSaveError,
  clearLastServerSaveError,
} from './services/storageService';
import { synchronizeOrderStationsAndItems } from '../shared/domain/stationProjection';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { MaterialScheduleView } from './components/MaterialScheduleView';
import { DashboardModuleView } from './components/DashboardModuleView';
import { ActionDashboardView } from './components/ActionDashboardView';
import { OrderDetailView } from './components/OrderDetailView';
import { DocumentsModuleView } from './components/DocumentsModuleView';
import { DocumentWorkspace } from './components/DocumentWorkspace';
import { DoorOrdersView } from './components/DoorOrdersView';
import { DoorOrderModal } from './components/DoorOrderModal';
import { NewOrderModal } from './components/NewOrderModal';
import { EditOrderModal } from './components/EditOrderModal';
import { EditItemModal } from './components/EditItemModal';
import { AuthScreen } from './components/AuthScreen';
import { UserManagementModal } from './components/UserManagementModal';
import { AdminSystemModal } from './components/AdminSystemModal';
import { SystemHealthBanner } from './components/SystemHealthBanner';
import { fetchPublicHealth, type PublicHealthStatus } from './services/systemService';
import type { AuthUser } from './types/auth';
import { getBootstrapStatus, getCurrentAuthUser, logout as logoutAuth } from './services/authService';
import { profileForAuthUser } from './utils/authUserProfile';
import { DoorOrderDetailView } from './components/DoorOrderDetailView';
import { SNOrdersView, type SNPendingChanges } from './components/SNOrdersView';
import { CalendarView } from './components/CalendarView';
import { CustomerDatabaseModal } from './components/CustomerDatabaseModal';
import { DatabaseManagementModal } from './components/DatabaseManagementModal';
import { CheckCircle2, AlertTriangle, Info, Archive, RotateCcw, Search } from 'lucide-react';
import { validateOrderNumber } from './utils/orderNumberUtils';


interface ActionDashboardBoundaryProps {
  children: React.ReactNode;
  onGoToOrders: () => void;
}

interface ActionDashboardBoundaryState {
  hasError: boolean;
}

class ActionDashboardErrorBoundary extends React.Component<ActionDashboardBoundaryProps, ActionDashboardBoundaryState> {
  state: ActionDashboardBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ActionDashboardBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Błąd modułu Plan działań:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <section role="alert" className="mx-auto max-w-2xl rounded-xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-rose-600" />
          <h1 className="text-lg font-bold text-slate-900">Nie udało się wyświetlić Planu działań</h1>
          <p className="mt-2 text-sm text-slate-600">Błąd został zapisany w konsoli przeglądarki. Pozostałe moduły aplikacji powinny nadal być dostępne.</p>
          <button type="button" onClick={this.props.onGoToOrders} className="mt-5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700">Wróć do zleceń</button>
        </section>
      );
    }

    return this.props.children;
  }
}

interface AppWorkspaceProps {
  authUser: AuthUser;
  onLogout: () => void;
  onRefreshAuthUser: () => void;
}

function AppWorkspace({ authUser, onLogout, onRefreshAuthUser }: AppWorkspaceProps) {
  // Zachowaj stan paska menu między odświeżeniami strony w tej przeglądarce.
  const [orderTasksPanelOpen, setOrderTasksPanelOpen] = useState<boolean>(() => {
    try { return window.localStorage.getItem('enco-flow-order-tasks-panel') !== 'collapsed'; }
    catch { return true; }
  });
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('enco_sidebar_open') === 'true';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('enco_sidebar_open', String(sidebarOpen));
    } catch {
      // Aplikacja działa również wtedy, gdy przeglądarka blokuje localStorage.
    }
  }, [sidebarOpen]);
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname);
  const [archiveSearch, setArchiveSearch] = useState('');
  const [activeModule, setActiveModule] = useState<'orders' | 'material' | 'doors' | 'sn' | 'calendar' | 'actions' | 'dashboard' | 'documents'>(() => {
    const path = window.location.pathname;
    if (path === '/dashboard') return 'dashboard';
    if (path === '/zestawienie') return 'material';
    if (path === '/dzialania') return 'actions';
    if (path === '/kalendarz') return 'calendar';
    if (path === '/rozdzielnice-sn') return 'sn';
    if (path === '/dokumenty') return 'documents';
    return path === '/drzwi' || path.startsWith('/drzwi/') ? 'doors' : 'orders';
  });
  const [orders, setOrders] = useState<Order[]>(() => loadOrders());
  const [doorOrders, setDoorOrders] = useState<DoorOrder[]>(() => loadDoorOrders());
  // Refs expose the newest local copies to async save/refresh callbacks.
  const ordersRef = useRef<Order[]>(orders);
  const doorOrdersRef = useRef<DoorOrder[]>(doorOrders);
  useEffect(() => { ordersRef.current = orders; }, [orders]);
  useEffect(() => { doorOrdersRef.current = doorOrders; }, [doorOrders]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(() => {
    const match = window.location.pathname.match(/^\/zlecenia\/([^/]+)$/);
    return match ? decodeURIComponent(match[1]) : null;
  });
  const selectedDoorOrderId = (() => {
    const match = currentPath.match(/^\/drzwi\/([^/]+)$/);
    return match ? decodeURIComponent(match[1]) : null;
  })();

  const navigate = (path: string) => {
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setCurrentPath(path);
    if (path === '/dashboard') {
      setActiveModule('dashboard');
      setSelectedOrderId(null);
      sessionStorage.setItem('enco_active_module', 'dashboard');
      sessionStorage.removeItem('enco_selected_order_id');
    } else if (path === '/zestawienie') {
      setActiveModule('material');
      setSelectedOrderId(null);
      sessionStorage.setItem('enco_active_module', 'material');
      sessionStorage.removeItem('enco_selected_order_id');
    } else if (path === '/dzialania') {
      setActiveModule('actions');
      setSelectedOrderId(null);
      sessionStorage.setItem('enco_active_module', 'actions');
      sessionStorage.removeItem('enco_selected_order_id');
    } else if (path === '/kalendarz') {
      setActiveModule('calendar');
      setSelectedOrderId(null);
      sessionStorage.setItem('enco_active_module', 'calendar');
      sessionStorage.removeItem('enco_selected_order_id');
    } else if (path === '/rozdzielnice-sn') {
      setActiveModule('sn');
      setSelectedOrderId(null);
      sessionStorage.setItem('enco_active_module', 'sn');
      sessionStorage.removeItem('enco_selected_order_id');
    } else if (path === '/dokumenty') {
      setActiveModule('documents');
      setSelectedOrderId(null);
      sessionStorage.setItem('enco_active_module', 'documents');
      sessionStorage.removeItem('enco_selected_order_id');
    } else if (path === '/drzwi' || path.startsWith('/drzwi/')) {
      setActiveModule('doors');
      setSelectedOrderId(null);
      sessionStorage.setItem('enco_active_module', 'doors');
      sessionStorage.removeItem('enco_selected_order_id');
    } else {
      setActiveModule('orders');
      const match = path.match(/^\/zlecenia\/([^/]+)$/);
      const id = match ? decodeURIComponent(match[1]) : null;
      setSelectedOrderId(id);
      sessionStorage.setItem('enco_active_module', 'orders');
      if (id) sessionStorage.setItem('enco_selected_order_id', id);
      else sessionStorage.removeItem('enco_selected_order_id');
    }
  };

  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      setCurrentPath(path);
      if (path === '/dashboard') {
        setActiveModule('dashboard');
        setSelectedOrderId(null);
      } else if (path === '/zestawienie') {
        setActiveModule('material');
        setSelectedOrderId(null);
      } else if (path === '/dzialania') {
        setActiveModule('actions');
        setSelectedOrderId(null);
      } else if (path === '/kalendarz') {
        setActiveModule('calendar');
        setSelectedOrderId(null);
      } else if (path === '/rozdzielnice-sn') {
        setActiveModule('sn');
        setSelectedOrderId(null);
      } else if (path === '/dokumenty') {
        setActiveModule('documents');
        setSelectedOrderId(null);
      } else if (path === '/drzwi' || path.startsWith('/drzwi/')) {
        setActiveModule('doors');
        setSelectedOrderId(null);
      } else {
        setActiveModule('orders');
        const match = path.match(/^\/zlecenia\/([^/]+)$/);
        setSelectedOrderId(match ? decodeURIComponent(match[1]) : null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  const [filterTab, setFilterTab] = useState<string>('all');

  // Uprawnienia są wyliczane z konta zalogowanego po stronie serwera.
  const currentProfile = useMemo(() => profileForAuthUser(authUser), [authUser]);
  const [isUserManagementOpen, setIsUserManagementOpen] = useState(false);
  const [isSystemAdminOpen, setIsSystemAdminOpen] = useState(false);

  // Modals state
  const [isNewOrderModalOpen, setIsNewOrderModalOpen] = useState(false);
  const [isCustomerDatabaseOpen, setIsCustomerDatabaseOpen] = useState(false);
  const [isDatabaseManagementOpen, setIsDatabaseManagementOpen] = useState(false);
  const [isEditOrderModalOpen, setIsEditOrderModalOpen] = useState(false);
  const [documentOrderId, setDocumentOrderId] = useState<string | null>(null);
  const [isDocumentFormOpen, setIsDocumentFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<OrderItem | null>(null);

  // Door order modal state
  const [isDoorOrderModalOpen, setIsDoorOrderModalOpen] = useState(false);
  const [editingDoorOrder, setEditingDoorOrder] = useState<DoorOrder | null>(null);
  const [newDoorOrderDefaults, setNewDoorOrderDefaults] = useState<{ zl?: string; realizacje?: string }>({});

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    type: 'success' | 'info' | 'warning';
  } | null>(null);

  const showToast = (text: string, type: 'success' | 'info' | 'warning' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  };

  const [hasPendingChanges, setHasPendingChanges] = useState(false);
  const [isSavingChanges, setIsSavingChanges] = useState(false);
  const pendingOrdersRef = useRef(false);
  const pendingDoorOrdersRef = useRef(false);
  const [snPendingChanges, setSnPendingChanges] = useState<SNPendingChanges | null>(null);
  const [snRefreshToken, setSnRefreshToken] = useState(0);
  const snPendingChangesRef = useRef<SNPendingChanges | null>(null);
  const handleSNPendingChangesChange = useCallback((changes: SNPendingChanges | null) => {
    snPendingChangesRef.current = changes;
    setSnPendingChanges(changes);
    setHasPendingChanges(pendingOrdersRef.current || pendingDoorOrdersRef.current || Boolean(changes));
  }, []);
  const refreshRequestIdRef = useRef(0);
  // Śledzi wyłącznie lokalnie otwarty formularz.
  const editingItemRef = useRef(false);

  // Server data is applied only at startup or after the user clicks ODŚWIEŻ.
  // The latest request wins; background/older requests cannot overwrite newer local state.
  const refreshDataFromServer = async (options?: { orders?: boolean; doors?: boolean; discardPending?: boolean; showMessage?: boolean }) => {
    const requestId = ++refreshRequestIdRef.current;
    const loadServerOrders = options?.orders !== false;
    const loadServerDoors = options?.doors !== false;
    const [srvOrders, srvDoors, srvCustomObudowaVariants] = await Promise.all([
      loadServerOrders ? fetchOrdersFromServer() : Promise.resolve(null),
      loadServerDoors ? fetchDoorOrdersFromServer() : Promise.resolve(null),
      fetchCustomObudowaVariantsFromServer(),
    ]);

    // Ignore an older request if a later manual refresh has already started.
    if (requestId !== refreshRequestIdRef.current) return;

    // Do not advance the baseline for a module with unsaved local edits.
    // Otherwise a navigation refresh could silently lose track of those edits.
    const applyOrders = Boolean(srvOrders) &&
      (options?.discardPending === true || !pendingOrdersRef.current);
    const applyDoors = Boolean(srvDoors) &&
      (options?.discardPending === true || !pendingDoorOrdersRef.current);

    if (srvOrders && applyOrders) {
      setServerOrdersSnapshot(srvOrders);
      setOrders(srvOrders);
      ordersRef.current = srvOrders;
      saveOrders(srvOrders);
    }
    if (srvDoors && applyDoors) {
      setServerDoorOrdersSnapshot(srvDoors);
      setDoorOrders(srvDoors);
      doorOrdersRef.current = srvDoors;
      saveDoorOrders(srvDoors);
    }
    if (srvCustomObudowaVariants) setCustomObudowaVariants(srvCustomObudowaVariants);

    // A failed refresh must not clear the unsaved indicator or discard local work.
    if (options?.discardPending) {
      if (loadServerOrders && srvOrders) pendingOrdersRef.current = false;
      if (loadServerDoors && srvDoors) pendingDoorOrdersRef.current = false;
      setHasPendingChanges(pendingOrdersRef.current || pendingDoorOrdersRef.current);
    }

    if (options?.showMessage) {
      if ((loadServerOrders && !srvOrders) || (loadServerDoors && !srvDoors) || !srvCustomObudowaVariants) {
        showToast('Nie udało się pobrać wszystkich danych z serwera. Niezapisane zmiany pozostają lokalnie.', 'warning');
      } else {
        showToast('Dane odświeżone z serwera.', 'success');
      }
    }
  };

  // Re-fetch only for this browser tab on first load and on actual URL changes.
  // This also covers browser Back/Forward, because popstate updates currentPath.
  // A save or a change elsewhere on the server never changes currentPath.
  useEffect(() => {
    void refreshDataFromServer();
  }, [currentPath]);

  // Keep edits local until the user explicitly saves them.
  const markChangesPending = () => setHasPendingChanges(true);

  const updateOrdersState = (newOrders: Order[]) => {
    ordersRef.current = newOrders;
    setOrders(newOrders);
    saveOrders(newOrders);
    pendingOrdersRef.current = true;
    markChangesPending();
  };

  const updateDoorOrdersState = (newDoorOrders: DoorOrder[]) => {
    doorOrdersRef.current = newDoorOrders;
    setDoorOrders(newDoorOrders);
    saveDoorOrders(newDoorOrders);
    pendingDoorOrdersRef.current = true;
    markChangesPending();
  };

  const handleSaveOrderChanges = async (orderToSave: Order): Promise<boolean> => {
    const previous = ordersRef.current.find((current) => current.id === orderToSave.id);
    let candidate = orderToSave;
    if (
      previous &&
      candidate.stations &&
      candidate.stations.length > 0 &&
      candidate.stations === previous.stations &&
      candidate.items !== previous.items
    ) {
      candidate = {
        ...candidate,
        stations: [
          { ...candidate.stations[0], items: candidate.items },
          ...candidate.stations.slice(1),
        ],
      };
    }
    const normalized = synchronizeOrderStationsAndItems(candidate);
    const latestOrders = ordersRef.current.map((current) => current.id === normalized.id ? normalized : current);
    updateOrdersState(latestOrders);
    showToast(`Zmiany w zleceniu ${normalized.orderNumber} zatwierdzono lokalnie. Aby wysłać je na serwer, użyj przycisku „Zapisz zmiany” w lewym panelu.`, 'info');
    return true;
  };

  const saveSNChangesToServer = async (changes: SNPendingChanges): Promise<boolean> => {
    try {
      const response = await fetch('/api/sn-switchgear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      });
      if (!response.ok) return false;
      const data = await response.json();
      return Boolean(data.success && Array.isArray(data.records));
    } catch (error) {
      console.error('Błąd zapisu zestawienia SN:', error);
      return false;
    }
  };

  const handleSaveAllChanges = async () => {
    if (isSavingChanges || !hasPendingChanges) return;
    setIsSavingChanges(true);
    clearLastServerSaveError();
    const ordersAtClick = orders;
    const doorsAtClick = doorOrders;
    const snChangesAtClick = snPendingChangesRef.current;
    try {
      const [ordersSaved, doorsSaved, snSaved] = await Promise.all([
        pendingOrdersRef.current ? saveOrdersToServer(ordersAtClick) : Promise.resolve(true),
        pendingDoorOrdersRef.current ? saveDoorOrdersToServer(doorsAtClick) : Promise.resolve(true),
        snChangesAtClick ? saveSNChangesToServer(snChangesAtClick) : Promise.resolve(true),
      ]);

      // Keep edits made while the request was in flight pending for the next save.
      if (ordersSaved) pendingOrdersRef.current = hasPendingOrderChanges(ordersRef.current);
      if (doorsSaved) pendingDoorOrdersRef.current = hasPendingDoorOrderChanges(doorOrdersRef.current);
      if (snSaved && snChangesAtClick && snPendingChangesRef.current === snChangesAtClick) {
        snPendingChangesRef.current = null;
        setSnPendingChanges(null);
        setSnRefreshToken((current) => current + 1);
      }

      const stillPending = pendingOrdersRef.current || pendingDoorOrdersRef.current || Boolean(snPendingChangesRef.current);
      setHasPendingChanges(stillPending);

      if (ordersSaved && doorsSaved && snSaved) {
        if (stillPending) {
          showToast('Zapisano część zmian. Nowsze lub niezapisane zmiany nadal czekają — kliknij „Zapisz zmiany” ponownie.', 'info');
        } else {
          showToast('Wszystkie zmiany zapisane na serwerze.', 'success');
        }
      } else {
        const serverErr = getLastServerSaveError();
        showToast(
          serverErr
            ? `${serverErr} Niezapisane dane pozostały lokalnie.`
            : 'Nie udało się zapisać wszystkich zmian. Niezapisane dane pozostały lokalnie — spróbuj ponownie.',
          'warning',
        );
      }
    } finally {
      setIsSavingChanges(false);
    }
  };

  const archiveActive = currentPath === '/archiwum' || currentPath.startsWith('/archiwum/');
  const activeOrders = orders.filter((o) => !o.archivedAt);
  const archivedOrders = orders.filter((o) => Boolean(o.archivedAt));
  const selectedOrder = orders.find((o) => o.id === selectedOrderId && Boolean(o.archivedAt) === archiveActive) || null;

  // Problem orders count for header badge
  const problemOrdersCount = activeOrders.filter((o) => o.status === 'PROBLEM').length;

  // Door overdue count
  const doorOverdueCount = doorOrders.filter(
    (d) => checkDoorOrderOverdue(d.terminZamowienia, d.terminDostawy).isOverdue
  ).length;

  const existingZlSuggestions = useMemo(() => {
    return Array.from(new Set(orders.map((o) => o.orderNumber).filter(Boolean)));
  }, [orders]);

  const existingStationSuggestions = useMemo(() => {
    return Array.from(
      new Set(
        orders
          .map((o) => `${o.stationSize} ${o.projectName}`.trim())
          .filter(Boolean)
      )
    );
  }, [orders]);

  const handleSelectOrder = (orderId: string) => {
    navigate(`/zlecenia/${encodeURIComponent(orderId)}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackToDashboard = () => {
    navigate('/zlecenia');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCreateOrder = (params: {
    orderNumber: string;
    client: string;
    customerId?: string;
    contactId?: string;
    contactName?: string;
    contactEmail?: string;
    contactPhone?: string;
    projectName: string;
    stationSize: string;
    departureDate: string;
    generalNotes?: string;
    additionalInfo?: string;
  }) => {
    if (!currentProfile.canCreateOrders) {
      showToast(`Profil „${currentProfile.name}” nie ma uprawnień do tworzenia zleceń`, 'warning');
      return;
    }
    const val = validateOrderNumber(params.orderNumber, orders, undefined, new Date().getFullYear());
    if (!val.isValid) {
      showToast(val.error || 'Numer zlecenia jest zajęty', 'warning');
      return;
    }
    const newOrd = createNewOrder({
      ...params,
      orderNumber: val.normalized,
    });
    const updated = [newOrd, ...orders];
    updateOrdersState(updated);
    sessionStorage.setItem('enco_active_module', 'orders');
    sessionStorage.setItem('enco_selected_order_id', newOrd.id);
    // Każde nowe zlecenie dostaje od razu własną podstronę i adres URL.
    navigate(`/zlecenia/${encodeURIComponent(newOrd.id)}`);
    showToast(`Utworzono zlecenie ${newOrd.orderNumber} (${newOrd.projectName})`, 'success');
  };

  const handleUpdateOrderStatus = (orderId: string, updatedOrder: Order) => {
    const now = new Date().toISOString();
    const departureItem = updatedOrder.items.find((item) => item.type === 'DATA_WYJAZDU');
    const plannedDate = updatedOrder.departureDate ?? departureItem?.plannedDate ?? '';
    const syncedPrimaryItems = updatedOrder.items.map((item) => item.type === 'DATA_WYJAZDU'
      ? {
          ...item,
          plannedDate,
          updatedAt: item.plannedDate !== plannedDate ? now : item.updatedAt,
        }
      : item);

    const existingStations = Array.isArray(updatedOrder.stations) && updatedOrder.stations.length > 0
      ? updatedOrder.stations.map((st, idx) =>
          idx === 0
            ? { ...st, items: syncedPrimaryItems }
            : st,
        )
      : undefined;

    const orderWithStatus = synchronizeOrderStationsAndItems({
      ...updatedOrder,
      departureDate: plannedDate,
      items: syncedPrimaryItems,
      stations: existingStations,
      updatedAt: now,
    });

    const newOrders = orders.map((o) => (o.id === orderId ? orderWithStatus : o));
    updateOrdersState(newOrders);
  };

  const handleSaveOrderMetadata = (updatedFields: Partial<Order>) => {
    if (!selectedOrderId) return;
    const current = orders.find((o) => o.id === selectedOrderId);
    if (!current) return;

    let normalizedOrderNumber = current.orderNumber;
    if (updatedFields.orderNumber && updatedFields.orderNumber.trim()) {
      const val = validateOrderNumber(updatedFields.orderNumber, orders, current.id);
      if (!val.isValid) {
        showToast(val.error || 'Numer zlecenia jest zajęty', 'warning');
        return;
      }
      normalizedOrderNumber = val.normalized;
    }

    const syncedItems = updatedFields.departureDate !== undefined
      ? current.items.map((item) => item.type === 'DATA_WYJAZDU'
          ? { ...item, plannedDate: updatedFields.departureDate!, updatedAt: new Date().toISOString() }
          : item)
      : current.items;
    const syncedStations = current.stations && current.stations.length > 0
      ? [
          {
            ...current.stations[0],
            items: syncedItems,
            stationSize: updatedFields.stationSize ?? current.stations[0].stationSize,
          },
          ...current.stations.slice(1),
        ]
      : current.stations;
    const updated = synchronizeOrderStationsAndItems({
      ...current,
      ...updatedFields,
      items: syncedItems,
      stations: syncedStations,
      orderNumber: normalizedOrderNumber,
      updatedAt: new Date().toISOString(),
    });

    void handleSaveOrderChanges(updated);
    showToast(`Zaktualizowano dane zlecenia ${updated.orderNumber}`, 'info');
  };

  const handleDeleteOrder = (orderId: string) => {
    if (!currentProfile.canDeleteOrders) {
      showToast(`Profil „${currentProfile.name}” nie ma uprawnień do usuwania zleceń`, 'warning');
      return;
    }
    const newOrders = orders.filter((o) => o.id !== orderId);
    updateOrdersState(newOrders);
    navigate('/zlecenia');
    showToast('Zlecenie zostało usunięte', 'info');
  };

  const handleToggleArchive = (order: Order) => {
    const archived = !order.archivedAt;
    const updated: Order = { ...order, archivedAt: archived ? new Date().toISOString() : null, updatedAt: new Date().toISOString() };
    void handleSaveOrderChanges(updated);
    navigate(archived ? '/archiwum' : '/zlecenia');
  };

  const handleCancelItemEdit = () => {
    // Anulowanie zamyka formularz bez pobierania danych z serwera.
    editingItemRef.current = false;
    setEditingItem(null);
  };

  const handleSaveEditedItem = (updatedItem: OrderItem) => {
    if (!selectedOrder) return;

    const currentNormalized = synchronizeOrderStationsAndItems(selectedOrder);
    const targetStationId =
      updatedItem.stationId ||
      currentNormalized.stations?.find((st) => st.items.some((i) => i.id === updatedItem.id))?.id ||
      currentNormalized.stations?.[0]?.id;

    const nextStations = (currentNormalized.stations || []).map((st) => {
      if (st.id !== targetStationId) return st;
      return {
        ...st,
        items: st.items.map((i) => (i.id === updatedItem.id ? { ...updatedItem, stationId: st.id } : i)),
        updatedAt: new Date().toISOString(),
      };
    });

    const isPrimaryStation = currentNormalized.stations?.[0]?.id === targetStationId;
    const updatedOrder = synchronizeOrderStationsAndItems({
      ...currentNormalized,
      stations: nextStations,
      items: nextStations[0]?.items || currentNormalized.items,
      departureDate:
        isPrimaryStation && updatedItem.type === 'DATA_WYJAZDU'
          ? (updatedItem.plannedDate ?? '')
          : currentNormalized.departureDate,
      updatedAt: new Date().toISOString(),
    });

    const updatedOrders = orders.map((order) =>
      order.id === updatedOrder.id ? updatedOrder : order
    );
    updateOrdersState(updatedOrders);
    showToast(
      `Zmiany elementu „${updatedItem.name}” zapisano lokalnie. Kliknij „Zapisz zmiany” przy elemencie, aby wysłać je na serwer.`,
      'info'
    );
  };

  // Door Order Handlers
  const handleSaveDoorOrder = (savedDoorOrder: DoorOrder) => {
    if (!currentProfile.canManageDoors) {
      showToast(`Profil „${currentProfile.name}” nie posiada uprawnień do edycji drzwi`, 'warning');
      return;
    }
    const currentDoorOrders = doorOrdersRef.current;
    const exists = currentDoorOrders.some((d) => d.id === savedDoorOrder.id);
    let updated: DoorOrder[];
    if (exists) {
      updated = currentDoorOrders.map((d) => (d.id === savedDoorOrder.id ? savedDoorOrder : d));
      showToast(`Zmiany w zamówieniu drzwi ${savedDoorOrder.numerDokumentu} zatwierdzono lokalnie. Aby wysłać je na serwer, kliknij „Zapisz zmiany” w lewym panelu.`, 'info');
    } else {
      updated = [savedDoorOrder, ...currentDoorOrders];
      showToast(`Dodano zamówienie drzwi ${savedDoorOrder.numerDokumentu} lokalnie. Aby wysłać je na serwer, kliknij „Zapisz zmiany” w lewym panelu.`, 'info');
      // Nowe zamówienie drzwi od razu otwiera własną podstronę.
      navigate(`/drzwi/${encodeURIComponent(savedDoorOrder.id)}`);
    }
    updateDoorOrdersState(updated);
  };

  const handleStageDoorOrders = useCallback((stagedDoorOrders: DoorOrder[]) => {
    if (!currentProfile.canManageDoors) return;
    const updates = new Map(stagedDoorOrders.map((order) => [order.id, order]));
    pendingDoorOrdersRef.current = true;
    setHasPendingChanges(true);
    setDoorOrders((current) => {
      const updated = current.map((order) => updates.get(order.id) || order);
      doorOrdersRef.current = updated;
      saveDoorOrders(updated);
      return updated;
    });
  }, [currentProfile]);

  const handleDeleteDoorOrder = (doorOrderId: string) => {
    if (!currentProfile.canManageDoors) {
      showToast(`Profil „${currentProfile.name}” nie posiada uprawnień do usuwania drzwi`, 'warning');
      return;
    }
    const toDelete = doorOrdersRef.current.find((d) => d.id === doorOrderId);
    const updated = doorOrdersRef.current.filter((d) => d.id !== doorOrderId);
    updateDoorOrdersState(updated);
    showToast(`Usunięto lokalnie zamówienie drzwi ${toDelete?.numerDokumentu || ''}. Aby zatwierdzić zmianę na serwerze, kliknij „Zapisz zmiany” w lewym panelu.`, 'info');
  };

  const handleQuickConfirmDelivery = (doorOrder: DoorOrder) => {
    if (!currentProfile.canManageDoors) {
      showToast(`Profil „${currentProfile.name}” nie posiada uprawnień do potwierdzania dostaw`, 'warning');
      return;
    }
    const now = new Date();
    const today = getLocalDateISO(now);
    const nowIso = now.toISOString();
    const updatedHistory = doorOrder.history ? [...doorOrder.history] : [];
    updatedHistory.unshift({
      id: `h_${Date.now()}_conf`,
      timestamp: nowIso,
      field: 'terminDostawy',
      fieldName: 'Termin dostawy',
      oldValue: doorOrder.terminDostawy ? formatDatePL(doorOrder.terminDostawy) : 'Nieustalony',
      newValue: formatDatePL(today),
      note: `Potwierdzenie przyjęcia dostawy przez profil ${currentProfile.name}`,
    });

    const updatedOrder: DoorOrder = {
      ...doorOrder,
      terminDostawy: today,
      history: updatedHistory,
      updatedAt: nowIso,
    };
    handleSaveDoorOrder(updatedOrder);
  };

  return (
    <div className="min-h-screen bg-slate-100/70 text-slate-900 flex flex-col font-sans">
      {/* Top Bar */}
      <Header
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        onNewOrder={() => setIsNewOrderModalOpen(true)}
        onNewDoorOrder={() => {
          setEditingDoorOrder(null);
          setIsDoorOrderModalOpen(true);
        }}
        onRefresh={() => void refreshDataFromServer({ discardPending: true, showMessage: true })}
        hasPendingChanges={hasPendingChanges}
        isSavingChanges={isSavingChanges}
        onSaveChanges={() => void handleSaveAllChanges()}
        onOpenArchive={() => navigate('/archiwum')}
        onOpenDatabases={() => setIsDatabaseManagementOpen(true)}
        archiveActive={archiveActive}
        archiveCount={archivedOrders.length}
        activeTab={filterTab}
        onSelectTab={(tab) => {
          setFilterTab(tab);
          navigate('/zlecenia');
        }}
        problemCount={problemOrdersCount}
        actionOrders={activeOrders}
        activeModule={activeModule}
        onSelectModule={(mod) => navigate(mod === 'dashboard' ? '/dashboard' : mod === 'material' ? '/zestawienie' : mod === 'actions' ? '/dzialania' : mod === 'doors' ? '/drzwi' : mod === 'sn' ? '/rozdzielnice-sn' : mod === 'calendar' ? '/kalendarz' : mod === 'documents' ? '/dokumenty' : '/zlecenia')}
        doorOrdersCount={doorOrders.length}
        doorOverdueCount={doorOverdueCount}
        currentProfile={currentProfile}
        authUser={authUser}
        onLogout={onLogout}
        onOpenUserAdmin={() => setIsUserManagementOpen(true)}
        onOpenSystemAdmin={() => setIsSystemAdminOpen(true)}
        onOpenOrder={handleSelectOrder}
      />

      {/* Main Viewport */}
      <main className={`flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 transition-[padding] duration-200 ${sidebarOpen ? 'lg:pl-[clamp(236px,calc(16vw+16px),296px)]' : ''} ${
        selectedOrder ? (orderTasksPanelOpen ? 'max-w-full lg:pr-[363px]' : 'max-w-full lg:pr-3') : activeModule === 'doors' || activeModule === 'material' ? 'max-w-full 2xl:max-w-[1800px]' : 'max-w-[1800px]'
      }`}>
        {activeModule === 'dashboard' ? (
          <DashboardModuleView orders={activeOrders} onSelectOrder={handleSelectOrder} />
        ) : activeModule === 'material' ? (
          <MaterialScheduleView
            orders={activeOrders}
            doorOrders={doorOrders}
            onSelectOrder={handleSelectOrder}
            onBackToOrders={() => navigate('/zlecenia')}
          />
        ) : activeModule === 'actions' ? (
          <ActionDashboardErrorBoundary onGoToOrders={() => navigate('/zlecenia')}>
            <ActionDashboardView
              orders={activeOrders}
              doorOrders={doorOrders}
              onSelectOrder={handleSelectOrder}
              onOpenDoorModule={() => navigate('/drzwi')}
              currentProfile={currentProfile}
            />
          </ActionDashboardErrorBoundary>
        ) : activeModule === 'calendar' ? (
          <CalendarView
            orders={activeOrders}
            onSelectOrder={handleSelectOrder}
            onSaveOrderChanges={handleSaveOrderChanges}
            canEditDates={currentProfile.canEditDepartureDate}
          />
        ) : activeModule === 'sn' ? (
          <SNOrdersView
            orders={orders}
            currentProfile={currentProfile}
            onNavigateToOrder={handleSelectOrder}
            pendingChanges={snPendingChanges}
            refreshToken={snRefreshToken}
            onPendingChangesChange={handleSNPendingChangesChange}
          />
        ) : activeModule === 'documents' ? (
          <DocumentsModuleView orders={activeOrders} currentProfile={currentProfile} onOpenDocument={(order) => { setDocumentOrderId(order.id); setIsDocumentFormOpen(true); }} />
        ) : activeModule === 'doors' ? (
          selectedDoorOrderId ? (
            (() => {
              const doorOrder = doorOrders.find((item) => item.id === selectedDoorOrderId);
              if (!doorOrder) return <div className="rounded-xl border border-slate-200 bg-white p-8 text-center"><h2 className="text-lg font-bold">Nie znaleziono zamówienia drzwi</h2><button type="button" onClick={() => navigate('/drzwi')} className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white">Wróć do modułu drzwi</button></div>;
              return <DoorOrderDetailView order={doorOrder} onBack={() => navigate('/drzwi')} onEdit={() => { setEditingDoorOrder(doorOrder); setIsDoorOrderModalOpen(true); }} onDelete={() => { handleDeleteDoorOrder(doorOrder.id); navigate('/drzwi'); }} onQuickConfirm={() => handleQuickConfirmDelivery(doorOrder)} currentProfile={currentProfile} />;
            })()
          ) : (
          <DoorOrdersView
            doorOrders={doorOrders}
            orders={orders}
            onOpenDoorOrder={(doorOrd) => navigate(`/drzwi/${encodeURIComponent(doorOrd.id)}`)}
            onAddDoorOrder={() => {
              setEditingDoorOrder(null);
              setIsDoorOrderModalOpen(true);
            }}
            onEditDoorOrder={(doorOrd) => {
              setEditingDoorOrder(doorOrd);
              setIsDoorOrderModalOpen(true);
            }}
            onStageDoorOrders={handleStageDoorOrders}
            onDeleteDoorOrder={handleDeleteDoorOrder}
            onQuickConfirmDelivery={handleQuickConfirmDelivery}
            onNavigateToOrder={(ordId) => navigate(`/zlecenia/${encodeURIComponent(ordId)}`)}
            currentProfile={currentProfile}
          />
          )
        ) : selectedOrder ? (
          <OrderDetailView
            order={selectedOrder}
            doorOrders={doorOrders}
            onBack={archiveActive ? () => navigate('/archiwum') : handleBackToDashboard}
            onArchive={() => handleToggleArchive(selectedOrder)}
            isArchived={Boolean(selectedOrder.archivedAt)}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            onOpenDocumentWorkspace={(order) => {
              setDocumentOrderId(order.id);
              setIsDocumentFormOpen(true);
            }}
            onOpenEditOrderModal={() => setIsEditOrderModalOpen(true)}
            onOpenEditItemModal={(item) => {
              editingItemRef.current = true;
              setEditingItem(item);
            }}
            onNavigateToDoorModule={(numerDokumentu) => {
              const matchingDoor = doorOrders.find((item) => item.numerDokumentu === numerDokumentu);
              navigate(matchingDoor ? `/drzwi/${encodeURIComponent(matchingDoor.id)}` : '/drzwi');
            }}
            onCreateDoorOrder={(defaultZl, defaultStation) => {
              setEditingDoorOrder(null);
              setNewDoorOrderDefaults({
                zl: defaultZl,
                realizacje: defaultStation,
              });
              setIsDoorOrderModalOpen(true);
            }}
            currentProfile={currentProfile}
            onOrderTasksPanelOpenChange={setOrderTasksPanelOpen}
          />
        ) : archiveActive ? (
          <section className="space-y-4">
            <div className="flex items-center gap-3"><Archive className="w-6 h-6 text-slate-600" /><h1 className="text-xl font-bold">Archiwum zleceń</h1><span className="text-sm text-slate-500">({archivedOrders.length})</span></div>
            <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" /><input value={archiveSearch} onChange={(e) => setArchiveSearch(e.target.value)} placeholder="Szukaj w archiwum: numer, klient, projekt..." className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-10 pr-3 text-sm" /></div>
            <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
              {archivedOrders.filter((o) => [o.orderNumber, o.client, o.projectName, o.stationSize].some((v) => v.toLowerCase().includes(archiveSearch.toLowerCase().trim()))).map((o) => (
                <div key={o.id} className="flex flex-wrap items-center gap-3 p-4 hover:bg-slate-50">
                  <button type="button" onClick={() => navigate(`/archiwum/${encodeURIComponent(o.id)}`)} className="flex-1 min-w-0 text-left">
                    <span className="font-bold text-blue-700">{o.orderNumber}</span><span className="ml-3 text-sm text-slate-700">{o.projectName}</span><p className="text-xs text-slate-500 mt-1">{o.client} · {o.stationSize}</p>
                  </button>
                  <button type="button" onClick={() => handleToggleArchive(o)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold hover:bg-slate-100"><RotateCcw className="w-4 h-4" />Przywróć</button>
                </div>
              ))}
              {archivedOrders.length === 0 && <p className="p-8 text-center text-slate-500">Archiwum jest puste.</p>}
            </div>
          </section>
        ) : (
          <DashboardView
            orders={activeOrders}
            onSelectOrder={handleSelectOrder}
            onNewOrder={() => setIsNewOrderModalOpen(true)}
            filterTab={filterTab}
            onFilterTabChange={setFilterTab}
            doorOrders={doorOrders}
            onOpenDoorModule={() => navigate('/drzwi')}
            onOpenMaterialSchedule={() => navigate('/zestawienie')}
            currentProfile={currentProfile}
          />
        )}
      </main>

      {/* Quiet Corporate Footer */}
      <footer className="bg-slate-900 border-t border-slate-800 py-6 text-slate-400 text-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-200">ENCO FLOW</span>
            <span className="text-slate-600">·</span>
            <span>System kontroli kompletności i monitorowania stacji transformatorowych</span>
          </div>
          <div className="text-slate-400">
            Dedykowane narzędzie operacyjne dla ENCO Sp. z o.o.
          </div>
        </div>
      </footer>

      {/* Modals */}
      {isDocumentFormOpen && (() => { const documentOrder = orders.find((order) => String(order.id) === String(documentOrderId)); return documentOrder ? <DocumentWorkspace order={documentOrder} onClose={() => setIsDocumentFormOpen(false)} onSaveOrderChanges={handleSaveOrderChanges} currentProfile={currentProfile} canDownload={currentProfile.canDownload} /> : null; })()}
            <DatabaseManagementModal isOpen={isDatabaseManagementOpen} onClose={() => setIsDatabaseManagementOpen(false)} onOpenCustomers={() => setIsCustomerDatabaseOpen(true)} />
      <CustomerDatabaseModal isOpen={isCustomerDatabaseOpen} onClose={() => setIsCustomerDatabaseOpen(false)} />

      <NewOrderModal
        isOpen={isNewOrderModalOpen}
        onClose={() => setIsNewOrderModalOpen(false)}
        onSubmit={handleCreateOrder}
        existingOrders={orders}
      />

      <EditOrderModal
        order={selectedOrder}
        isOpen={isEditOrderModalOpen}
        onClose={() => setIsEditOrderModalOpen(false)}
        onSave={handleSaveOrderMetadata}
        onDelete={handleDeleteOrder}
        existingOrders={orders}
        currentProfile={currentProfile}
      />

      <EditItemModal
        item={editingItem}
        orderItems={
          selectedOrder?.stations?.find(
            (st) => st.id === editingItem?.stationId || st.items.some((i) => i.id === editingItem?.id),
          )?.items ||
          selectedOrder?.items ||
          []
        }
        doorOrders={doorOrders}
        isOpen={Boolean(editingItem)}
        onClose={() => {
          editingItemRef.current = false;
          setEditingItem(null);
        }}
        onCancel={handleCancelItemEdit}
        onSave={handleSaveEditedItem}
        currentProfile={currentProfile}
      />

      <DoorOrderModal
        order={editingDoorOrder}
        isOpen={isDoorOrderModalOpen}
        onClose={() => {
          setIsDoorOrderModalOpen(false);
          setEditingDoorOrder(null);
          setNewDoorOrderDefaults({});
        }}
        onSave={(savedDoor) => {
          handleSaveDoorOrder(savedDoor);
          setNewDoorOrderDefaults({});
        }}
        orders={orders}
        existingZlSuggestions={existingZlSuggestions}
        existingStationSuggestions={existingStationSuggestions}
        initialZl={newDoorOrderDefaults.zl}
        initialRealizacje={newDoorOrderDefaults.realizacje}
        onDelete={(id) => {
          handleDeleteDoorOrder(id);
          setIsDoorOrderModalOpen(false);
          setEditingDoorOrder(null);
        }}
        currentProfile={currentProfile}
      /> 
      
      <UserManagementModal
        isOpen={isUserManagementOpen}
        onClose={() => setIsUserManagementOpen(false)}
        currentUserId={authUser.id}
        onUsersChanged={onRefreshAuthUser}
      />

      <AdminSystemModal
        isOpen={isSystemAdminOpen}
        onClose={() => setIsSystemAdminOpen(false)}
        onDataRestored={() => {
          onRefreshAuthUser();
          void refreshDataFromServer({ discardPending: true });
        }}
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 bg-slate-900 text-white text-xs font-semibold rounded-lg shadow-xl border border-slate-800 animate-in fade-in slide-in-from-bottom-3 duration-200">
          {toastMessage.type === 'success' && (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          {toastMessage.type === 'warning' && (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          )}
          {toastMessage.type === 'info' && (
            <Info className="w-4 h-4 text-blue-400 shrink-0" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}
    </div>
  );
}

// The application workspace is mounted only after a valid server session is established.
export default function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [startupError, setStartupError] = useState('');
  const [publicHealth, setPublicHealth] = useState<PublicHealthStatus | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const initializeAuthentication = async () => {
      setAuthReady(false);
      setStartupError('');
      try {
        const health = await fetchPublicHealth();
        if (cancelled) return;
        setPublicHealth(health);
        if (health.status === 'fail_safe') {
          setStartupError(
            health.failureMessage ||
              'System uruchomiony w trybie awaryjnym Fail-Safe. Zapisy i logowanie zostały wstrzymane.',
          );
          setAuthUser(null);
          return;
        }
        const user = await getCurrentAuthUser();
        if (cancelled) return;
        if (user) {
          setAuthUser(user);
          setSetupRequired(false);
        } else {
          const status = await getBootstrapStatus();
          if (cancelled) return;
          setAuthUser(null);
          setSetupRequired(status.needsSetup);
        }
      } catch (error) {
        if (!cancelled) {
          setStartupError(error instanceof Error ? error.message : 'Nie można połączyć się z serwerem logowania.');
        }
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    };
    void initializeAuthentication();
    return () => { cancelled = true; };
  }, [retryCount]);

  const refreshAuthenticatedUser = async () => {
    try {
      const user = await getCurrentAuthUser();
      if (user) setAuthUser(user);
      else setAuthUser(null);
    } catch (error) {
      console.error('Nie udało się odświeżyć uprawnień konta:', error);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutAuth();
    } catch (error) {
      console.warn('Sesja mogła już wygasnąć:', error);
    } finally {
      setAuthUser(null);
      setSetupRequired(false);
      setStartupError('');
    }
  };

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-white">
        <div className="flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 px-5 py-4 text-sm text-slate-300">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
          Sprawdzanie sesji ENCO Flow…
        </div>
      </div>
    );
  }

  if (startupError && !authUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col">
        <SystemHealthBanner health={publicHealth} onRetry={() => setRetryCount((count) => count + 1)} />
        <main className="flex flex-1 items-center justify-center p-4">
          <section className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-7 text-center shadow-2xl">
            <h1 className="text-lg font-black">
              {publicHealth?.status === 'fail_safe'
                ? 'System zatrzymany w trybie Fail-Safe'
                : 'Nie można połączyć się z logowaniem'}
            </h1>
            <p className="mt-3 text-sm leading-6 text-slate-400">{startupError}</p>
            <button type="button" onClick={() => setRetryCount((count) => count + 1)}
              className="mt-5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-500">
              Spróbuj ponownie
            </button>
          </section>
        </main>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col">
        <SystemHealthBanner health={publicHealth} onRetry={() => setRetryCount((count) => count + 1)} />
        <div className="flex-1">
          <AuthScreen
            setupRequired={setupRequired}
            onAuthenticated={(user) => {
              setAuthUser(user);
              setSetupRequired(false);
              setStartupError('');
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <>
      <SystemHealthBanner health={publicHealth} onRetry={() => setRetryCount((count) => count + 1)} />
      <AppWorkspace
        authUser={authUser}
        onLogout={() => { void handleLogout(); }}
        onRefreshAuthUser={() => { void refreshAuthenticatedUser(); }}
      />
    </>
  );
}
