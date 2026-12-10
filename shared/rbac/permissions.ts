import { AUTH_DEPARTMENTS, type AuthUser, type UserRoleId } from '../types/auth.ts';

export type StandardPermissionItemType =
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

export interface UserRoleProfile {
  id: UserRoleId;
  name: string;
  department: string;
  shortName: string;
  avatar: string;
  badgeBg: string;
  badgeText: string;
  borderCol: string;
  description: string;
  editScopeSummary: string;
  canEditAll: boolean;
  canCreateOrders: boolean;
  canDeleteOrders: boolean;
  canEditOrderMetadata: boolean;
  canManageDoors: boolean;
  canDownload: boolean;
  canManageTechnicalConfig: boolean;
  canManageDocuments: boolean;
  canManageCatalogsAndRules: boolean;
  canViewSystemDiagnostics: boolean;
  allowedItemTypes: StandardPermissionItemType[];
  canEditDepartureDate: boolean;
  canEditGeneralNotes: boolean;
  canEditAdditionalInfo: boolean;
  canResetDemo: boolean;
  hasPassword: boolean;
}

const ALL_STANDARD_ITEMS: StandardPermissionItemType[] = [
  'OBUDOWA',
  'ROZDZIELNICA_SN',
  'ROZDZIELNICA_NN',
  'MOST',
  'RYS_AKCEPTACJA',
  'KOLORY',
  'OPISY',
  'DRZWI',
  'ZAP_SERWISPOL',
  'ZAM_SERWISPOL',
  'ZAP_JK',
  'ZAM_JK',
  'ZLECENIE_MONTAZU',
  'SZAFKA_TELEMECHANIKI',
  'TABLICA_POMIAROWA',
  'RPW',
  'TRANSFORMATOR',
  'TRANSFORMATOR_POTRZEB_WLASNYCH',
  'WSKAZNIKI_ZWARC',
  'POWYKONAWCZA',
  'DATA_WYJAZDU',
  'DODATKOWE',
];

export const USER_PROFILES: Record<UserRoleId, UserRoleProfile> = {
  admin: {
    id: 'admin',
    name: 'Admin',
    department: 'Zarząd i Administracja Systemem',
    shortName: 'Admin',
    avatar: '👑',
    badgeBg: 'bg-purple-600',
    badgeText: 'text-purple-100',
    borderCol: 'border-purple-400',
    description: 'Pełny dostęp do wszystkich modułów, konfiguracji, reguł BOM, kopii zapasowych oraz zarządzania kontami.',
    editScopeSummary: 'Dostęp do wszystkiego (edycja, tworzenie, usuwanie, konfiguracja, diagnostyka)',
    canEditAll: true,
    canCreateOrders: true,
    canDeleteOrders: true,
    canEditOrderMetadata: true,
    canManageDoors: true,
    canDownload: true,
    canManageTechnicalConfig: true,
    canManageDocuments: true,
    canManageCatalogsAndRules: true,
    canViewSystemDiagnostics: true,
    allowedItemTypes: [...ALL_STANDARD_ITEMS],
    canEditDepartureDate: true,
    canEditGeneralNotes: true,
    canEditAdditionalInfo: true,
    canResetDemo: true,
    hasPassword: true,
  },
  dzial_handlowy: {
    id: 'dzial_handlowy',
    name: 'Dział Handlowy',
    department: 'Sprzedaż i Realizacja Zleceń',
    shortName: 'Dział Handlowy',
    avatar: '💼',
    badgeBg: 'bg-blue-600',
    badgeText: 'text-blue-100',
    borderCol: 'border-blue-400',
    description: 'Zakładanie i edycja zleceń, baza klientów, parametry handlowe, uzgodnienia i dokumentacja.',
    editScopeSummary: 'Pełna edycja operacyjna zleceń, klienci, dokumenty i pobieranie',
    canEditAll: true,
    canCreateOrders: true,
    canDeleteOrders: true,
    canEditOrderMetadata: true,
    canManageDoors: true,
    canDownload: true,
    canManageTechnicalConfig: true,
    canManageDocuments: true,
    canManageCatalogsAndRules: false,
    canViewSystemDiagnostics: false,
    allowedItemTypes: [...ALL_STANDARD_ITEMS],
    canEditDepartureDate: true,
    canEditGeneralNotes: true,
    canEditAdditionalInfo: true,
    canResetDemo: false,
    hasPassword: true,
  },
  techniczny: {
    id: 'techniczny',
    name: 'Dział Techniczny',
    department: 'Dokumentacja, Konfiguracja Techniczna i BOM',
    shortName: 'Techniczny',
    avatar: '📐',
    badgeBg: 'bg-violet-700',
    badgeText: 'text-violet-100',
    borderCol: 'border-violet-400',
    description: 'Konfiguracja pól SN/NN, rysunki do akceptacji, obudowa, telemechanika, BOM, dokumentacja powykonawcza i dokumenty produkcyjne.',
    editScopeSummary: 'Konfiguracja techniczna, dokumentacja, telemechanika, BOM, obudowa, SN/NN, powykonawcza',
    canEditAll: false,
    canCreateOrders: false,
    canDeleteOrders: false,
    canEditOrderMetadata: false,
    canManageDoors: false,
    canDownload: true,
    canManageTechnicalConfig: true,
    canManageDocuments: true,
    canManageCatalogsAndRules: true,
    canViewSystemDiagnostics: false,
    allowedItemTypes: [
      'OBUDOWA',
      'ROZDZIELNICA_SN',
      'ROZDZIELNICA_NN',
      'MOST',
      'RYS_AKCEPTACJA',
      'KOLORY',
      'OPISY',
      'ZAP_SERWISPOL',
      'ZAM_SERWISPOL',
      'ZAP_JK',
      'ZAM_JK',
      'ZLECENIE_MONTAZU',
      'SZAFKA_TELEMECHANIKI',
      'TABLICA_POMIAROWA',
      'RPW',
      'TRANSFORMATOR',
      'TRANSFORMATOR_POTRZEB_WLASNYCH',
      'WSKAZNIKI_ZWARC',
      'POWYKONAWCZA',
      'DODATKOWE',
    ],
    canEditDepartureDate: false,
    canEditGeneralNotes: true,
    canEditAdditionalInfo: true,
    canResetDemo: false,
    hasPassword: true,
  },
  logistyka: {
    id: 'logistyka',
    name: 'Logistyka',
    department: 'Zaopatrzenie, Transport i Magazyn',
    shortName: 'Logistyka',
    avatar: '🚚',
    badgeBg: 'bg-amber-600',
    badgeText: 'text-amber-100',
    borderCol: 'border-amber-400',
    description: 'Edycja: drzwi, most, SN i NN, telemechanika, transformatory, wyjazd i dodatkowe. Pozostałe elementy tylko podgląd.',
    editScopeSummary: 'Drzwi PZD, Most, SN i NN, Telemechanika, Wyjazd, Dodatkowe (edycja); reszta podgląd',
    canEditAll: false,
    canCreateOrders: false,
    canDeleteOrders: false,
    canEditOrderMetadata: false,
    canManageDoors: true,
    canDownload: true,
    canManageTechnicalConfig: false,
    canManageDocuments: false,
    canManageCatalogsAndRules: false,
    canViewSystemDiagnostics: false,
    allowedItemTypes: [
      'DRZWI',
      'MOST',
      'ROZDZIELNICA_SN',
      'ROZDZIELNICA_NN',
      'SZAFKA_TELEMECHANIKI',
      'TABLICA_POMIAROWA',
      'RPW',
      'TRANSFORMATOR',
      'TRANSFORMATOR_POTRZEB_WLASNYCH',
      'WSKAZNIKI_ZWARC',
      'DATA_WYJAZDU',
      'DODATKOWE',
    ],
    canEditDepartureDate: true,
    canEditGeneralNotes: false,
    canEditAdditionalInfo: true,
    canResetDemo: false,
    hasPassword: true,
  },
  plochocinska: {
    id: 'plochocinska',
    name: 'Produkcja - Płochocińska',
    department: 'Wydział Aparaturowy Warszawa-Płochocińska',
    shortName: 'Płochocińska',
    avatar: '⚡',
    badgeBg: 'bg-cyan-700',
    badgeText: 'text-cyan-100',
    borderCol: 'border-cyan-400',
    description: 'Edycja: NN, telemechanika, aparatura i dodatkowe. Pozostałe elementy tylko podgląd.',
    editScopeSummary: 'NN, Telemechanika, Aparatura, Dodatkowe (edycja); reszta podgląd',
    canEditAll: false,
    canCreateOrders: false,
    canDeleteOrders: false,
    canEditOrderMetadata: false,
    canManageDoors: false,
    canDownload: true,
    canManageTechnicalConfig: false,
    canManageDocuments: false,
    canManageCatalogsAndRules: false,
    canViewSystemDiagnostics: false,
    allowedItemTypes: [
      'ROZDZIELNICA_NN',
      'SZAFKA_TELEMECHANIKI',
      'TABLICA_POMIAROWA',
      'RPW',
      'TRANSFORMATOR',
      'TRANSFORMATOR_POTRZEB_WLASNYCH',
      'WSKAZNIKI_ZWARC',
      'DODATKOWE',
    ],
    canEditDepartureDate: false,
    canEditGeneralNotes: false,
    canEditAdditionalInfo: true,
    canResetDemo: false,
    hasPassword: true,
  },
  pyskowice: {
    id: 'pyskowice',
    name: 'Produkcja - Pyskowice',
    department: 'Zakład Produkcyjny Pyskowice',
    shortName: 'Pyskowice',
    avatar: '🏭',
    badgeBg: 'bg-emerald-700',
    badgeText: 'text-emerald-100',
    borderCol: 'border-emerald-400',
    description: 'Edycja: obudowa, odbiory komponentów w Pyskowicach, montaż, wyjazd, kolory, opisy. Pozostałe elementy tylko podgląd.',
    editScopeSummary: 'Obudowa, Odbiory Pyskowice, Montaż, Wyjazd, Kolory, Opisy (edycja); reszta podgląd',
    canEditAll: false,
    canCreateOrders: false,
    canDeleteOrders: false,
    canEditOrderMetadata: false,
    canManageDoors: false,
    canDownload: true,
    canManageTechnicalConfig: false,
    canManageDocuments: false,
    canManageCatalogsAndRules: false,
    canViewSystemDiagnostics: false,
    allowedItemTypes: [
      'OBUDOWA',
      'ROZDZIELNICA_SN',
      'ROZDZIELNICA_NN',
      'MOST',
      'ZLECENIE_MONTAZU',
      'SZAFKA_TELEMECHANIKI',
      'TABLICA_POMIAROWA',
      'RPW',
      'TRANSFORMATOR',
      'TRANSFORMATOR_POTRZEB_WLASNYCH',
      'WSKAZNIKI_ZWARC',
      'POWYKONAWCZA',
      'DATA_WYJAZDU',
      'KOLORY',
      'OPISY',
    ],
    canEditDepartureDate: true,
    canEditGeneralNotes: true,
    canEditAdditionalInfo: false,
    canResetDemo: false,
    hasPassword: true,
  },
  ogolny: {
    id: 'ogolny',
    name: 'Ogólny',
    department: 'Podgląd Ogólny / Gość',
    shortName: 'Ogólny',
    avatar: '👁️',
    badgeBg: 'bg-slate-600',
    badgeText: 'text-slate-100',
    borderCol: 'border-slate-400',
    description: 'Tylko podgląd: brak możliwości edycji danych i brak możliwości pobierania plików.',
    editScopeSummary: 'Tylko podgląd (brak edycji i pobierania)',
    canEditAll: false,
    canCreateOrders: false,
    canDeleteOrders: false,
    canEditOrderMetadata: false,
    canManageDoors: false,
    canDownload: false,
    canManageTechnicalConfig: false,
    canManageDocuments: false,
    canManageCatalogsAndRules: false,
    canViewSystemDiagnostics: false,
    allowedItemTypes: [],
    canEditDepartureDate: false,
    canEditGeneralNotes: false,
    canEditAdditionalInfo: false,
    canResetDemo: false,
    hasPassword: false,
  },
};

export const USER_PROFILES_LIST: UserRoleProfile[] = Object.values(USER_PROFILES);

/**
 * Normalizuje starsze lub błędne identyfikatory typów elementów (np. ZLECENIE_MONTAŻU -> ZLECENIE_MONTAZU).
 */
export function normalizePermissionItemType(itemType: string): string {
  const trimmed = String(itemType || '').trim();
  if (trimmed === 'ZLECENIE_MONTAŻU' || trimmed === 'ZLECENIE MONTAŻU') {
    return 'ZLECENIE_MONTAZU';
  }
  return trimmed;
}

export function canEditItemType(profile: UserRoleProfile, itemType: string): boolean {
  if (profile.canEditAll) return true;
  const normalized = normalizePermissionItemType(itemType);
  return profile.allowedItemTypes.includes(normalized as StandardPermissionItemType);
}

export function getItemPermissionHint(
  profile: UserRoleProfile,
  itemType: string,
  itemName: string,
): { canEdit: boolean; reason: string } {
  const canEdit = canEditItemType(profile, itemType);
  if (canEdit) {
    return {
      canEdit: true,
      reason: `Profil „${profile.name}” ma pełne uprawnienia do edycji elementu: ${itemName}.`,
    };
  }
  if (profile.id === 'ogolny') {
    return {
      canEdit: false,
      reason: 'Profil „Ogólny” ma wyłącznie uprawnienia do podglądu (brak edycji i pobierania).',
    };
  }
  return {
    canEdit: false,
    reason: `Profil „${profile.name}” nie posiada uprawnień do edycji tego elementu (tylko podgląd). Dozwolone do edycji: ${profile.editScopeSummary}.`,
  };
}

export function profileForAuthUser(user: AuthUser): UserRoleProfile {
  if (user.isAdmin) {
    return {
      ...USER_PROFILES.admin,
      name: user.displayName,
      shortName: 'Administrator',
      department: 'Administracja systemem',
      avatar: '👑',
      description: 'Indywidualne konto administratora ENCO Flow.',
      editScopeSummary: 'Pełny dostęp do aplikacji, diagnostyki i zarządzania kontami.',
      canResetDemo: true,
      hasPassword: true,
    };
  }

  const departmentProfiles = user.departments
    .filter((id) => id in USER_PROFILES)
    .map((id) => USER_PROFILES[id]);

  if (departmentProfiles.length === 0) {
    return {
      ...USER_PROFILES.ogolny,
      name: user.displayName,
      shortName: 'Bez uprawnień',
      department: 'Brak przypisanych działów',
      avatar: '👤',
      description: 'Konto może przeglądać dane, ale nie ma uprawnień do edycji.',
      editScopeSummary: 'Tylko podgląd — administrator nie przypisał jeszcze żadnego działu.',
      hasPassword: true,
    };
  }

  const names = departmentProfiles.map((profile) => profile.name);
  const canEditAll = departmentProfiles.some((profile) => profile.canEditAll);
  const any = (key: keyof UserRoleProfile) =>
    departmentProfiles.some((profile) => Boolean(profile[key]));

  return {
    ...departmentProfiles[0],
    name: user.displayName,
    shortName: departmentProfiles.map((profile) => profile.shortName).join(' / '),
    department: departmentProfiles.map((profile) => profile.department).join(' · '),
    avatar: departmentProfiles.length === 1 ? departmentProfiles[0].avatar : '👤',
    description: `Konto indywidualne z uprawnieniami działów: ${names.join(', ')}.`,
    editScopeSummary: canEditAll
      ? `Pełna edycja — przydzielono: ${names.join(', ')}.`
      : `Uprawnienia łączone dla działów: ${names.join(', ')}.`,
    canEditAll,
    canCreateOrders: any('canCreateOrders'),
    canDeleteOrders: any('canDeleteOrders'),
    canEditOrderMetadata: any('canEditOrderMetadata'),
    canManageDoors: any('canManageDoors'),
    canDownload: any('canDownload'),
    canManageTechnicalConfig: any('canManageTechnicalConfig'),
    canManageDocuments: any('canManageDocuments'),
    canManageCatalogsAndRules: any('canManageCatalogsAndRules'),
    canViewSystemDiagnostics: false,
    allowedItemTypes: [...new Set(departmentProfiles.flatMap((profile) => profile.allowedItemTypes))],
    canEditDepartureDate: any('canEditDepartureDate'),
    canEditGeneralNotes: any('canEditGeneralNotes'),
    canEditAdditionalInfo: any('canEditAdditionalInfo'),
    canResetDemo: false,
    hasPassword: true,
  };
}

export const FOLDER_PERMISSION_MAP: Record<string, string[]> = {
  '02_Obudowa_Betonowa': ['OBUDOWA'],
  '03_Rozdzielnica_SN': ['ROZDZIELNICA_SN'],
  '04_Rozdzielnica_NN': ['ROZDZIELNICA_NN'],
  '05_Mosty_i_Szynoprzewody': ['MOST'],
  '06_Rysunki_i_Akceptacje': ['RYS_AKCEPTACJA'],
  '07_Kolory_i_Elewacja': ['KOLORY'],
  '08_Opisy_i_Oznaczenia': ['OPISY'],
  '09_Drzwi_i_Slusarka': ['DRZWI'],
  '10_Podwykonawcy_i_Montaz': ['ZAP_SERWISPOL', 'ZAM_SERWISPOL', 'ZAP_JK', 'ZAM_JK', 'ZLECENIE_MONTAZU'],
  '11_Telemechanika_i_Lacznosc': ['SZAFKA_TELEMECHANIKI'],
  '12_Dokumentacja_Powykonawcza': ['POWYKONAWCZA'],
  '13_Inne_i_Dodatkowe': ['DODATKOWE'],
  '14_Transformatory': ['TRANSFORMATOR'],
};

export function canModifyFolder(profile: UserRoleProfile, folderKey: string): boolean {
  if (!profile.canDownload) return false;
  if (folderKey === '01_Dokumentacja_Glowna') return profile.canEditOrderMetadata;
  const requiredTypes = FOLDER_PERMISSION_MAP[folderKey];
  if (!requiredTypes) return true;
  return requiredTypes.some((type) => canEditItemType(profile, type));
}

export function getDepartmentLabel(id: string): string {
  const found = AUTH_DEPARTMENTS.find((d) => d.id === id);
  return found ? found.label : id;
}
