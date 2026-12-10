import fs from 'fs';
import path from 'path';
import { resolveOrderFilesDir, type DataRootPaths } from '../../storage/dataRoot.ts';
import { sanitizeFolderSegment } from '../auth/authMiddleware.ts';

export const STANDARD_STATION_FOLDERS = [
  { key: '01_Dokumentacja_Glowna', label: '01 - Dokumentacja Główna Zlecenia' },
  { key: '02_Obudowa_Betonowa', label: '02 - Obudowa Betonowa BEK / NZ' },
  { key: '03_Rozdzielnica_SN', label: '03 - Rozdzielnica Średniego Napięcia SN' },
  { key: '04_Rozdzielnica_NN', label: '04 - Rozdzielnica Niskiego Napięcia nN' },
  { key: '05_Mosty_i_Szynoprzewody', label: '05 - Mosty Szynowe i Połączenia' },
  { key: '06_Rysunki_i_Akceptacje', label: '06 - Rysunki Zatwierdzone i Akceptacje OSD' },
  { key: '07_Kolory_i_Elewacja', label: '07 - Karty Kolorów RAL i Elewacja' },
  { key: '08_Opisy_i_Oznaczenia', label: '08 - Tabliczki Znamionowe i Opisy BHP' },
  { key: '09_Drzwi_i_Slusarka', label: '09 - Drzwi i Ślusarka Aluminiowa' },
  { key: '10_Podwykonawcy_i_Montaz', label: '10 - Podwykonawcy i Montaż' },
  { key: '11_Telemechanika_i_Lacznosc', label: '11 - Szafki Telemechaniki i Łączność' },
  { key: '12_Dokumentacja_Powykonawcza', label: '12 - Dokumentacja Powykonawcza i Certyfikaty' },
  { key: '13_Inne_i_Dodatkowe', label: '13 - Inne Załączniki' },
  { key: '14_Transformatory', label: '14 - Dokumentacja transformatora stacyjnego TRAFO' },
] as const;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function ensureOrderFoldersByOrderId(
  paths: DataRootPaths,
  orderId: string,
  orderNumber?: string,
  projectName?: string,
): string {
  const orderDir = resolveOrderFilesDir(paths, orderId);
  fs.mkdirSync(orderDir, { recursive: true });

  const infoFile = path.join(orderDir, '_informacje_o_zleceniu.txt');
  if (!fs.existsSync(infoFile)) {
    fs.writeFileSync(
      infoFile,
      `ENCO FLOW — REPOZYTORIUM ZAŁĄCZNIKÓW I DOKUMENTACJI\nID zlecenia: ${orderId}\nZlecenie: ${orderNumber || ''}\nProjekt: ${projectName || ''}\nUtworzono: ${new Date().toISOString()}\n`,
      'utf-8',
    );
  }

  for (const folder of STANDARD_STATION_FOLDERS) {
    fs.mkdirSync(path.join(orderDir, folder.key), { recursive: true });
  }
  return orderDir;
}

export function safeOrderFolderSegment(orderId: string): string {
  return String(orderId || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '_');
}

export function resolveLegacyOrderNumberDir(paths: DataRootPaths, orderNumber?: string): string | null {
  const clean = String(orderNumber || '').trim();
  if (!clean) return null;
  const legacySegment = sanitizeFolderSegment(clean);
  if (!legacySegment) return null;
  const legacyDir = path.resolve(paths.ordersFilesDir, legacySegment);
  if (!legacyDir.startsWith(paths.ordersFilesDir + path.sep)) return null;
  return legacyDir;
}
