import type { ItemStatus, OrderItemRecord, OrderRecord, OrderStationRecord } from '../types/station.ts';
import { normalizeItemType } from './itemRegistry.ts';
import { buildSectionsANFromStation, synchronizeOrderStationsAndItems } from './stationProjection.ts';

export interface DoorOrderSummaryLike {
  id: string;
  numerDokumentu: string;
  numeryZl: string[];
  terminZamowienia?: string;
  terminDostawy?: string;
  uwagi?: string;
}

export interface MaterialScheduleStationBreakdown {
  stationId: string;
  stationCode: string;
  stationName: string;
  stationSize: string;
  stationType: string;
  snLabel: string;
  snStatus: ItemStatus;
  snPyskowice: boolean;
  nnLabel: string;
  nnStatus: ItemStatus;
  nnPyskowice: boolean;
  drzwiLabel: string;
  drzwiStatus: ItemStatus;
  szafkaLabel: string;
  szafkaStatus: ItemStatus;
  szafkaPyskowice: boolean;
  mostLabel: string;
  mostStatus: ItemStatus;
  trafoLabel: string;
  trafoStatus: ItemStatus;
  trafoPyskowice: boolean;
  pokrywyWkladyLabel: string;
  pyskowiceCount: number;
  pyskowiceTotal: number;
  readyCount: number;
  totalItems: number;
}

export interface MaterialScheduleRow {
  orderId: string;
  orderNumber: string;
  client: string;
  orderStatus: OrderRecord['status'];
  stationCount: number;
  // Dokładnie 16 zatwierdzonych kolumn Widoku 2 (Zestawienie techniczno-materiałowe)
  col1DataWyjazdu: string;
  col1DataWyjazduRaw: string;
  col2NazwaTematu: string;
  col3TypStacji: string;
  col4NrZL: string;
  col5SN: string;
  col5SNStatus: ItemStatus;
  col6Drzwi: string;
  col6DrzwiStatus: ItemStatus;
  col7WkladkiBezpiecznikowe: string;
  col8NN: string;
  col8NNStatus: ItemStatus;
  col9NrNN: string;
  col10Szafka: string;
  col10SzafkaStatus: ItemStatus;
  col11PrzekladnikiSensory: string;
  col12CpzSzkKpl: string;
  col13MostKablowySN: string;
  col13MostStatus: ItemStatus;
  col14PokrywyWklady: string;
  col15KombajnInne: string;
  col16Opisy: string;
  stations: MaterialScheduleStationBreakdown[];
}

function formatDateCompact(dateStr?: string): string {
  if (!dateStr || !dateStr.trim()) return 'Nieustalony';
  const parts = dateStr.trim().split('-');
  if (parts.length === 3) return `${parts[2]}.${parts[1]}.${parts[0]}`;
  return dateStr;
}

function findItem(items: OrderItemRecord[], type: string): OrderItemRecord | undefined {
  const norm = normalizeItemType(type);
  return items.find((it) => normalizeItemType(it.type) === norm);
}

function matchDoorOrder(
  doorOrders: DoorOrderSummaryLike[],
  orderNumber: string,
  numerDokumentu?: string,
): DoorOrderSummaryLike | undefined {
  if (!doorOrders || doorOrders.length === 0) return undefined;
  if (numerDokumentu && numerDokumentu.trim()) {
    const clean = numerDokumentu.trim().toLowerCase();
    const match = doorOrders.find((d) => String(d.numerDokumentu || '').trim().toLowerCase() === clean);
    if (match) return match;
  }
  const cleanOrd = String(orderNumber || '').trim().toUpperCase();
  if (!cleanOrd) return undefined;
  return doorOrders.find((d) =>
    (d.numeryZl || []).some((zl) => {
      const cleanZl = String(zl || '').trim().toUpperCase();
      if (cleanZl === cleanOrd) return true;
      const numOrd = cleanOrd.replace(/[^0-9]/g, '');
      const numZl = cleanZl.replace(/[^0-9]/g, '');
      return Boolean(numOrd && numZl && (numOrd === numZl || cleanZl.includes(cleanOrd)));
    }),
  );
}

function summarizeStationForBreakdown(
  order: OrderRecord,
  station: OrderStationRecord,
  doorOrders: DoorOrderSummaryLike[],
): MaterialScheduleStationBreakdown {
  const items = station.items || [];
  const sec = buildSectionsANFromStation(order, station);

  const snItem = findItem(items, 'ROZDZIELNICA_SN');
  const nnItem = findItem(items, 'ROZDZIELNICA_NN');
  const drItem = findItem(items, 'DRZWI');
  const telItem = findItem(items, 'SZAFKA_TELEMECHANIKI');
  const mostItem = findItem(items, 'MOST');
  const trafoItem = findItem(items, 'TRANSFORMATOR');

  const snLabelParts = [
    sec.F.producent === 'Schneider Electric' ? 'Schneider' : sec.F.producent,
    sec.F.model,
    sec.F.konfiguracjaPol,
  ].filter(Boolean);
  const snLabel = snLabelParts.length > 0 ? snLabelParts.join(' ') : 'Brak konfig. SN';

  const nnParts = [sec.H.typRozdzielnicy, sec.H.iloscPol ? `${sec.H.iloscPol}p.` : ''].filter(Boolean);
  const nnLabel = nnParts.length > 0 ? nnParts.join(' ') : 'Brak NN';

  const linkedDoor = matchDoorOrder(doorOrders, order.orderNumber, sec.C.numerDokumentu);
  const drzwiParts = [
    sec.C.typ,
    sec.C.ilosc ? `${sec.C.ilosc} szt.` : '',
    linkedDoor?.numerDokumentu ? `(${linkedDoor.numerDokumentu})` : '',
  ].filter(Boolean);
  const drzwiLabel = drzwiParts.length > 0 ? drzwiParts.join(' ') : 'Brak danych';

  const szafkaLabel = [sec.J.typ, sec.J.typSterownika].filter(Boolean).join(' · ') || 'Brak telemech.';

  const mostLabel =
    sec.G.glowicaStrona1 || sec.G.glowicaStrona2
      ? `${sec.G.glowicaStrona1 || '—'} / ${sec.G.glowicaStrona2 || '—'}`
      : sec.G.typPrzekroj || sec.G.rodzajKabla || 'Brak mostu';

  const trafoLabel =
    [sec.K.trafoProducent, sec.K.trafoTyp, sec.K.trafoMocKVA ? `${sec.K.trafoMocKVA} kVA` : '']
      .filter(Boolean)
      .join(' ') || 'Brak danych';

  const pokrywyParts: string[] = [];
  if (sec.B.pokrywyNN) pokrywyParts.push(`NN: ${sec.B.pokrywyNN}${sec.B.pokrywyNNSaWPyskowicach ? ' (P)' : ''}`);
  if (sec.B.pokrywySN) pokrywyParts.push(`SN: ${sec.B.pokrywySN}${sec.B.pokrywySNSaWPyskowicach ? ' (P)' : ''}`);
  if (sec.B.wkladkiSN) pokrywyParts.push(`Wkł. SN: ${sec.B.wkladkiSN}${sec.B.wkladkiSNSaWPyskowicach ? ' (P)' : ''}`);
  const pokrywyWkladyLabel = pokrywyParts.length > 0 ? pokrywyParts.join(' · ') : '—';

  const pyskowiceChecks = [
    sec.F.snWPyskowicach,
    sec.H.nnWPyskowicach,
    sec.J.szafkaWPyskowicach,
    sec.K.trafoWPyskowicach,
    sec.B.pokrywyNNSaWPyskowicach,
    sec.B.pokrywySNSaWPyskowicach,
    sec.B.wkladkiSNSaWPyskowicach,
  ];
  const pyskowiceCount = pyskowiceChecks.filter(Boolean).length;

  return {
    stationId: station.id,
    stationCode: station.stationCode,
    stationName: station.stationName,
    stationSize: station.stationSize || sec.B.rozmiar || order.stationSize || '—',
    stationType: station.stationType || sec.B.typObudowy || '—',
    snLabel,
    snStatus: snItem?.status || 'NOT_ORDERED',
    snPyskowice: sec.F.snWPyskowicach,
    nnLabel,
    nnStatus: nnItem?.status || 'NOT_ORDERED',
    nnPyskowice: sec.H.nnWPyskowicach,
    drzwiLabel,
    drzwiStatus: drItem?.status || 'NOT_ORDERED',
    szafkaLabel,
    szafkaStatus: telItem?.status || 'NOT_ORDERED',
    szafkaPyskowice: sec.J.szafkaWPyskowicach,
    mostLabel,
    mostStatus: mostItem?.status || 'NOT_ORDERED',
    trafoLabel,
    trafoStatus: trafoItem?.status || 'NOT_ORDERED',
    trafoPyskowice: sec.K.trafoWPyskowicach,
    pokrywyWkladyLabel,
    pyskowiceCount,
    pyskowiceTotal: pyskowiceChecks.length,
    readyCount: items.filter((i) => i.status === 'READY').length,
    totalItems: items.length,
  };
}

function joinUnique(values: string[], fallback = '—'): string {
  const unique = Array.from(new Set(values.map((v) => v.trim()).filter((v) => v && v !== '—')));
  return unique.length > 0 ? unique.join(' | ') : fallback;
}

const MATERIAL_STATUS_PRIORITY: Record<ItemStatus, number> = {
  PROBLEM: 0,
  NOT_ORDERED: 1,
  ORDERED: 2,
  IN_PROGRESS: 3,
  READY: 4,
  NOT_APPLICABLE: 5,
};

function aggregateMaterialStatus(statuses: ItemStatus[]): ItemStatus {
  const applicable = statuses.filter((status) => status !== 'NOT_APPLICABLE');
  if (applicable.length === 0) {
    return statuses.length > 0 ? 'NOT_APPLICABLE' : 'NOT_ORDERED';
  }
  return applicable.reduce((worst, current) =>
    MATERIAL_STATUS_PRIORITY[current] < MATERIAL_STATUS_PRIORITY[worst] ? current : worst,
  );
}

export function buildMaterialScheduleRows(
  orders: OrderRecord[],
  doorOrders: DoorOrderSummaryLike[] = [],
): MaterialScheduleRow[] {
  return (orders || []).map((rawOrder) => {
    const order = synchronizeOrderStationsAndItems(rawOrder);
    const stations = order.stations || [];
    const sectionsList = stations.map((st) => buildSectionsANFromStation(order, st));
    const breakdowns = stations.map((st) => summarizeStationForBreakdown(order, st, doorOrders));

    const firstSection = sectionsList[0];
    const firstBreakdown = breakdowns[0];

    const dataWyjazduRaw = firstSection?.N.dataTransportu || order.departureDate || '';
    const dataWyjazdu = formatDateCompact(dataWyjazduRaw);

    const wkladkiValues = sectionsList.map((sec) => {
      if (sec.F.wkladki) return sec.F.wkladki;
      const size = (sec.B.rozmiar || order.stationSize || '').toLowerCase();
      if (size.includes('250')) return 'wg dob. (25 A / 4 A)';
      return '—';
    });

    const przekladnikiValues = sectionsList.map((sec) => {
      const parts: string[] = [];
      if (sec.J.sensoryNapieciowe) parts.push(`Sensory: ${sec.J.sensoryNapieciowe}`);
      if (sec.I.tablicaKategoria) parts.push(`Pomiar: ${sec.I.tablicaKategoria}`);
      if (sec.I.wskaznikiTyp) parts.push(`Wsk.: ${sec.I.wskaznikiTyp}`);
      return parts.join(', ');
    });

    const cpzValues = sectionsList.map((sec) => {
      if (sec.H.cpzSzkKpl) return sec.H.cpzSzkKpl;
      if (sec.I.rpwKategoria) return `RPW: ${sec.I.rpwKategoria}`;
      return '';
    });

    const kombajnValues = sectionsList.map((sec) => {
      const parts: string[] = [];
      if (sec.F.kombajnInne) parts.push(sec.F.kombajnInne);
      if (sec.N.dodatkoweOpis) parts.push(sec.N.dodatkoweOpis);
      if (sec.K.trafoMocKVA) parts.push(`Trafo ${sec.K.trafoMocKVA} kVA`);
      return parts.join(' · ');
    });

    const opisyValues = sectionsList.map((sec) => {
      const parts: string[] = [];
      if (sec.E.wymaganeOpisy) parts.push(sec.E.wymaganeOpisy);
      if (sec.E.sposobWykonania) parts.push(`(${sec.E.sposobWykonania})`);
      if (order.generalNotes && !sec.E.wymaganeOpisy) parts.push(order.generalNotes);
      return parts.join(' ');
    });

    const typStacji = joinUnique(
      stations.map((s) => s.stationSize || s.stationType || order.stationSize),
      order.stationSize || '—',
    );

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      client: order.client,
      orderStatus: order.status,
      stationCount: stations.length,
      col1DataWyjazdu: dataWyjazdu,
      col1DataWyjazduRaw: dataWyjazduRaw,
      col2NazwaTematu: order.projectName,
      col3TypStacji: stations.length > 1 ? `${typStacji} (${stations.length} st.)` : typStacji,
      col4NrZL: order.orderNumber,
      col5SN: joinUnique(breakdowns.map((b) => b.snLabel)),
      col5SNStatus: aggregateMaterialStatus(breakdowns.map((item) => item.snStatus)),
      col6Drzwi: joinUnique(breakdowns.map((b) => b.drzwiLabel)),
      col6DrzwiStatus: aggregateMaterialStatus(breakdowns.map((item) => item.drzwiStatus)),
      col7WkladkiBezpiecznikowe: joinUnique(wkladkiValues),
      col8NN: joinUnique(breakdowns.map((b) => b.nnLabel)),
      col8NNStatus: aggregateMaterialStatus(breakdowns.map((item) => item.nnStatus)),
      col9NrNN: joinUnique(sectionsList.map((s) => s.H.nrNN || s.H.kategoria)),
      col10Szafka: joinUnique(breakdowns.map((b) => b.szafkaLabel)),
      col10SzafkaStatus: aggregateMaterialStatus(breakdowns.map((item) => item.szafkaStatus)),
      col11PrzekladnikiSensory: joinUnique(przekladnikiValues),
      col12CpzSzkKpl: joinUnique(cpzValues),
      col13MostKablowySN: joinUnique(breakdowns.map((b) => b.mostLabel)),
      col13MostStatus: aggregateMaterialStatus(breakdowns.map((item) => item.mostStatus)),
      col14PokrywyWklady: joinUnique(breakdowns.map((b) => b.pokrywyWkladyLabel)),
      col15KombajnInne: joinUnique(kombajnValues),
      col16Opisy: joinUnique(opisyValues),
      stations: breakdowns,
    };
  });
}
