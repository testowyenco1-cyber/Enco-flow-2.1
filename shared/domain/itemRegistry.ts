import type { ItemStatus, OrderItemRecord } from '../types/station.ts';

export type StandardItemType =
  | 'OBUDOWA'
  | 'ROZDZIELNICA_SN'
  | 'ROZDZIELNICA_NN'
  | 'MOST'
  | 'RYS_AKCEPTACJA'
  | 'KOLORY'
  | 'OPISY'
  | 'DRZWI'
  | 'ZAP_SERWISPOL'
  | 'ZAM_SERWISPOL'
  | 'ZAP_JK'
  | 'ZAM_JK'
  | 'ZLECENIE_MONTAZU'
  | 'SZAFKA_TELEMECHANIKI'
  | 'TABLICA_POMIAROWA'
  | 'RPW'
  | 'TRANSFORMATOR'
  | 'TRANSFORMATOR_POTRZEB_WLASNYCH'
  | 'WSKAZNIKI_ZWARC'
  | 'POWYKONAWCZA'
  | 'DATA_WYJAZDU'
  | 'DODATKOWE';

export interface ItemTypeDefinition {
  type: StandardItemType | string;
  name: string;
  shortName: string;
  category: 'element' | 'dokumentacja' | 'logistyka' | 'podwykonawca';
  description: string;
}

export const SN_PRODUCERS = ['Schneider Electric', 'EATON', 'Siemens'] as const;
export type SNProducer = (typeof SN_PRODUCERS)[number];

export const SN_MODELS_BY_PRODUCER: Record<SNProducer, string[]> = {
  'Schneider Electric': ['AirSeT'],
  EATON: ['Xiria'],
  Siemens: ['8DJH 24 Blue GIS'],
};

export const DEFAULT_SN_CONFIG = 'L-L-L-T';

export const OPTIONAL_NA_BY_DEFAULT_TYPES = new Set([
  'TABLICA_POMIAROWA',
  'RPW',
  'TRANSFORMATOR_POTRZEB_WLASNYCH',
  'WSKAZNIKI_ZWARC',
]);

export const ITEM_DEFINITIONS: ItemTypeDefinition[] = [
  {
    type: 'OBUDOWA',
    name: 'OBUDOWA',
    shortName: 'OBUDOWA',
    category: 'element',
    description: 'Korpus betonowy / prefabrykowany stacji transformatorowej, fundament i dach',
  },
  {
    type: 'ROZDZIELNICA_SN',
    name: 'ROZDZIELNICA SN',
    shortName: 'SN',
    category: 'element',
    description: 'Rozdzielnica średniego napięcia (np. 15kV / 24kV), pola liniowe i transformatorowe',
  },
  {
    type: 'ROZDZIELNICA_NN',
    name: 'ROZDZIELNICA NN',
    shortName: 'NN',
    category: 'element',
    description: 'Rozdzielnica niskiego napięcia (np. 0.4kV), listwy bezpiecznikowe, odpływy',
  },
  {
    type: 'TABLICA_POMIAROWA',
    name: 'TABLICA POMIAROWA',
    shortName: 'TABLICA POM.',
    category: 'element',
    description: 'Kategoria, zamówienie, dostawa i potwierdzenie przyjęcia tablicy pomiarowej w Pyskowicach',
  },
  {
    type: 'RPW',
    name: 'RPW',
    shortName: 'RPW',
    category: 'element',
    description: 'Śledzenie zamówienia, gotowości, dostawy i przyjęcia RPW w Pyskowicach',
  },
  {
    type: 'MOST',
    name: 'MOST',
    shortName: 'MOST',
    category: 'element',
    description: 'Most kablowy SN/nN — głowice po obu stronach oraz data zlecenia i dostawy',
  },
  {
    type: 'SZAFKA_TELEMECHANIKI',
    name: 'SZAFKA TELEMECHANIKI',
    shortName: 'TELEMECH.',
    category: 'element',
    description: 'Szafka telemechaniki, sterownik RTU, modem GSM/światłowód, zasilacz buforowy',
  },
  {
    type: 'TRANSFORMATOR',
    name: 'TRANSFORMATOR',
    shortName: 'TRAFO',
    category: 'element',
    description: 'Transformator stacyjny — producent, typ/model, moc znamionowa w kVA, numer seryjny i dostawa',
  },
  {
    type: 'TRANSFORMATOR_POTRZEB_WLASNYCH',
    name: 'TRANSFORMATOR POTRZEB WŁASNYCH',
    shortName: 'TRAFO POTRZ. WŁ.',
    category: 'element',
    description: 'Transformator potrzeb własnych — moc w VA, numer seryjny, termin dostawy i przyjęcie w Pyskowicach',
  },
  {
    type: 'WSKAZNIKI_ZWARC',
    name: 'WSKAŹNIKI ZWARCIA',
    shortName: 'WSKAŹNIKI',
    category: 'element',
    description: 'Typ, ilość, zamówienie, dostawa i potwierdzenie przyjęcia wskaźników zwarć',
  },
  {
    type: 'RYS_AKCEPTACJA',
    name: 'RYS. AKCEPTACJA',
    shortName: 'AKCEPT.',
    category: 'dokumentacja',
    description: 'Rysunki wykonawcze / zatwierdzenie dokumentacji technicznej przez klienta',
  },
  {
    type: 'KOLORY',
    name: 'KOLORY',
    shortName: 'KOLORY',
    category: 'element',
    description: 'Kolorystyka obudowy, drzwi, żaluzji i numery farb palety RAL',
  },
  {
    type: 'OPISY',
    name: 'OPISY',
    shortName: 'OPISY',
    category: 'element',
    description: 'Tabliczki znamionowe, ostrzegawcze, schematy ideowe i oznaczenia pól',
  },
  {
    type: 'DRZWI',
    name: 'DRZWI',
    shortName: 'DRZWI',
    category: 'element',
    description: 'Drzwi komory transformatora, rozdzielnic SN/nN, żaluzje i zamki',
  },
  {
    type: 'ZAP_SERWISPOL',
    name: 'ZAP SERWISPOL',
    shortName: 'ZAP SERWISPOL',
    category: 'podwykonawca',
    description: 'Zapytanie o wycenę usługi u zewnętrznego wykonawcy SERWISPOL',
  },
  {
    type: 'ZAM_SERWISPOL',
    name: 'ZAM SERWISPOL',
    shortName: 'ZAM SERWISPOL',
    category: 'podwykonawca',
    description: 'Zamówienie usługi u zewnętrznego wykonawcy SERWISPOL',
  },
  {
    type: 'ZLECENIE_MONTAZU',
    name: 'ZLECENIE MONTAŻU',
    shortName: 'MONTAŻ',
    category: 'element',
    description: 'Zlecenie prac montażowych i uzbrajania stacji na hali produkcyjnej',
  },
  {
    type: 'POWYKONAWCZA',
    name: 'POWYKONAWCZA',
    shortName: 'POWYKON.',
    category: 'dokumentacja',
    description: 'Kompletna dokumentacja powykonawcza, protokoły pomiarów i deklaracje zgodności',
  },
  {
    type: 'DATA_WYJAZDU',
    name: 'DATA WYJAZDU',
    shortName: 'WYJAZD',
    category: 'logistyka',
    description: 'Organizacja transportu HDS / niskopodwoziowego, termin wyjazdu stacji na budowę',
  },
  {
    type: 'DODATKOWE',
    name: 'DODATKOWE',
    shortName: 'DODATKOWE',
    category: 'element',
    description: 'Dodatkowe specyficzne wyposażenie (np. układ SZR, UPS, pomiar energii, kompensacja mocy)',
  },
];

export const ITEM_DEFINITION_ORDER = new Map<string, number>(
  ITEM_DEFINITIONS.map((def, idx) => [def.type, idx]),
);

export function normalizeItemType(rawType: string): string {
  const trimmed = String(rawType || '').trim();
  if (trimmed === 'ZLECENIE_MONTAŻU' || trimmed === 'ZLECENIE MONTAŻU') {
    return 'ZLECENIE_MONTAZU';
  }
  if (trimmed === 'ZAP_JK') return 'ZAP_SERWISPOL';
  if (trimmed === 'ZAM_JK') return 'ZAM_SERWISPOL';
  return trimmed;
}

export function getItemDefinition(rawType: string): ItemTypeDefinition | undefined {
  const normalized = normalizeItemType(rawType);
  return ITEM_DEFINITIONS.find((def) => def.type === normalized);
}

export function validateSNCombination(
  producer?: string,
  model?: string,
  modelsByProducer: Record<string, string[]> = SN_MODELS_BY_PRODUCER,
): { isValid: boolean; error?: string } {
  const prod = String(producer || '').trim();
  const mod = String(model || '').trim();
  if (!prod && !mod) {
    return { isValid: false, error: 'Wybierz producenta i model rozdzielnicy SN.' };
  }
  if (!prod) {
    return { isValid: false, error: 'Wybierz producenta rozdzielnicy SN.' };
  }
  if (!Object.prototype.hasOwnProperty.call(modelsByProducer, prod)) {
    return { isValid: false, error: `Nieznany producent: ${prod}. Wybierz producenta ze słownika SN.` };
  }
  if (!mod) {
    return { isValid: false, error: `Wybierz model rozdzielnicy dla producenta ${prod}.` };
  }
  const models = modelsByProducer[prod] || [];
  if (!models.includes(mod)) {
    return {
      isValid: false,
      error: `Nieprawidłowy model "${mod}" dla producenta ${prod}. Dostępne modele: ${models.join(', ') || 'brak'}.`,
    };
  }
  return { isValid: true };
}

export interface ReadyFieldRequirement {
  key: string;
  label: string;
}

export const READY_REQUIRED_FIELDS_BY_TYPE: Record<string, ReadyFieldRequirement[]> = {
  ROZDZIELNICA_SN: [
    { key: 'producent', label: 'Producent rozdzielnicy SN' },
    { key: 'model', label: 'Model rozdzielnicy SN' },
    { key: 'liczbaPol', label: 'Liczba pól rozdzielnicy SN' },
    { key: 'konfiguracjaPol', label: 'Konfiguracja pól SN' },
  ],
  ROZDZIELNICA_NN: [
    { key: 'typRozdzielnicy', label: 'Typ rozdzielnicy NN' },
    { key: 'iloscPol', label: 'Liczba pól rozdzielnicy NN' },
  ],
  MOST: [
    { key: 'glowicaStrona1', label: 'Głowica — strona 1' },
    { key: 'glowicaStrona2', label: 'Głowica — strona 2' },
  ],
  RYS_AKCEPTACJA: [
    { key: 'dataWyslania', label: 'Data wysłania rysunków' },
    { key: 'dataAkceptacji', label: 'Data akceptacji rysunków' },
  ],
  KOLORY: [
    { key: 'kolorObudowy', label: 'Kolor obudowy' },
    { key: 'kolorDrzwi', label: 'Kolor drzwi' },
  ],
  OPISY: [
    { key: 'wymaganeOpisy', label: 'Wymagane opisy' },
    { key: 'sposobWykonania', label: 'Sposób wykonania opisów' },
  ],
  DRZWI: [
    { key: 'ilosc', label: 'Liczba drzwi' },
    { key: 'typ', label: 'Typ drzwi' },
    { key: 'lokalizacja', label: 'Lokalizacja drzwi' },
  ],
  ZAP_SERWISPOL: [
    { key: 'dataZapytania', label: 'Data zapytania SERWISPOL' },
    { key: 'zakresUslugi', label: 'Zakres usługi SERWISPOL' },
  ],
  ZAM_SERWISPOL: [
    { key: 'dataZamowienia', label: 'Data zamówienia SERWISPOL' },
    { key: 'zakresUslugi', label: 'Zakres zamówionej usługi SERWISPOL' },
    { key: 'uzgodnionyTermin', label: 'Uzgodniony termin SERWISPOL' },
  ],
  ZLECENIE_MONTAZU: [
    { key: 'zakresMontazu', label: 'Zakres montażu' },
    { key: 'dataZlecenia', label: 'Data zlecenia montażu' },
  ],
  SZAFKA_TELEMECHANIKI: [
    { key: 'typ', label: 'Typ szafki telemechaniki' },
    { key: 'wyposazenie', label: 'Wyposażenie szafki telemechaniki' },
    { key: 'typSterownika', label: 'Typ sterownika' },
  ],
  TABLICA_POMIAROWA: [
    { key: 'kategoria', label: 'Kategoria tablicy pomiarowej' },
  ],
  RPW: [
    { key: 'kategoria', label: 'Kategoria RPW' },
  ],
  TRANSFORMATOR: [
    { key: 'typ', label: 'Typ / model transformatora' },
    { key: 'mocKVA', label: 'Moc znamionowa transformatora (kVA)' },
  ],
  TRANSFORMATOR_POTRZEB_WLASNYCH: [
    { key: 'va', label: 'Moc transformatora potrzeb własnych (VA)' },
  ],
  WSKAZNIKI_ZWARC: [
    { key: 'typ', label: 'Typ wskaźników zwarć' },
    { key: 'ilosc', label: 'Liczba wskaźników zwarć' },
  ],
  POWYKONAWCZA: [
    { key: 'statusDokumentacji', label: 'Status dokumentacji powykonawczej' },
    { key: 'dataZakonczenia', label: 'Data gotowości dokumentacji powykonawczej' },
  ],
  OBUDOWA: [
    { key: 'typObudowy', label: 'Typ obudowy (BEK/NZ)' },
    { key: 'rozmiar', label: 'Rozmiar stacji' },
    { key: 'szerokosc', label: 'Szerokość obudowy' },
    { key: 'glebokosc', label: 'Głębokość obudowy' },
    { key: 'wysokosc', label: 'Wysokość obudowy' },
  ],
  DATA_WYJAZDU: [
    { key: 'dataTransportu', label: 'Data transportu / załadunku' },
    { key: 'przewoznik', label: 'Przewoźnik' },
    { key: 'adresDostawy', label: 'Adres dostawy' },
  ],
  DODATKOWE: [
    { key: 'opis', label: 'Opis dodatkowego elementu' },
    { key: 'specyfikacja', label: 'Specyfikacja dodatkowego elementu' },
  ],
};

const POSITIVE_NUMBER_FIELDS_BY_TYPE: Record<string, ReadyFieldRequirement[]> = {
  ROZDZIELNICA_SN: [{ key: 'liczbaPol', label: 'Liczba pól rozdzielnicy SN' }],
  ROZDZIELNICA_NN: [{ key: 'iloscPol', label: 'Liczba pól rozdzielnicy NN' }],
  DRZWI: [{ key: 'ilosc', label: 'Liczba drzwi' }],
  WSKAZNIKI_ZWARC: [{ key: 'ilosc', label: 'Liczba wskaźników zwarć' }],
  TRANSFORMATOR: [{ key: 'mocKVA', label: 'Moc znamionowa transformatora (kVA)' }],
  TRANSFORMATOR_POTRZEB_WLASNYCH: [{ key: 'va', label: 'Moc transformatora potrzeb własnych (VA)' }],
  OBUDOWA: [
    { key: 'szerokosc', label: 'Szerokość obudowy' },
    { key: 'glebokosc', label: 'Głębokość obudowy' },
    { key: 'wysokosc', label: 'Wysokość obudowy' },
  ],
};

const INTEGER_ONLY_KEYS = new Set(['liczbaPol', 'iloscPol', 'iloscGlowic', 'ilosc']);

export interface ItemReadyValidationResult {
  valid: boolean;
  missingFields: ReadyFieldRequirement[];
  invalidNumberFields: ReadyFieldRequirement[];
  error?: string;
}

export function extractDetailValue(
  itemType: string,
  details: Record<string, any> | undefined,
  key: string,
): unknown {
  const d = details || {};
  switch (key) {
    case 'liczbaPol':
      return d.liczbaPol ?? d.iloscPol ?? '';
    case 'iloscPol':
      return d.iloscPol ?? d.liczbaPol ?? '';
    case 'model':
      return d.model || d.typRozdzielnicy || '';
    case 'typRozdzielnicy':
      return itemType === 'ROZDZIELNICA_NN'
        ? (d.typRozdzielnicy || d.typ || '')
        : (d.typRozdzielnicy || '');
    default:
      return d[key];
  }
}

export function validateItemForReady(
  item: Pick<OrderItemRecord, 'type' | 'name' | 'details'> & { status?: ItemStatus | string },
  modelsByProducer?: Record<string, string[]>,
): ItemReadyValidationResult {
  const normalizedType = normalizeItemType(item.type);
  const d = item.details || {};
  const required = READY_REQUIRED_FIELDS_BY_TYPE[normalizedType] || [];

  const missingFields = required.filter(({ key }) => {
    const value = extractDetailValue(normalizedType, d, key);
    return typeof value === 'string'
      ? value.trim() === ''
      : value === null || value === undefined;
  });

  if (missingFields.length > 0) {
    return {
      valid: false,
      missingFields,
      invalidNumberFields: [],
      error: `Nie można potwierdzić gotowości elementu „${item.name || normalizedType}”. Uzupełnij wymagane pola: ${missingFields.map((f) => f.label).join(', ')}.`,
    };
  }

  const numberSpecs = POSITIVE_NUMBER_FIELDS_BY_TYPE[normalizedType] || [];
  const invalidNumberFields = numberSpecs.filter(({ key }) => {
    const value = extractDetailValue(normalizedType, d, key);
    const numberText = String(value ?? '')
      .trim()
      .replace(/\s*(?:kVA|VA)\s*$/i, '')
      .replace(',', '.')
      .trim();
    const parsed = typeof value === 'number' ? value : Number(numberText);
    const mustBeInt = INTEGER_ONLY_KEYS.has(key);
    return !Number.isFinite(parsed) || parsed <= 0 || (mustBeInt && !Number.isInteger(parsed));
  });

  if (invalidNumberFields.length > 0) {
    return {
      valid: false,
      missingFields: [],
      invalidNumberFields,
      error: `Nie można potwierdzić gotowości elementu „${item.name || normalizedType}”. Sprawdź poprawność pól liczbowych: ${invalidNumberFields.map((f) => f.label).join(', ')}.`,
    };
  }

  if (normalizedType === 'ROZDZIELNICA_SN' && modelsByProducer) {
    const combo = validateSNCombination(
      d.producent || '',
      d.model || d.typRozdzielnicy || '',
      modelsByProducer,
    );
    if (!combo.isValid) {
      return {
        valid: false,
        missingFields: [],
        invalidNumberFields: [],
        error: combo.error || 'Wybierz poprawnego producenta i model rozdzielnicy SN.',
      };
    }
  }

  return {
    valid: true,
    missingFields: [],
    invalidNumberFields: [],
  };
}

export function normalizeItemDetails(
  rawType: string,
  rawDetails: Record<string, any> | undefined,
): Record<string, any> {
  const type = normalizeItemType(rawType);
  const d: Record<string, any> = { ...(rawDetails || {}) };

  if (type === 'MOST') {
    const legacyHeadLabels: Record<string, string> = {
      POLT: 'POLT 24C/1XI',
      RSES: 'RSES 525B',
      RSTI: 'RSTI 5851',
    };
    const normalizeHead = (value: unknown) => {
      const label = String(value || '').trim();
      return legacyHeadLabels[label.toUpperCase()] || label;
    };
    if ('glowicaStrona1' in d) d.glowicaStrona1 = normalizeHead(d.glowicaStrona1);
    if ('glowicaStrona2' in d) d.glowicaStrona2 = normalizeHead(d.glowicaStrona2);
    if (d.mostSNPyskowicach !== undefined) {
      d.mostSNPyskowicach = d.mostSNPyskowicach === true || d.mostSNPyskowicach === 'true';
    }
  } else if (type === 'ROZDZIELNICA_SN') {
    let snProducer = String(d.producent || '');
    if (snProducer === 'ABB') snProducer = 'EATON';
    const snModel = String(d.model || d.typRozdzielnicy || '');
    const polCount = d.liczbaPol ?? d.iloscPol ?? '';
    d.producent = snProducer;
    d.model = snModel;
    d.typRozdzielnicy = snModel;
    d.liczbaPol = polCount === '' ? '' : Number(polCount);
    d.iloscPol = d.liczbaPol;
    if (d.snWPyskowicach !== undefined) {
      d.snWPyskowicach = d.snWPyskowicach === true || d.snWPyskowicach === 'true';
    }
  } else if (type === 'ROZDZIELNICA_NN') {
    const polCount = d.iloscPol ?? d.liczbaPol ?? '';
    if (polCount !== '') {
      d.iloscPol = polCount;
      d.liczbaPol = polCount;
    }
    if (d.nnWPyskowicach !== undefined) {
      d.nnWPyskowicach = d.nnWPyskowicach === true || d.nnWPyskowicach === 'true';
    }
  } else if (type === 'ZAP_SERWISPOL' || type === 'ZAM_SERWISPOL') {
    if (!d.zakresUslugi) d.zakresUslugi = 'montaż Stacji/Złącza';
  }

  return d;
}

export function createDefaultDetailsForItemType(
  rawType: string,
  stationSize = '',
): Record<string, any> {
  const type = normalizeItemType(rawType);
  const stationMatch = stationSize.trim().match(/^(BEK|NZ)\s*(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/i);
  const stationType = stationMatch ? (stationMatch[1].toUpperCase() as 'BEK' | 'NZ') : '';
  const stationWidth = stationMatch ? Number(stationMatch[2].replace(',', '.')) / 100 : '';
  const stationDepth = stationMatch ? Number(stationMatch[3].replace(',', '.')) / 100 : '';

  switch (type) {
    case 'ROZDZIELNICA_SN':
      return {
        producent: '',
        model: '',
        typRozdzielnicy: '',
        liczbaPol: '',
        iloscPol: '',
        konfiguracjaPol: '',
        parametryTechniczne: '',
        wkladki: '',
        kombajnInne: '',
        numerSeryjny: '',
        dataDostawyPlan: '',
        dataDostawyFakt: '',
        dataPlDostawyPyskowice: '',
        snWPyskowicach: false,
      };
    case 'ROZDZIELNICA_NN':
      return {
        typRozdzielnicy: '',
        iloscPol: '',
        nrNN: '',
        dataWystawieniaZlecenia: '',
        planowanaGotowoscTransportu: '',
        wyposazenieDodatkowe: '',
        cpzSzkKpl: '',
        kategoria: '',
        dostawca: '',
        dataGotowosciFakt: '',
        dataDostawyPlan: '',
        dataPlDostawyPyskowice: '',
        nnWPyskowicach: false,
      };
    case 'MOST':
      return {
        rodzajKabla: '',
        typPrzekroj: '',
        dlugosc: '',
        rodzajGlowic: '',
        iloscGlowic: '',
        glowicaStrona1: '',
        glowicaStrona2: '',
        terminRealizacji: '',
        dataZlecenia: '',
        dataGotowosci: '',
        dataPlDostawyPyskowice: '',
        mostSNPyskowicach: false,
      };
    case 'RYS_AKCEPTACJA':
      return {
        dataWyslania: '',
        dataAkceptacji: '',
        informacjeOZmianach: '',
      };
    case 'KOLORY':
      return {
        kolorObudowy: '',
        kolorDrzwi: '',
        koloryDodatkowe: '',
        numeryRal: '',
      };
    case 'OPISY':
      return {
        wymaganeOpisy: '',
        sposobWykonania: '',
      };
    case 'DRZWI':
      return {
        ilosc: '',
        typ: '',
        lokalizacja: '',
        dodatkoweWyposazenie: '',
      };
    case 'ZAP_SERWISPOL':
      return {
        dataZapytania: '',
        zakresUslugi: 'montaż Stacji/Złącza',
        informacjeOWycenie: '',
      };
    case 'ZAM_SERWISPOL':
      return {
        dataZamowienia: '',
        zakresUslugi: 'montaż Stacji/Złącza',
        uzgodnionyTermin: '',
        informacjeDotyczaceWykonania: '',
      };
    case 'ZLECENIE_MONTAZU':
      return {
        zakresMontazu: '',
        dataZlecenia: '',
      };
    case 'SZAFKA_TELEMECHANIKI':
      return {
        typ: '',
        wyposazenie: '',
        zakres: '',
        informacjeTechniczne: '',
        dataGotowosciDokumentacji: '',
        dokumentacjaWyslanaDoUzgodnienia: false,
        typSterownika: '',
        dataZleceniaSzafy: '',
        dataOczekiwana: '',
        dataGotowosci: '',
        dataPlDostawyPyskowice: '',
        szafkaWPyskowicach: false,
        akumulatorWPyskowicach: false,
        masztAntenaWPyskowicach: false,
        sensoryNapieciowe: '',
        dataPlDostawySensorowPyskowice: '',
        sensoryNapiecioweWPyskowicach: false,
      };
    case 'TABLICA_POMIAROWA':
    case 'RPW':
      return {
        kategoria: '',
        dataZlecenia: '',
        dataDostawyPlan: '',
        dataGotowosciFakt: '',
        dataPlDostawyPyskowice: '',
        wPyskowicach: false,
      };
    case 'TRANSFORMATOR':
      return {
        producent: '',
        typ: '',
        mocKVA: '',
        numerSeryjny: '',
        dataDostawyPlan: '',
        dataPlDostawyPyskowice: '',
        wPyskowicach: false,
      };
    case 'TRANSFORMATOR_POTRZEB_WLASNYCH':
      return {
        va: '',
        dataDostawyPlan: '',
        numerSeryjny: '',
        dataPlDostawyPyskowice: '',
        wPyskowicach: false,
      };
    case 'WSKAZNIKI_ZWARC':
      return {
        typ: '',
        ilosc: '',
        dataZamowienia: '',
        dataPlDostawyPyskowice: '',
        wPyskowicach: false,
      };
    case 'POWYKONAWCZA':
      return {
        statusDokumentacji: '',
        dataZakonczenia: '',
        wagaDTRWyslana: false,
        dataWysylkiDTR: '',
        dataPrzekazaniaDokumentacji: '',
      };
    case 'OBUDOWA': {
      const normalizedSize = stationMatch
        ? `${stationType} ${stationMatch[2].replace(',', '.')}/${stationMatch[3].replace(',', '.')}`
        : '';
      return {
        typObudowy: stationType,
        rozmiar: normalizedSize,
        szerokosc: stationWidth,
        glebokosc: stationDepth,
        wysokosc: stationType === 'NZ' ? 2.66 : stationType === 'BEK' ? 2.4 : '',
        typWysokosci:
          stationType === 'NZ'
            ? 'Wysokość zewnętrzna obudowy'
            : stationType === 'BEK'
            ? 'Wysokość wewnętrzna pomieszczeń'
            : '',
        dataZlecenia: '',
        dataGotowosci: '',
      };
    }
    case 'DATA_WYJAZDU':
      return {
        dataTransportu: '',
        przewoznik: '',
        adresDostawy: '',
        kontaktNaBudowie: '',
        kilometry: '',
        cenaTransportu: '',
        numerFaktury: '',
      };
    case 'DODATKOWE':
    default:
      return {
        opis: '',
        specyfikacja: '',
      };
  }
}

export function createDefaultItemsForScope(
  scopeId: string,
  orderId: string,
  stationId: string,
  stationSize = '',
): OrderItemRecord[] {
  const now = new Date().toISOString();
  return ITEM_DEFINITIONS.map((def, idx) => ({
    id: `${scopeId}_${def.type.toLowerCase()}`,
    orderId,
    stationId,
    type: def.type,
    name: def.name,
    shortName: def.shortName,
    status: OPTIONAL_NA_BY_DEFAULT_TYPES.has(def.type) ? 'NOT_APPLICABLE' : 'NOT_ORDERED',
    orderDate: '',
    plannedDate: '',
    completedDate: '',
    notes: '',
    details: createDefaultDetailsForItemType(def.type, stationSize),
    attachments: [],
    positionIndex: idx,
    createdAt: now,
    updatedAt: now,
  }));
}
