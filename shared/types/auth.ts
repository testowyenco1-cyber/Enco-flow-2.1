export type UserRoleId =
  | 'admin'
  | 'dzial_handlowy'
  | 'techniczny'
  | 'logistyka'
  | 'pyskowice'
  | 'plochocinska'
  | 'ogolny';

export type AuthDepartmentId = Exclude<UserRoleId, 'admin' | 'ogolny'>;

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  departments: AuthDepartmentId[];
  isAdmin: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthBootstrapStatus {
  needsSetup: boolean;
}

export const ALLOWED_AUTH_DEPARTMENTS: readonly AuthDepartmentId[] = [
  'dzial_handlowy',
  'techniczny',
  'logistyka',
  'pyskowice',
  'plochocinska',
] as const;

export const AUTH_DEPARTMENTS: Array<{
  id: AuthDepartmentId;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'dzial_handlowy',
    label: 'Dział Handlowy',
    shortLabel: 'Dział Handlowy',
    description: 'Zlecenia, klienci, dane handlowe, uzgodnienia i pełna edycja operacyjna.',
  },
  {
    id: 'techniczny',
    label: 'Dział Techniczny',
    shortLabel: 'Techniczny',
    description: 'Konfiguracja techniczna, dokumentacja rysunkowa, telemechanika, BOM i dokumentacja powykonawcza.',
  },
  {
    id: 'logistyka',
    label: 'Logistyka',
    shortLabel: 'Logistyka',
    description: 'Rozdzielnice SN/nN, drzwi PZD, dostawy do Pyskowic, numery seryjne i transport.',
  },
  {
    id: 'pyskowice',
    label: 'Produkcja – Pyskowice',
    shortLabel: 'Pyskowice',
    description: 'Obudowa, pokrywy/wkładki, odbiór fizyczny komponentów, montaż i elementy produkcyjne.',
  },
  {
    id: 'plochocinska',
    label: 'Produkcja – Płochocińska',
    shortLabel: 'Płochocińska',
    description: 'Rozdzielnice nN, szafy telemechaniki, mosty/aparatura i przypisane elementy produkcyjne.',
  },
];

export const DEPARTMENT_LABELS: Record<AuthDepartmentId, string> = {
  dzial_handlowy: 'Dział Handlowy',
  techniczny: 'Dział Techniczny',
  logistyka: 'Logistyka',
  pyskowice: 'Produkcja – Pyskowice',
  plochocinska: 'Produkcja – Płochocińska',
};
