import { Attachment } from '../types/enco';
import { sanitizePathSegment } from '../utils/fileLocations';

export interface FolderFileItem {
  id?: string;
  name: string;
  sizeBytes: number;
  formattedSize: string;
  mtime: string;
  uploadedAt: string;
  folderKey: string;
  diskPath: string;
  downloadUrl: string;
  stationId?: string | null;
  itemId?: string | null;
}

export interface FolderDetails {
  folderKey: string;
  label: string;
  diskPath: string;
  filesCount: number;
  totalSizeBytes: number;
  totalSizeFormatted: string;
  files: FolderFileItem[];
}

export interface OrderFoldersSummary {
  success: boolean;
  orderId?: string;
  orderNumber: string;
  rootDiskPath: string;
  foldersCount: number;
  totalFilesCount: number;
  folders: FolderDetails[];
}

/**
 * Fetch list of physical folders and files on the server for a specific order
 */
export async function fetchOrderFolders(orderNumber: string, orderId?: string): Promise<OrderFoldersSummary | null> {
  try {
    const query = new URLSearchParams();
    if (orderId) query.set('orderId', orderId);
    if (orderNumber) query.set('orderNumber', orderNumber);
    const res = await fetch(`/api/files/folders?${query.toString()}`);
    if (!res.ok) return null;
    const data: OrderFoldersSummary = await res.json();
    return data;
  } catch (err) {
    console.warn('Could not fetch folders from server:', err);
    return null;
  }
}

/**
 * Upload a file directly to the structured folder on the server
 */
export async function uploadFileToServer(params: {
  orderId?: string;
  orderNumber: string;
  stationId?: string;
  itemId?: string;
  folderKey?: string;
  file: File;
  uploadedBy?: string;
}): Promise<Attachment | null> {
  const {
    orderId,
    orderNumber,
    stationId,
    itemId,
    folderKey = '01_Dokumentacja_Glowna',
    file,
  } = params;

  try {
    const formData = new FormData();
    if (orderId) formData.append('orderId', orderId);
    formData.append('orderNumber', orderNumber);
    if (stationId) formData.append('stationId', stationId);
    if (itemId) formData.append('itemId', itemId);
    formData.append('folderKey', folderKey);
    formData.append('file', file, file.name);

    const query = new URLSearchParams({ folderKey });
    const response = await fetch(`/api/files/upload?${query.toString()}`, {
      method: 'POST',
      body: formData,
      credentials: 'same-origin',
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success || !payload?.attachment) {
      const message = payload?.error || `Błąd przesyłania pliku (HTTP ${response.status}).`;
      throw new Error(message);
    }

    return payload.attachment as Attachment;
  } catch (error) {
    console.error('Nie udało się przesłać pliku do repozytorium ENCO Flow:', error);
    return null;
  }
}

/**
 * Delete a file from server storage
 */
export async function deleteFileFromServer(params: {
  orderId?: string;
  orderNumber: string;
  attachmentId?: string;
  folderKey?: string;
  fileName: string;
}): Promise<boolean> {
  try {
    const res = await fetch('/api/files', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return res.ok;
  } catch (err) {
    console.warn('Failed to delete file on server:', err);
    return false;
  }
}

/**
 * Create a new custom folder on server disk
 */
export async function createCustomFolder(orderNumber: string, folderName: string, orderId?: string): Promise<boolean> {
  try {
    const res = await fetch('/api/files/create-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, orderNumber, folderName }),
    });
    return res.ok;
  } catch (err) {
    console.warn('Failed to create custom folder on server:', err);
    return false;
  }
}
