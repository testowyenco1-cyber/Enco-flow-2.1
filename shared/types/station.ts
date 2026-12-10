export type ItemStatus =
  | 'NOT_ORDERED'
  | 'ORDERED'
  | 'IN_PROGRESS'
  | 'READY'
  | 'PROBLEM'
  | 'NOT_APPLICABLE';

export type OrderStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'READY' | 'PROBLEM';

export interface AttachmentRecord {
  id: string;
  orderId?: string;
  stationId?: string | null;
  itemId?: string | null;
  name: string;
  size?: string;
  sizeBytes?: number;
  uploadedAt: string;
  fileType?: string;
  url?: string;
  dataUrl?: string;
  folderCategory?: string;
  folderPath?: string;
  diskPath?: string;
  sha256?: string;
  uploadedBy?: string;
}

export interface OrderItemRecord {
  id: string;
  orderId: string;
  stationId?: string;
  type: string;
  name: string;
  shortName: string;
  status: ItemStatus;
  orderDate?: string;
  plannedDate?: string;
  completedDate?: string;
  notes?: string;
  details: Record<string, any>;
  attachments: AttachmentRecord[];
  positionIndex?: number;
  createdAt: string;
  updatedAt: string;
}

export interface StationSectionsAN {
  A: {
    stationCode: string;
    stationName: string;
    stationType: 'BEK' | 'NZ' | '';
    stationSize: string;
    projectName: string;
    client: string;
    uwagiHandlowe: string;
  };
  B: {
    typObudowy: string;
    rozmiar: string;
    szerokosc: string | number;
    glebokosc: string | number;
    wysokosc: string | number;
    dataZlecenia: string;
    dataGotowosci: string;
    przepustyNN: string;
    przepustySN: string;
    pokrywyNN: string;
    pokrywyNNSaWPyskowicach: boolean;
    pokrywySN: string;
    pokrywySNSaWPyskowicach: boolean;
    wkladkiSN: string;
    wkladkiSNSaWPyskowicach: boolean;
  };
  C: {
    ilosc: string;
    typ: string;
    lokalizacja: string;
    dodatkoweWyposazenie: string;
    numerDokumentu: string;
  };
  D: {
    kolorObudowy: string;
    kolorDrzwi: string;
    koloryDodatkowe: string;
    numeryRal: string;
  };
  E: {
    wymaganeOpisy: string;
    sposobWykonania: string;
  };
  F: {
    producent: string;
    model: string;
    liczbaPol: string | number;
    konfiguracjaPol: string;
    numerSeryjny: string;
    parametryTechniczne: string;
    wkladki: string;
    kombajnInne: string;
    dataDostawyPlan: string;
    dataDostawyFakt: string;
    dataPlDostawyPyskowice: string;
    snWPyskowicach: boolean;
  };
  G: {
    rodzajKabla: string;
    typPrzekroj: string;
    dlugosc: string;
    glowicaStrona1: string;
    glowicaStrona2: string;
    dataZlecenia: string;
    dataPlDostawyPyskowice: string;
    mostSNPyskowicach: boolean;
  };
  H: {
    typRozdzielnicy: string;
    iloscPol: string | number;
    nrNN: string;
    kategoria: string;
    dostawca: string;
    wyposazenieDodatkowe: string;
    cpzSzkKpl: string;
    dataGotowosciFakt: string;
    dataPlDostawyPyskowice: string;
    nnWPyskowicach: boolean;
  };
  I: {
    tablicaKategoria: string;
    tablicaWPyskowicach: boolean;
    rpwKategoria: string;
    rpwWPyskowicach: boolean;
    wskaznikiTyp: string;
    wskaznikiIlosc: string | number;
    wskaznikiWPyskowicach: boolean;
  };
  J: {
    typ: string;
    typSterownika: string;
    wyposazenie: string;
    zakres: string;
    informacjeTechniczne: string;
    dokumentacjaWyslanaDoUzgodnienia: boolean;
    sensoryNapieciowe: string;
    szafkaWPyskowicach: boolean;
    akumulatorWPyskowicach: boolean;
    masztAntenaWPyskowicach: boolean;
    sensoryNapiecioweWPyskowicach: boolean;
  };
  K: {
    trafoProducent: string;
    trafoTyp: string;
    trafoMocKVA: string | number;
    trafoNumerSeryjny: string;
    trafoDataDostawyPlan: string;
    trafoDataPlDostawyPyskowice: string;
    trafoWPyskowicach: boolean;
    tpwVa: string | number;
    tpwNumerSeryjny: string;
    tpwWPyskowicach: boolean;
  };
  L: {
    rysDataWyslania: string;
    rysDataAkceptacji: string;
    rysInformacjeOZmianach: string;
    powStatusDokumentacji: string;
    powDataZakonczenia: string;
    powDataWysylkiDTR: string;
    powDataPrzekazaniaDokumentacji: string;
  };
  M: {
    zapDataZapytania: string;
    zapZakresUslugi: string;
    zapInformacjeOWycenie: string;
    zamDataZamowienia: string;
    zamZakresUslugi: string;
    zamUzgodnionyTermin: string;
    zamInformacjeDotyczaceWykonania: string;
    montazZakres: string;
    montazDataZlecenia: string;
  };
  N: {
    dataTransportu: string;
    przewoznik: string;
    adresDostawy: string;
    kontaktNaBudowie: string;
    kilometry: string | number;
    cenaTransportu: string | number;
    numerFaktury: string;
    dodatkoweOpis: string;
    dodatkoweSpecyfikacja: string;
  };
}

export const SECTION_AN_LABELS: Record<keyof StationSectionsAN, { code: keyof StationSectionsAN; title: string; subtitle: string; relatedItemTypes: string[] }> = {
  A: { code: 'A', title: 'Identyfikacja stacji i tematu', subtitle: 'Numer stacji, nazwa, typ obudowy i uwagi handlowe', relatedItemTypes: [] },
  B: { code: 'B', title: 'Obudowa betonowa', subtitle: 'Typ BEK/NZ, wymiary, przepusty, pokrywy i wkładki SN', relatedItemTypes: ['OBUDOWA'] },
  C: { code: 'C', title: 'Drzwi i ślusarka', subtitle: 'Liczba, typ, lokalizacja drzwi i powiązanie PZD', relatedItemTypes: ['DRZWI'] },
  D: { code: 'D', title: 'Kolory i elewacja', subtitle: 'Kolorystyka RAL obudowy i drzwi', relatedItemTypes: ['KOLORY'] },
  E: { code: 'E', title: 'Opisy i oznakowanie', subtitle: 'Tabliczki znamionowe, BHP i sposób wykonania', relatedItemTypes: ['OPISY'] },
  F: { code: 'F', title: 'Rozdzielnica SN', subtitle: 'Producent, model, pola L/T, wkładki bezpiecznikowe i Pyskowice', relatedItemTypes: ['ROZDZIELNICA_SN'] },
  G: { code: 'G', title: 'Most kablowy SN i głowice', subtitle: 'Kabel, głowice strony 1/2 i odbiór w Pyskowicach', relatedItemTypes: ['MOST'] },
  H: { code: 'H', title: 'Rozdzielnica nN i CPZ/SZK', subtitle: 'Typ RTS, pola, Nr NN, CPZ/SZK i Pyskowice', relatedItemTypes: ['ROZDZIELNICA_NN'] },
  I: { code: 'I', title: 'Pomiary, RPW i wskaźniki zwarć', subtitle: 'Tablica pomiarowa, RPW oraz wskaźniki zwarć', relatedItemTypes: ['TABLICA_POMIAROWA', 'RPW', 'WSKAZNIKI_ZWARC'] },
  J: { code: 'J', title: 'Telemechanika i sensory', subtitle: 'Szafka RTU, sterownik, sensory napięciowe i odbiory', relatedItemTypes: ['SZAFKA_TELEMECHANIKI'] },
  K: { code: 'K', title: 'Transformatory (główny i TPW)', subtitle: 'Moc kVA/VA, numery seryjne, dostawa do Pyskowic', relatedItemTypes: ['TRANSFORMATOR', 'TRANSFORMATOR_POTRZEB_WLASNYCH'] },
  L: { code: 'L', title: 'Dokumentacja i akceptacje', subtitle: 'Rysunki do akceptacji, DTR i powykonawcza', relatedItemTypes: ['RYS_AKCEPTACJA', 'POWYKONAWCZA'] },
  M: { code: 'M', title: 'Montaż i podwykonawcy', subtitle: 'SERWISPOL (zapytanie/zamówienie) i zlecenie montażu', relatedItemTypes: ['ZAP_SERWISPOL', 'ZAM_SERWISPOL', 'ZLECENIE_MONTAZU'] },
  N: { code: 'N', title: 'Wyjazd, transport i dodatkowe', subtitle: 'Przewoźnik, adres dostawy i wyposażenie specjalne', relatedItemTypes: ['DATA_WYJAZDU', 'DODATKOWE'] },
};

export interface OrderStationRecord {
  id: string;
  orderId: string;
  positionIndex: number;
  stationCode: string;
  stationName: string;
  stationType: 'BEK' | 'NZ' | '';
  stationSize: string;
  sectionsAN: StationSectionsAN;
  items: OrderItemRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  customerId?: string;
  contactId?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  client: string;
  projectName: string;
  stationSize: string;
  departureDate: string;
  originalDepartureDate?: string;
  generalNotes: string;
  additionalInfo?: string;
  status: OrderStatus;
  version?: number;
  archivedAt?: string | null;
  items: OrderItemRecord[];
  stations?: OrderStationRecord[];
  attachments: AttachmentRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface CustomerContactRecord {
  id: string;
  name: string;
  position?: string;
  email?: string;
  phone?: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  nip?: string;
  address?: string;
  contacts: CustomerContactRecord[];
}
