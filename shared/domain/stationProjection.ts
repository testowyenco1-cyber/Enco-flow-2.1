import {
  ITEM_DEFINITION_ORDER,
  createDefaultItemsForScope,
  normalizeItemDetails,
  normalizeItemType,
} from './itemRegistry.ts';
import type {
  ItemStatus,
  OrderItemRecord,
  OrderRecord,
  OrderStationRecord,
  OrderStatus,
  StationSectionsAN,
} from '../types/station.ts';

export function calculateOrderStatus(items: Array<{ status: ItemStatus | string }>): OrderStatus {
  if (!items || items.length === 0) return 'NOT_STARTED';
  if (items.some((item) => item.status === 'PROBLEM')) return 'PROBLEM';
  if (items.every((item) => item.status === 'READY' || item.status === 'NOT_APPLICABLE')) return 'READY';
  if (items.some((item) => item.status === 'ORDERED' || item.status === 'IN_PROGRESS' || item.status === 'READY')) {
    return 'IN_PROGRESS';
  }
  return 'NOT_STARTED';
}

export function inferStationTypeFromSize(stationSize: string): 'BEK' | 'NZ' | '' {
  const upper = String(stationSize || '').trim().toUpperCase();
  if (upper.startsWith('NZ')) return 'NZ';
  if (upper.startsWith('BEK')) return 'BEK';
  return '';
}

function getItemByType(items: OrderItemRecord[], rawType: string): OrderItemRecord | undefined {
  const target = normalizeItemType(rawType);
  return items.find((it) => normalizeItemType(it.type) === target);
}

export function buildSectionsANFromStation(
  order: Pick<OrderRecord, 'projectName' | 'client' | 'stationSize' | 'generalNotes' | 'departureDate'>,
  station: Pick<OrderStationRecord, 'stationCode' | 'stationName' | 'stationType' | 'stationSize' | 'items'> & {
    sectionsAN?: Partial<StationSectionsAN>;
  },
): StationSectionsAN {
  const items = station.items || [];
  const dOf = (type: string) => getItemByType(items, type)?.details || {};
  const itemOf = (type: string) => getItemByType(items, type);

  const ob = dOf('OBUDOWA');
  const dr = dOf('DRZWI');
  const kol = dOf('KOLORY');
  const op = dOf('OPISY');
  const sn = dOf('ROZDZIELNICA_SN');
  const most = dOf('MOST');
  const nn = dOf('ROZDZIELNICA_NN');
  const tab = dOf('TABLICA_POMIAROWA');
  const rpw = dOf('RPW');
  const wsk = dOf('WSKAZNIKI_ZWARC');
  const tel = dOf('SZAFKA_TELEMECHANIKI');
  const tr = dOf('TRANSFORMATOR');
  const tpw = dOf('TRANSFORMATOR_POTRZEB_WLASNYCH');
  const rys = dOf('RYS_AKCEPTACJA');
  const pow = dOf('POWYKONAWCZA');
  const zap = dOf('ZAP_SERWISPOL');
  const zam = dOf('ZAM_SERWISPOL');
  const mon = dOf('ZLECENIE_MONTAZU');
  const wyj = dOf('DATA_WYJAZDU');
  const wyjItem = itemOf('DATA_WYJAZDU');
  const dod = dOf('DODATKOWE');

  const existingA = station.sectionsAN?.A;

  return {
    A: {
      stationCode: station.stationCode || existingA?.stationCode || 'ST-1',
      stationName: station.stationName || existingA?.stationName || order.projectName || 'Stacja główna',
      stationType:
        station.stationType ||
        (ob.typObudowy === 'BEK' || ob.typObudowy === 'NZ'
          ? ob.typObudowy
          : inferStationTypeFromSize(station.stationSize || order.stationSize)),
      stationSize: station.stationSize || ob.rozmiar || order.stationSize || '',
      projectName: order.projectName || '',
      client: order.client || '',
      uwagiHandlowe: existingA?.uwagiHandlowe ?? order.generalNotes ?? '',
    },
    B: {
      typObudowy: String(ob.typObudowy || station.stationType || ''),
      rozmiar: String(ob.rozmiar || station.stationSize || ''),
      szerokosc: ob.szerokosc ?? '',
      glebokosc: ob.glebokosc ?? '',
      wysokosc: ob.wysokosc ?? '',
      dataZlecenia: String(ob.dataZlecenia || ''),
      dataGotowosci: String(ob.dataGotowosci || ''),
      przepustyNN: String(ob.przepustyNN || ''),
      przepustySN: String(ob.przepustySN || ''),
      pokrywyNN: String(ob.pokrywyNN || ''),
      pokrywyNNSaWPyskowicach: Boolean(ob.pokrywyNNSaWPyskowicach),
      pokrywySN: String(ob.pokrywySN || ''),
      pokrywySNSaWPyskowicach: Boolean(ob.pokrywySNSaWPyskowicach),
      wkladkiSN: String(ob.wkladkiSN || ''),
      wkladkiSNSaWPyskowicach: Boolean(ob.wkladkiSNSaWPyskowicach),
    },
    C: {
      ilosc: String(dr.ilosc ?? ''),
      typ: String(dr.typ || ''),
      lokalizacja: String(dr.lokalizacja || ''),
      dodatkoweWyposazenie: String(dr.dodatkoweWyposazenie || ''),
      numerDokumentu: String(dr.numerDokumentu || ''),
    },
    D: {
      kolorObudowy: String(kol.kolorObudowy || ''),
      kolorDrzwi: String(kol.kolorDrzwi || ''),
      koloryDodatkowe: String(kol.koloryDodatkowe || ''),
      numeryRal: String(kol.numeryRal || ''),
    },
    E: {
      wymaganeOpisy: String(op.wymaganeOpisy || ''),
      sposobWykonania: String(op.sposobWykonania || ''),
    },
    F: {
      producent: String(sn.producent || ''),
      model: String(sn.model || sn.typRozdzielnicy || ''),
      liczbaPol: sn.liczbaPol ?? sn.iloscPol ?? '',
      konfiguracjaPol: String(sn.konfiguracjaPol || ''),
      numerSeryjny: String(sn.numerSeryjny || ''),
      parametryTechniczne: String(sn.parametryTechniczne || ''),
      wkladki: String(sn.wkladki || ''),
      kombajnInne: String(sn.kombajnInne || ''),
      dataDostawyPlan: String(sn.dataDostawyPlan || ''),
      dataDostawyFakt: String(sn.dataDostawyFakt || ''),
      dataPlDostawyPyskowice: String(sn.dataPlDostawyPyskowice || ''),
      snWPyskowicach: Boolean(sn.snWPyskowicach),
    },
    G: {
      rodzajKabla: String(most.rodzajKabla || ''),
      typPrzekroj: String(most.typPrzekroj || ''),
      dlugosc: String(most.dlugosc ?? ''),
      glowicaStrona1: String(most.glowicaStrona1 || ''),
      glowicaStrona2: String(most.glowicaStrona2 || ''),
      dataZlecenia: String(most.dataZlecenia || ''),
      dataPlDostawyPyskowice: String(most.dataPlDostawyPyskowice || ''),
      mostSNPyskowicach: Boolean(most.mostSNPyskowicach),
    },
    H: {
      typRozdzielnicy: String(nn.typRozdzielnicy || nn.typ || ''),
      iloscPol: nn.iloscPol ?? nn.liczbaPol ?? '',
      nrNN: String(nn.nrNN || ''),
      kategoria: String(nn.kategoria || ''),
      dostawca: String(nn.dostawca || ''),
      wyposazenieDodatkowe: String(nn.wyposazenieDodatkowe || nn.wyposazenie || ''),
      cpzSzkKpl: String(nn.cpzSzkKpl || ''),
      dataGotowosciFakt: String(nn.dataGotowosciFakt || ''),
      dataPlDostawyPyskowice: String(nn.dataPlDostawyPyskowice || ''),
      nnWPyskowicach: Boolean(nn.nnWPyskowicach),
    },
    I: {
      tablicaKategoria: String(tab.kategoria || ''),
      tablicaWPyskowicach: Boolean(tab.wPyskowicach),
      rpwKategoria: String(rpw.kategoria || ''),
      rpwWPyskowicach: Boolean(rpw.wPyskowicach),
      wskaznikiTyp: String(wsk.typ || ''),
      wskaznikiIlosc: wsk.ilosc ?? '',
      wskaznikiWPyskowicach: Boolean(wsk.wPyskowicach),
    },
    J: {
      typ: String(tel.typ || ''),
      typSterownika: String(tel.typSterownika || ''),
      wyposazenie: String(tel.wyposazenie || ''),
      zakres: String(tel.zakres || ''),
      informacjeTechniczne: String(tel.informacjeTechniczne || ''),
      dokumentacjaWyslanaDoUzgodnienia: Boolean(tel.dokumentacjaWyslanaDoUzgodnienia),
      sensoryNapieciowe: String(tel.sensoryNapieciowe || ''),
      szafkaWPyskowicach: Boolean(tel.szafkaWPyskowicach),
      akumulatorWPyskowicach: Boolean(tel.akumulatorWPyskowicach),
      masztAntenaWPyskowicach: Boolean(tel.masztAntenaWPyskowicach),
      sensoryNapiecioweWPyskowicach: Boolean(tel.sensoryNapiecioweWPyskowicach),
    },
    K: {
      trafoProducent: String(tr.producent || ''),
      trafoTyp: String(tr.typ || ''),
      trafoMocKVA: tr.mocKVA ?? '',
      trafoNumerSeryjny: String(tr.numerSeryjny || ''),
      trafoDataDostawyPlan: String(tr.dataDostawyPlan || ''),
      trafoDataPlDostawyPyskowice: String(tr.dataPlDostawyPyskowice || ''),
      trafoWPyskowicach: Boolean(tr.wPyskowicach),
      tpwVa: tpw.va ?? '',
      tpwNumerSeryjny: String(tpw.numerSeryjny || ''),
      tpwWPyskowicach: Boolean(tpw.wPyskowicach),
    },
    L: {
      rysDataWyslania: String(rys.dataWyslania || ''),
      rysDataAkceptacji: String(rys.dataAkceptacji || ''),
      rysInformacjeOZmianach: String(rys.informacjeOZmianach || ''),
      powStatusDokumentacji: String(pow.statusDokumentacji || ''),
      powDataZakonczenia: String(pow.dataZakonczenia || ''),
      powDataWysylkiDTR: String(pow.dataWysylkiDTR || ''),
      powDataPrzekazaniaDokumentacji: String(pow.dataPrzekazaniaDokumentacji || ''),
    },
    M: {
      zapDataZapytania: String(zap.dataZapytania || ''),
      zapZakresUslugi: String(zap.zakresUslugi || ''),
      zapInformacjeOWycenie: String(zap.informacjeOWycenie || ''),
      zamDataZamowienia: String(zam.dataZamowienia || ''),
      zamZakresUslugi: String(zam.zakresUslugi || ''),
      zamUzgodnionyTermin: String(zam.uzgodnionyTermin || ''),
      zamInformacjeDotyczaceWykonania: String(zam.informacjeDotyczaceWykonania || ''),
      montazZakres: String(mon.zakresMontazu || ''),
      montazDataZlecenia: String(mon.dataZlecenia || ''),
    },
    N: {
      dataTransportu: String(wyj.dataTransportu || wyjItem?.plannedDate || order.departureDate || ''),
      przewoznik: String(wyj.przewoznik || ''),
      adresDostawy: String(wyj.adresDostawy || ''),
      kontaktNaBudowie: String(wyj.kontaktNaBudowie || ''),
      kilometry: wyj.kilometry ?? '',
      cenaTransportu: wyj.cenaTransportu ?? '',
      numerFaktury: String(wyj.numerFaktury || ''),
      dodatkoweOpis: String(dod.opis || ''),
      dodatkoweSpecyfikacja: String(dod.specyfikacja || ''),
    },
  };
}

export function applySectionsANToStation(
  station: OrderStationRecord,
  sectionsAN: StationSectionsAN,
): OrderStationRecord {
  const now = new Date().toISOString();
  const patchItem = (item: OrderItemRecord, patch: Record<string, any>, extraPlanned?: string): OrderItemRecord => ({
    ...item,
    ...(extraPlanned !== undefined ? { plannedDate: extraPlanned } : {}),
    details: normalizeItemDetails(item.type, { ...(item.details || {}), ...patch }),
    updatedAt: now,
  });

  const nextItems = (station.items || []).map((item) => {
    const t = normalizeItemType(item.type);
    switch (t) {
      case 'OBUDOWA':
        return patchItem(item, {
          typObudowy: sectionsAN.B.typObudowy,
          rozmiar: sectionsAN.B.rozmiar,
          szerokosc: sectionsAN.B.szerokosc,
          glebokosc: sectionsAN.B.glebokosc,
          wysokosc: sectionsAN.B.wysokosc,
          dataZlecenia: sectionsAN.B.dataZlecenia,
          dataGotowosci: sectionsAN.B.dataGotowosci,
          przepustyNN: sectionsAN.B.przepustyNN,
          przepustySN: sectionsAN.B.przepustySN,
          pokrywyNN: sectionsAN.B.pokrywyNN,
          pokrywyNNSaWPyskowicach: sectionsAN.B.pokrywyNNSaWPyskowicach,
          pokrywySN: sectionsAN.B.pokrywySN,
          pokrywySNSaWPyskowicach: sectionsAN.B.pokrywySNSaWPyskowicach,
          wkladkiSN: sectionsAN.B.wkladkiSN,
          wkladkiSNSaWPyskowicach: sectionsAN.B.wkladkiSNSaWPyskowicach,
        });
      case 'DRZWI':
        return patchItem(item, {
          ilosc: sectionsAN.C.ilosc,
          typ: sectionsAN.C.typ,
          lokalizacja: sectionsAN.C.lokalizacja,
          dodatkoweWyposazenie: sectionsAN.C.dodatkoweWyposazenie,
          numerDokumentu: sectionsAN.C.numerDokumentu,
        });
      case 'KOLORY':
        return patchItem(item, {
          kolorObudowy: sectionsAN.D.kolorObudowy,
          kolorDrzwi: sectionsAN.D.kolorDrzwi,
          koloryDodatkowe: sectionsAN.D.koloryDodatkowe,
          numeryRal: sectionsAN.D.numeryRal,
        });
      case 'OPISY':
        return patchItem(item, {
          wymaganeOpisy: sectionsAN.E.wymaganeOpisy,
          sposobWykonania: sectionsAN.E.sposobWykonania,
        });
      case 'ROZDZIELNICA_SN':
        return patchItem(item, {
          producent: sectionsAN.F.producent,
          model: sectionsAN.F.model,
          typRozdzielnicy: sectionsAN.F.model,
          liczbaPol: sectionsAN.F.liczbaPol,
          iloscPol: sectionsAN.F.liczbaPol,
          konfiguracjaPol: sectionsAN.F.konfiguracjaPol,
          numerSeryjny: sectionsAN.F.numerSeryjny,
          parametryTechniczne: sectionsAN.F.parametryTechniczne,
          wkladki: sectionsAN.F.wkladki,
          kombajnInne: sectionsAN.F.kombajnInne,
          dataDostawyPlan: sectionsAN.F.dataDostawyPlan,
          dataDostawyFakt: sectionsAN.F.dataDostawyFakt,
          dataPlDostawyPyskowice: sectionsAN.F.dataPlDostawyPyskowice,
          snWPyskowicach: sectionsAN.F.snWPyskowicach,
        });
      case 'MOST':
        return patchItem(item, {
          rodzajKabla: sectionsAN.G.rodzajKabla,
          typPrzekroj: sectionsAN.G.typPrzekroj,
          dlugosc: sectionsAN.G.dlugosc,
          glowicaStrona1: sectionsAN.G.glowicaStrona1,
          glowicaStrona2: sectionsAN.G.glowicaStrona2,
          dataZlecenia: sectionsAN.G.dataZlecenia,
          dataPlDostawyPyskowice: sectionsAN.G.dataPlDostawyPyskowice,
          mostSNPyskowicach: sectionsAN.G.mostSNPyskowicach,
        });
      case 'ROZDZIELNICA_NN':
        return patchItem(item, {
          typRozdzielnicy: sectionsAN.H.typRozdzielnicy,
          iloscPol: sectionsAN.H.iloscPol,
          liczbaPol: sectionsAN.H.iloscPol,
          nrNN: sectionsAN.H.nrNN,
          kategoria: sectionsAN.H.kategoria,
          dostawca: sectionsAN.H.dostawca,
          wyposazenieDodatkowe: sectionsAN.H.wyposazenieDodatkowe,
          cpzSzkKpl: sectionsAN.H.cpzSzkKpl,
          dataGotowosciFakt: sectionsAN.H.dataGotowosciFakt,
          dataPlDostawyPyskowice: sectionsAN.H.dataPlDostawyPyskowice,
          nnWPyskowicach: sectionsAN.H.nnWPyskowicach,
        });
      case 'TABLICA_POMIAROWA':
        return patchItem(item, {
          kategoria: sectionsAN.I.tablicaKategoria,
          wPyskowicach: sectionsAN.I.tablicaWPyskowicach,
        });
      case 'RPW':
        return patchItem(item, {
          kategoria: sectionsAN.I.rpwKategoria,
          wPyskowicach: sectionsAN.I.rpwWPyskowicach,
        });
      case 'WSKAZNIKI_ZWARC':
        return patchItem(item, {
          typ: sectionsAN.I.wskaznikiTyp,
          ilosc: sectionsAN.I.wskaznikiIlosc,
          wPyskowicach: sectionsAN.I.wskaznikiWPyskowicach,
        });
      case 'SZAFKA_TELEMECHANIKI':
        return patchItem(item, {
          typ: sectionsAN.J.typ,
          typSterownika: sectionsAN.J.typSterownika,
          wyposazenie: sectionsAN.J.wyposazenie,
          zakres: sectionsAN.J.zakres,
          informacjeTechniczne: sectionsAN.J.informacjeTechniczne,
          dokumentacjaWyslanaDoUzgodnienia: sectionsAN.J.dokumentacjaWyslanaDoUzgodnienia,
          sensoryNapieciowe: sectionsAN.J.sensoryNapieciowe,
          szafkaWPyskowicach: sectionsAN.J.szafkaWPyskowicach,
          akumulatorWPyskowicach: sectionsAN.J.akumulatorWPyskowicach,
          masztAntenaWPyskowicach: sectionsAN.J.masztAntenaWPyskowicach,
          sensoryNapiecioweWPyskowicach: sectionsAN.J.sensoryNapiecioweWPyskowicach,
        });
      case 'TRANSFORMATOR':
        return patchItem(item, {
          producent: sectionsAN.K.trafoProducent,
          typ: sectionsAN.K.trafoTyp,
          mocKVA: sectionsAN.K.trafoMocKVA,
          numerSeryjny: sectionsAN.K.trafoNumerSeryjny,
          dataDostawyPlan: sectionsAN.K.trafoDataDostawyPlan,
          dataPlDostawyPyskowice: sectionsAN.K.trafoDataPlDostawyPyskowice,
          wPyskowicach: sectionsAN.K.trafoWPyskowicach,
        });
      case 'TRANSFORMATOR_POTRZEB_WLASNYCH':
        return patchItem(item, {
          va: sectionsAN.K.tpwVa,
          numerSeryjny: sectionsAN.K.tpwNumerSeryjny,
          wPyskowicach: sectionsAN.K.tpwWPyskowicach,
        });
      case 'RYS_AKCEPTACJA':
        return patchItem(item, {
          dataWyslania: sectionsAN.L.rysDataWyslania,
          dataAkceptacji: sectionsAN.L.rysDataAkceptacji,
          informacjeOZmianach: sectionsAN.L.rysInformacjeOZmianach,
        });
      case 'POWYKONAWCZA':
        return patchItem(item, {
          statusDokumentacji: sectionsAN.L.powStatusDokumentacji,
          dataZakonczenia: sectionsAN.L.powDataZakonczenia,
          dataWysylkiDTR: sectionsAN.L.powDataWysylkiDTR,
          dataPrzekazaniaDokumentacji: sectionsAN.L.powDataPrzekazaniaDokumentacji,
        });
      case 'ZAP_SERWISPOL':
        return patchItem(item, {
          dataZapytania: sectionsAN.M.zapDataZapytania,
          zakresUslugi: sectionsAN.M.zapZakresUslugi,
          informacjeOWycenie: sectionsAN.M.zapInformacjeOWycenie,
        });
      case 'ZAM_SERWISPOL':
        return patchItem(item, {
          dataZamowienia: sectionsAN.M.zamDataZamowienia,
          zakresUslugi: sectionsAN.M.zamZakresUslugi,
          uzgodnionyTermin: sectionsAN.M.zamUzgodnionyTermin,
          informacjeDotyczaceWykonania: sectionsAN.M.zamInformacjeDotyczaceWykonania,
        });
      case 'ZLECENIE_MONTAZU':
        return patchItem(item, {
          zakresMontazu: sectionsAN.M.montazZakres,
          dataZlecenia: sectionsAN.M.montazDataZlecenia,
        });
      case 'DATA_WYJAZDU':
        return patchItem(
          item,
          {
            dataTransportu: sectionsAN.N.dataTransportu,
            przewoznik: sectionsAN.N.przewoznik,
            adresDostawy: sectionsAN.N.adresDostawy,
            kontaktNaBudowie: sectionsAN.N.kontaktNaBudowie,
            kilometry: sectionsAN.N.kilometry,
            cenaTransportu: sectionsAN.N.cenaTransportu,
            numerFaktury: sectionsAN.N.numerFaktury,
          },
          sectionsAN.N.dataTransportu,
        );
      case 'DODATKOWE':
        return patchItem(item, {
          opis: sectionsAN.N.dodatkoweOpis,
          specyfikacja: sectionsAN.N.dodatkoweSpecyfikacja,
        });
      default:
        return item;
    }
  });

  const nextStationType =
    sectionsAN.A.stationType ||
    (sectionsAN.B.typObudowy === 'BEK' || sectionsAN.B.typObudowy === 'NZ'
      ? (sectionsAN.B.typObudowy as 'BEK' | 'NZ')
      : station.stationType);
  const nextStationSize = sectionsAN.B.rozmiar || sectionsAN.A.stationSize || station.stationSize;

  return {
    ...station,
    stationCode: sectionsAN.A.stationCode || station.stationCode,
    stationName: sectionsAN.A.stationName || station.stationName,
    stationType: nextStationType,
    stationSize: nextStationSize,
    sectionsAN,
    items: nextItems,
    updatedAt: now,
  };
}

export function normalizeItemsList(
  rawItems: any[],
  orderId: string,
  stationId: string,
  stationSize: string,
): OrderItemRecord[] {
  const safeItems = Array.isArray(rawItems) ? rawItems : [];
  const validStatuses = new Set<string>([
    'NOT_ORDERED',
    'ORDERED',
    'IN_PROGRESS',
    'READY',
    'PROBLEM',
    'NOT_APPLICABLE',
  ]);

  const normalized = safeItems.map((it: any, index: number): OrderItemRecord => {
    const normType = normalizeItemType(String(it?.type || 'DODATKOWE'));
    const safeStatus: ItemStatus = validStatuses.has(String(it?.status))
      ? (it.status as ItemStatus)
      : 'NOT_ORDERED';
    const details = normalizeItemDetails(normType, it?.details);
    let safeOrderDate = String(it?.orderDate || '');
    if (!safeOrderDate) {
      safeOrderDate = String(
        details.dataWystawieniaZlecenia ||
          details.dataZlecenia ||
          details.dataZamowienia ||
          details.dataZapytania ||
          '',
      );
    }

    const displayName =
      normType === 'ZAP_SERWISPOL'
        ? 'ZAP SERWISPOL'
        : normType === 'ZAM_SERWISPOL'
        ? 'ZAM SERWISPOL'
        : normType === 'ZLECENIE_MONTAZU'
        ? 'ZLECENIE MONTAŻU'
        : String(it?.name || it?.shortName || normType);
    const shortName =
      normType === 'ZAP_SERWISPOL'
        ? 'ZAP SERWISPOL'
        : normType === 'ZAM_SERWISPOL'
        ? 'ZAM SERWISPOL'
        : normType === 'ZLECENIE_MONTAZU'
        ? 'MONTAŻ'
        : String(it?.shortName || it?.name || normType);

    return {
      id: String(it?.id || `${stationId}_${normType.toLowerCase()}_${index}`),
      orderId,
      stationId,
      type: normType,
      name: displayName,
      shortName,
      status: safeStatus,
      orderDate: safeOrderDate,
      plannedDate: String(it?.plannedDate || ''),
      completedDate: String(it?.completedDate || ''),
      notes: String(it?.notes || ''),
      details,
      attachments: Array.isArray(it?.attachments) ? it.attachments : [],
      positionIndex: typeof it?.positionIndex === 'number' ? it.positionIndex : index,
      createdAt: String(it?.createdAt || new Date().toISOString()),
      updatedAt: String(it?.updatedAt || new Date().toISOString()),
    };
  });

  const defaults = createDefaultItemsForScope(stationId === `${orderId}_st_1` ? orderId : stationId, orderId, stationId, stationSize);
  const missing = defaults.filter(
    (defItem) => !normalized.some((existing) => normalizeItemType(existing.type) === normalizeItemType(defItem.type)),
  );

  return [...normalized, ...missing].sort((a, b) => {
    const orderA = ITEM_DEFINITION_ORDER.get(normalizeItemType(a.type)) ?? Number.MAX_SAFE_INTEGER;
    const orderB = ITEM_DEFINITION_ORDER.get(normalizeItemType(b.type)) ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return (a.positionIndex ?? 0) - (b.positionIndex ?? 0);
  });
}

export function createNewStationForOrder(
  order: Pick<OrderRecord, 'id' | 'projectName' | 'client' | 'stationSize' | 'generalNotes' | 'departureDate'>,
  params: {
    stationId?: string;
    positionIndex: number;
    stationCode?: string;
    stationName?: string;
    stationType?: 'BEK' | 'NZ' | '';
    stationSize?: string;
  },
): OrderStationRecord {
  const now = new Date().toISOString();
  const stationId = params.stationId || `${order.id}_st_${params.positionIndex + 1}_${Date.now().toString(36)}`;
  const stationSize = params.stationSize ?? order.stationSize ?? '';
  const stationType = params.stationType ?? inferStationTypeFromSize(stationSize);
  const stationCode = params.stationCode || `ST-${params.positionIndex + 1}`;
  const stationName = params.stationName || `${order.projectName || 'Stacja'} (${stationCode})`;
  const scopeId = params.positionIndex === 0 ? order.id : stationId;
  const items = createDefaultItemsForScope(scopeId, order.id, stationId, stationSize).map((it) =>
    it.type === 'DATA_WYJAZDU' ? { ...it, plannedDate: order.departureDate || '' } : it,
  );
  const draft: OrderStationRecord = {
    id: stationId,
    orderId: order.id,
    positionIndex: params.positionIndex,
    stationCode,
    stationName,
    stationType,
    stationSize,
    sectionsAN: {} as StationSectionsAN,
    items,
    createdAt: now,
    updatedAt: now,
  };
  draft.sectionsAN = buildSectionsANFromStation(order, draft);
  return draft;
}

export function synchronizeOrderStationsAndItems<T extends OrderRecord>(order: T): T {
  const now = new Date().toISOString();
  const rawStations = Array.isArray(order.stations) && order.stations.length > 0 ? order.stations : null;

  let stations: OrderStationRecord[];
  if (!rawStations) {
    const primaryStationId = `${order.id}_st_1`;
    const items = normalizeItemsList(order.items || [], order.id, primaryStationId, order.stationSize || '');
    const st: OrderStationRecord = {
      id: primaryStationId,
      orderId: order.id,
      positionIndex: 0,
      stationCode: 'ST-1',
      stationName: order.projectName || 'Stacja główna',
      stationType: inferStationTypeFromSize(order.stationSize || ''),
      stationSize: order.stationSize || '',
      sectionsAN: {} as StationSectionsAN,
      items,
      createdAt: order.createdAt || now,
      updatedAt: order.updatedAt || now,
    };
    st.sectionsAN = buildSectionsANFromStation(order, st);
    stations = [st];
  } else {
    stations = rawStations.map((rawSt, idx) => {
      const stationId = String(rawSt.id || `${order.id}_st_${idx + 1}`);
      const stationSize = String(rawSt.stationSize || order.stationSize || '');
      const baseItems = idx === 0 && Array.isArray(order.items) && order.items.length > 0 && (!rawSt.items || rawSt.items.length === 0)
        ? order.items
        : rawSt.items || [];
      const items = normalizeItemsList(baseItems, order.id, stationId, stationSize);
      const stationType =
        rawSt.stationType === 'BEK' || rawSt.stationType === 'NZ'
          ? rawSt.stationType
          : inferStationTypeFromSize(stationSize);
      const st: OrderStationRecord = {
        id: stationId,
        orderId: order.id,
        positionIndex: typeof rawSt.positionIndex === 'number' ? rawSt.positionIndex : idx,
        stationCode: String(rawSt.stationCode || `ST-${idx + 1}`),
        stationName: String(rawSt.stationName || order.projectName || `Stacja ${idx + 1}`),
        stationType,
        stationSize,
        sectionsAN: (rawSt.sectionsAN || {}) as StationSectionsAN,
        items,
        createdAt: String(rawSt.createdAt || order.createdAt || now),
        updatedAt: String(rawSt.updatedAt || order.updatedAt || now),
      };
      st.sectionsAN = buildSectionsANFromStation(order, st);
      return st;
    });
  }

  // Sync planned departure date with primary station's DATA_WYJAZDU item
  const primaryStation = stations[0];
  const primaryDepartureItem = primaryStation.items.find((it) => normalizeItemType(it.type) === 'DATA_WYJAZDU');
  const plannedDepartureDate = String(order.departureDate || primaryDepartureItem?.plannedDate || '');
  stations = stations.map((st, idx) => {
    const updatedItems = st.items.map((it) =>
      normalizeItemType(it.type) === 'DATA_WYJAZDU' && idx === 0
        ? { ...it, plannedDate: plannedDepartureDate }
        : it,
    );
    const updatedStation: OrderStationRecord = { ...st, items: updatedItems };
    updatedStation.sectionsAN = buildSectionsANFromStation(
      { ...order, departureDate: plannedDepartureDate },
      updatedStation,
    );
    return updatedStation;
  });

  const allItems = stations.flatMap((st) => st.items);
  return {
    ...order,
    departureDate: plannedDepartureDate,
    originalDepartureDate: order.originalDepartureDate || plannedDepartureDate || '',
    stations,
    items: stations[0].items,
    status: calculateOrderStatus(allItems),
    attachments: Array.isArray(order.attachments) ? order.attachments : [],
  };
}
