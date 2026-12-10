import express, { type Express, type NextFunction, type RequestHandler, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createHash, randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import type { UserRoleProfile } from '../../../shared/rbac/permissions.ts';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import { isSameOrSubPath, resolveOrderFilesDir, type DataRootPaths } from '../../storage/dataRoot.ts';
import { recordAuditEvent } from '../audit/auditService.ts';
import { getClientIp, sanitizeFolderSegment, type AuthenticatedRequest } from '../auth/authMiddleware.ts';
import { findOrderSummaryByIdOrNumber } from '../orders/orderService.ts';
import {
  STANDARD_STATION_FOLDERS,
  ensureOrderFoldersByOrderId,
  formatBytes,
  resolveLegacyOrderNumberDir,
  safeOrderFolderSegment,
} from './fileStorage.ts';


const MAX_MULTIPART_FILE_BYTES = 100 * 1024 * 1024;
const MULTIPART_UPLOAD_FIELDS = new Set([
  'orderId',
  'orderNumber',
  'stationId',
  'itemId',
  'folderKey',
  'uploadedBy',
]);

class MultipartUploadError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'MultipartUploadError';
    this.statusCode = statusCode;
  }
}

interface ParsedMultipartUpload {
  fields: Record<string, string>;
  tempFilePath: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
}

async function parseMultipartUpload(
  req: AuthenticatedRequest,
  tempUploadsDir: string,
): Promise<ParsedMultipartUpload> {
  const contentType = String(req.headers['content-type'] || '');
  if (!contentType.toLowerCase().startsWith('multipart/form-data;')) {
    throw new MultipartUploadError('Prześlij plik jako formularz multipart/form-data.', 415);
  }

  fs.mkdirSync(tempUploadsDir, { recursive: true });
  const tempFilePath = path.join(tempUploadsDir, `upload-${randomBytes(16).toString('hex')}.tmp`);

  return new Promise<ParsedMultipartUpload>((resolve, reject) => {
    let parser: ReturnType<typeof Busboy>;
    try {
      parser = Busboy({
        headers: req.headers,
        limits: {
          fileSize: MAX_MULTIPART_FILE_BYTES,
          files: 1,
          fields: MULTIPART_UPLOAD_FIELDS.size,
          parts: MULTIPART_UPLOAD_FIELDS.size + 1,
          fieldNameSize: 64,
          fieldSize: 2048,
        },
      });
    } catch (error) {
      reject(new MultipartUploadError(error instanceof Error ? error.message : 'Nieprawidłowy formularz multipart.'));
      return;
    }

    const fields: Record<string, string> = {};
    let fileReceived = false;
    let originalFileName = '';
    let mimeType = 'application/octet-stream';
    let writePromise: Promise<void> | null = null;
    let parserError: Error | null = null;
    let settled = false;

    const fail = (error: Error) => {
      parserError ??= error;
    };

    parser.on('field', (name, value, info) => {
      if (!MULTIPART_UPLOAD_FIELDS.has(name)) {
        fail(new MultipartUploadError(`Nieobsługiwane pole formularza: ${name}.`));
        return;
      }
      if (Object.prototype.hasOwnProperty.call(fields, name)) {
        fail(new MultipartUploadError(`Pole formularza ${name} zostało przesłane więcej niż raz.`));
        return;
      }
      if (info.valueTruncated || info.nameTruncated) {
        fail(new MultipartUploadError(`Pole formularza ${name} przekracza dozwolony rozmiar.`));
        return;
      }
      fields[name] = value;
    });

    parser.on('file', (fieldName, fileStream, info) => {
      if (fieldName !== 'file' || fileReceived) {
        fileStream.resume();
        fail(new MultipartUploadError('Formularz musi zawierać dokładnie jeden plik w polu „file”.'));
        return;
      }

      fileReceived = true;
      originalFileName = path.basename(String(info.filename || '')).trim();
      mimeType = String(info.mimeType || 'application/octet-stream');
      fileStream.on('limit', () => {
        fail(new MultipartUploadError('Plik przekracza limit 100 MB.', 413));
      });

      writePromise = pipeline(
        fileStream,
        fs.createWriteStream(tempFilePath, { flags: 'wx' }),
      ).catch((error: unknown) => {
        fail(error instanceof Error ? error : new Error(String(error)));
      });
    });

    parser.on('fieldsLimit', () => fail(new MultipartUploadError('Formularz zawiera zbyt wiele pól.')));
    parser.on('filesLimit', () => fail(new MultipartUploadError('Można przesłać tylko jeden plik.')));
    parser.on('partsLimit', () => fail(new MultipartUploadError('Formularz zawiera zbyt wiele części.')));
    parser.on('error', (error) => fail(error instanceof Error ? error : new Error(String(error))));

    parser.on('close', () => {
      void (async () => {
        try {
          if (writePromise) await writePromise;
          if (parserError) throw parserError;
          if (!fileReceived || !originalFileName) {
            throw new MultipartUploadError('Nie wybrano pliku do przesłania.');
          }
          const stat = fs.statSync(tempFilePath);
          if (!stat.isFile() || stat.size <= 0) {
            throw new MultipartUploadError('Przesłany plik jest pusty.');
          }
          if (settled) return;
          settled = true;
          resolve({
            fields,
            tempFilePath,
            originalFileName,
            mimeType,
            sizeBytes: stat.size,
          });
        } catch (error) {
          fs.rmSync(tempFilePath, { force: true });
          if (settled) return;
          settled = true;
          reject(error);
        }
      })();
    });

    req.once('aborted', () => {
      fail(new MultipartUploadError('Przesyłanie pliku zostało przerwane.'));
      if (!parser.destroyed) parser.destroy();
    });

    req.pipe(parser);
  });
}

async function calculateFileSha256(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const input = fs.createReadStream(filePath);
    input.on('data', (chunk: Buffer) => { hash.update(chunk); });
    input.once('error', reject);
    input.once('end', resolve);
  });
  return hash.digest('hex');
}

interface AttachmentRow {
  id: string;
  order_id: string;
  station_id: string | null;
  item_id: string | null;
  folder_key: string;
  file_name: string;
  file_type: string;
  size_bytes: string | number;
  size_formatted: string;
  disk_relative_path: string;
  sha256: string;
  uploaded_by: string;
  created_at: string;
}

export function registerFileRoutes(
  app: Express,
  deps: {
    getDb: () => SqlExecutor | null;
    getPaths: () => DataRootPaths | null;
    requireApiAuth: RequestHandler;
    requireCapability: (cap: keyof UserRoleProfile) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => unknown;
    requireFileFolderPermission: RequestHandler;
  },
): void {
  const requireDbAndPaths = (res: Response): { db: SqlExecutor; paths: DataRootPaths } | null => {
    const db = deps.getDb();
    const paths = deps.getPaths();
    if (!db || !paths) {
      res.status(503).json({ success: false, error: 'Baza danych lub zewnętrzny magazyn plików są niedostępne.' });
      return null;
    }
    return { db, paths };
  };

  // Protected static uploads inside external ENCO_FLOW_DATA_ROOT/files/orders
  app.use('/uploads', deps.requireApiAuth, deps.requireCapability('canDownload'), (req, res, next) => {
    const paths = deps.getPaths();
    if (!paths) {
      return res.status(503).json({ success: false, error: 'Magazyn plików jest niedostępny.' });
    }
    return express.static(paths.ordersFilesDir)(req, res, next);
  });

  app.get('/api/files/folders', deps.requireApiAuth, async (req, res) => {
    const ctx = requireDbAndPaths(res);
    if (!ctx) return;
    try {
      const orderIdParam = String(req.query.orderId || '').trim();
      const orderNumberParam = String(req.query.orderNumber || '').trim();
      if (!orderIdParam && !orderNumberParam) {
        return res.status(400).json({ success: false, error: 'Wymagane jest ID lub numer zlecenia' });
      }

      const order = await findOrderSummaryByIdOrNumber(ctx.db, {
        orderId: orderIdParam,
        orderNumber: orderNumberParam,
      });
      if (!order) {
        return res.status(404).json({ success: false, error: 'Nie znaleziono zlecenia' });
      }

      const safeOrderId = safeOrderFolderSegment(order.id);
      const orderDir = ensureOrderFoldersByOrderId(ctx.paths, order.id, order.orderNumber, order.projectName);
      const legacyDir = resolveLegacyOrderNumberDir(ctx.paths, order.orderNumber);

      const attRes = await ctx.db.query<AttachmentRow>(
        `SELECT id, order_id, station_id, item_id, folder_key, file_name, file_type,
                size_bytes, size_formatted, disk_relative_path, sha256, uploaded_by,
                created_at::text AS created_at
         FROM order_attachments
         WHERE order_id = $1`,
        [order.id],
      );
      const attMap = new Map<string, AttachmentRow>();
      for (const row of attRes.rows) {
        attMap.set(`${row.folder_key}::${row.file_name}`, row);
      }

      const folderMap = new Map<string, {
        folderKey: string;
        label: string;
        diskPath: string;
        files: Array<{
          id?: string;
          name: string;
          sizeBytes: number;
          formattedSize: string;
          mtime: string;
          uploadedAt: string;
          folderKey: string;
          diskPath: string;
          downloadUrl: string;
        }>;
        totalSizeBytes: number;
      }>();

      const scanDir = (baseDir: string, diskPrefix: string) => {
        if (!fs.existsSync(baseDir)) return;
        const entries = fs.readdirSync(baseDir, { withFileTypes: true });
        for (const item of entries) {
          if (!item.isDirectory()) continue;
          const folderKey = item.name;
          const subDirPath = path.join(baseDir, folderKey);
          const standardDef = STANDARD_STATION_FOLDERS.find((s) => s.key === folderKey);
          const existingFolder = folderMap.get(folderKey) ?? {
            folderKey,
            label: standardDef ? standardDef.label : folderKey.replace(/_/g, ' '),
            diskPath: `files/orders/${safeOrderId}/${folderKey}`,
            files: [],
            totalSizeBytes: 0,
          };

          const subFiles = fs.readdirSync(subDirPath, { withFileTypes: true });
          for (const f of subFiles) {
            if (!f.isFile() || f.name.startsWith('.')) continue;
            if (existingFolder.files.some((entry) => entry.name === f.name)) continue;
            const fullFPath = path.join(subDirPath, f.name);
            const stat = fs.statSync(fullFPath);
            const dbMeta = attMap.get(`${folderKey}::${f.name}`);
            existingFolder.totalSizeBytes += stat.size;
            existingFolder.files.push({
              id: dbMeta?.id,
              name: f.name,
              sizeBytes: stat.size,
              formattedSize: formatBytes(stat.size),
              mtime: stat.mtime.toISOString(),
              uploadedAt: (dbMeta?.created_at ? new Date(dbMeta.created_at).toISOString() : stat.mtime.toISOString()).split('T')[0],
              folderKey,
              diskPath: `${diskPrefix}/${folderKey}/${f.name}`,
              downloadUrl: dbMeta?.id
                ? `/api/files/download?id=${encodeURIComponent(dbMeta.id)}`
                : `/api/files/download?orderId=${encodeURIComponent(order.id)}&folderKey=${encodeURIComponent(
                    folderKey,
                  )}&fileName=${encodeURIComponent(f.name)}`,
            });
          }

          folderMap.set(folderKey, existingFolder);
        }
      };

      scanDir(orderDir, `files/orders/${safeOrderId}`);
      if (legacyDir && legacyDir !== orderDir && fs.existsSync(legacyDir)) {
        const legacySeg = path.basename(legacyDir);
        scanDir(legacyDir, `files/orders/${legacySeg}`);
      }

      const folders = Array.from(folderMap.values())
        .map((f) => ({
          ...f,
          filesCount: f.files.length,
          totalSizeFormatted: formatBytes(f.totalSizeBytes),
        }))
        .sort((a, b) => a.folderKey.localeCompare(b.folderKey));

      return res.json({
        success: true,
        orderId: order.id,
        orderNumber: order.orderNumber,
        rootDiskPath: `files/orders/${safeOrderId}/`,
        foldersCount: folders.length,
        totalFilesCount: folders.reduce((acc, f) => acc + f.filesCount, 0),
        folders,
      });
    } catch (err) {
      console.error('Error fetching order folders:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu struktury folderów' });
    }
  });

  app.post(
    '/api/files/upload',
    deps.requireApiAuth,
    deps.requireFileFolderPermission,
    async (req: AuthenticatedRequest, res) => {
      const ctx = requireDbAndPaths(res);
      if (!ctx) return;

      let tempFilePath: string | null = null;
      let targetFilePath: string | null = null;
      let targetFileCreated = false;
      let attachmentPersisted = false;

      try {
        const multipart = await parseMultipartUpload(req, ctx.paths.tempUploadsDir);
        tempFilePath = multipart.tempFilePath;
        const fields = multipart.fields;

        const orderId = String(fields.orderId || '').trim();
        const orderNumber = String(fields.orderNumber || '').trim();
        const stationIdParam = String(fields.stationId || '').trim();
        const itemIdParam = String(fields.itemId || '').trim();
        const requestedFolder = String(fields.folderKey || '').trim();
        const permissionFolder = String(req.query.folderKey || '').trim();

        if (!orderId && !orderNumber) {
          return res.status(400).json({ success: false, error: 'Wymagane jest ID lub numer zlecenia.' });
        }
        if (!requestedFolder || requestedFolder !== permissionFolder) {
          return res.status(400).json({ success: false, error: 'Nieprawidłowy folder docelowy.' });
        }

        const order = await findOrderSummaryByIdOrNumber(ctx.db, {
          orderId: orderId || undefined,
          orderNumber: orderNumber || undefined,
        });
        if (!order) {
          return res.status(404).json({ success: false, error: 'Nie znaleziono zlecenia.' });
        }

        const safeOrderId = safeOrderFolderSegment(order.id);
        const safeFolderKey = sanitizeFolderSegment(requestedFolder);
        const safeFileName = sanitizeFolderSegment(multipart.originalFileName);
        if (!safeFileName || safeFileName.length > 255) {
          return res.status(400).json({ success: false, error: 'Nieprawidłowa nazwa pliku.' });
        }

        const targetDir = resolveOrderFilesDir(ctx.paths, order.id, safeFolderKey);
        if (!isSameOrSubPath(ctx.paths.ordersFilesDir, targetDir) || targetDir === ctx.paths.ordersFilesDir) {
          return res.status(403).json({ success: false, error: 'Niedozwolony folder docelowy.' });
        }
        fs.mkdirSync(targetDir, { recursive: true });
        targetFilePath = path.resolve(targetDir, safeFileName);
        if (!isSameOrSubPath(targetDir, targetFilePath) || targetFilePath === targetDir) {
          return res.status(403).json({ success: false, error: 'Niedozwolona nazwa pliku.' });
        }
        if (fs.existsSync(targetFilePath)) {
          return res.status(409).json({ success: false, error: 'Plik o takiej nazwie już istnieje w tym folderze.' });
        }

        // Every optional relation must belong to this order. A supplied station and item
        // must also refer to the same station; silently dropping invalid IDs is unsafe.
        let validStationId: string | null = null;
        if (stationIdParam) {
          const stationResult = await ctx.db.query<{ id: string }>(
            'SELECT id FROM order_stations WHERE id = $1 AND order_id = $2 LIMIT 1',
            [stationIdParam, order.id],
          );
          if (!stationResult.rows[0]) {
            return res.status(400).json({ success: false, error: 'Wskazana stacja nie należy do tego zlecenia.' });
          }
          validStationId = stationResult.rows[0].id;
        }

        let validItemId: string | null = null;
        if (itemIdParam) {
          const itemResult = await ctx.db.query<{ id: string; station_id: string }>(
            'SELECT id, station_id FROM order_items WHERE id = $1 AND order_id = $2 LIMIT 1',
            [itemIdParam, order.id],
          );
          const item = itemResult.rows[0];
          if (!item) {
            return res.status(400).json({ success: false, error: 'Wskazany element nie należy do tego zlecenia.' });
          }
          if (validStationId && validStationId !== item.station_id) {
            return res.status(400).json({ success: false, error: 'Element i stacja załącznika nie są ze sobą powiązane.' });
          }
          validItemId = item.id;
          validStationId = item.station_id;
        }

        const sha256 = await calculateFileSha256(tempFilePath);
        const stat = fs.statSync(tempFilePath);
        const ext = safeFileName.split('.').pop()?.toLowerCase() || 'plik';
        const formattedSize = formatBytes(stat.size);
        const diskRelativePath = `files/orders/${safeOrderId}/${safeFolderKey}/${safeFileName}`;
        // The authenticated session is the source of the uploader identity, never form data.
        const uploaderName = req.authUser?.displayName || 'Użytkownik';
        const attachmentId = `att_${randomBytes(16).toString('hex')}`;

        fs.renameSync(tempFilePath, targetFilePath);
        targetFileCreated = true;
        tempFilePath = null;

        try {
          await ctx.db.transaction(async (tx) => {
            await tx.query(
              `INSERT INTO order_attachments (
                 id, order_id, station_id, item_id, folder_key, file_name, file_type,
                 size_bytes, size_formatted, disk_relative_path, sha256, uploaded_by
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
              [
                attachmentId,
                order.id,
                validStationId,
                validItemId,
                safeFolderKey,
                safeFileName,
                ext,
                stat.size,
                formattedSize,
                diskRelativePath,
                sha256,
                uploaderName,
              ],
            );

            await recordAuditEvent(tx, {
              actorUserId: req.authUser?.id ?? null,
              actorUsername: req.authUser?.username || 'system',
              actorDisplayName: uploaderName,
              actionType: 'FILE_UPLOADED',
              entityType: 'order_file',
              entityId: attachmentId,
              metadata: {
                orderId: order.id,
                orderNumber: order.orderNumber,
                folderKey: safeFolderKey,
                fileName: safeFileName,
                sizeBytes: stat.size,
                mimeType: multipart.mimeType,
              },
              ipAddress: getClientIp(req),
            });
          });
          attachmentPersisted = true;
        } catch (error) {
          fs.rmSync(targetFilePath, { force: true });
          throw error;
        }

        return res.status(201).json({
          success: true,
          attachment: {
            id: attachmentId,
            orderId: order.id,
            stationId: validStationId,
            itemId: validItemId,
            name: safeFileName,
            size: formattedSize,
            sizeBytes: stat.size,
            uploadedAt: new Date().toISOString().split('T')[0],
            fileType: ext,
            folderCategory: safeFolderKey,
            folderPath: `${safeOrderId}/${safeFolderKey}`,
            diskPath: diskRelativePath,
            sha256,
            url: `/api/files/download?id=${encodeURIComponent(attachmentId)}`,
            uploadedBy: uploaderName,
          },
          message: `Plik zapisany w zewnętrznym katalogu: ${diskRelativePath}`,
        });
      } catch (err) {
        console.error('Error saving file:', err);
        const statusCode = err instanceof MultipartUploadError ? err.statusCode : 500;
        const message = err instanceof Error ? err.message : 'Błąd zapisu pliku na serwerze.';
        return res.status(statusCode).json({ success: false, error: message });
      } finally {
        if (tempFilePath) fs.rmSync(tempFilePath, { force: true });
        if (targetFileCreated && targetFilePath && !attachmentPersisted && fs.existsSync(targetFilePath)) {
          fs.rmSync(targetFilePath, { force: true });
        }
      }
    },
  );

    app.get('/api/files/download', deps.requireApiAuth, deps.requireCapability('canDownload'), async (req, res) => {
    const ctx = requireDbAndPaths(res);
    if (!ctx) return;
    try {
      const attachmentId = String(req.query.id || '').trim();
      let resolvedFilePath: string | null = null;
      let downloadFileName = '';

      if (attachmentId) {
        const attRes = await ctx.db.query<AttachmentRow>(
          `SELECT id, order_id, folder_key, file_name, disk_relative_path
           FROM order_attachments
           WHERE id = $1 LIMIT 1`,
          [attachmentId],
        );
        const att = attRes.rows[0];
        if (!att) return res.status(404).send('Plik nie istnieje w bazie załączników.');
        downloadFileName = att.file_name;
        const candidateByRel = path.resolve(ctx.paths.dataRoot, att.disk_relative_path);
        const candidateById = path.resolve(
          resolveOrderFilesDir(ctx.paths, att.order_id, att.folder_key),
          sanitizeFolderSegment(att.file_name),
        );
        if (isSameOrSubPath(ctx.paths.ordersFilesDir, candidateByRel) && fs.existsSync(candidateByRel)) {
          resolvedFilePath = candidateByRel;
        } else if (isSameOrSubPath(ctx.paths.ordersFilesDir, candidateById) && fs.existsSync(candidateById)) {
          resolvedFilePath = candidateById;
        }
      } else {
        const orderIdParam = String(req.query.orderId || '').trim();
        const orderNumberParam = String(req.query.orderNumber || '').trim();
        const folderKey = sanitizeFolderSegment(String(req.query.folderKey || '13_Inne_i_Dodatkowe'));
        const fileName = sanitizeFolderSegment(String(req.query.fileName || ''));
        if ((!orderIdParam && !orderNumberParam) || !fileName) {
          return res.status(400).send('Nieprawidłowe zapytanie pliku.');
        }

        const order = await findOrderSummaryByIdOrNumber(ctx.db, {
          orderId: orderIdParam,
          orderNumber: orderNumberParam,
        });
        if (!order) return res.status(404).send('Nie znaleziono zlecenia.');

        downloadFileName = fileName;
        const primaryDir = resolveOrderFilesDir(ctx.paths, order.id, folderKey);
        const primaryFile = path.resolve(primaryDir, fileName);
        if (isSameOrSubPath(ctx.paths.ordersFilesDir, primaryFile) && fs.existsSync(primaryFile)) {
          resolvedFilePath = primaryFile;
        } else {
          const legacyDir = resolveLegacyOrderNumberDir(ctx.paths, order.orderNumber);
          if (legacyDir) {
            const legacyFile = path.resolve(legacyDir, folderKey, fileName);
            if (isSameOrSubPath(ctx.paths.ordersFilesDir, legacyFile) && fs.existsSync(legacyFile)) {
              resolvedFilePath = legacyFile;
            }
          }
        }
      }

      if (!resolvedFilePath || !fs.existsSync(resolvedFilePath)) {
        return res.status(404).send('Plik nie istnieje w repozytorium.');
      }

      const ext = downloadFileName.split('.').pop()?.toLowerCase();
      let contentType = 'application/octet-stream';
      if (ext === 'pdf') contentType = 'application/pdf';
      else if (ext === 'png') contentType = 'image/png';
      else if (ext === 'jpg' || ext === 'jpeg') contentType = 'image/jpeg';
      else if (ext === 'svg') contentType = 'image/svg+xml';
      else if (ext === 'txt') contentType = 'text/plain; charset=utf-8';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${downloadFileName}"`);
      return res.sendFile(resolvedFilePath);
    } catch (err) {
      console.error('Error downloading file:', err);
      return res.status(500).send('Błąd serwera podczas pobierania pliku.');
    }
  });

  app.delete(
    '/api/files',
    deps.requireApiAuth,
    deps.requireFileFolderPermission,
    async (req: AuthenticatedRequest, res) => {
      const ctx = requireDbAndPaths(res);
      if (!ctx) return;
      try {
        const attachmentId = String(req.query.attachmentId || req.body?.attachmentId || '').trim();
        const orderIdParam = String(req.query.orderId || req.body?.orderId || '').trim();
        const orderNumberParam = String(req.query.orderNumber || req.body?.orderNumber || '').trim();
        const folderKey = sanitizeFolderSegment(String(req.query.folderKey || req.body?.folderKey || '13_Inne_i_Dodatkowe'));
        const fileName = sanitizeFolderSegment(String(req.query.fileName || req.body?.fileName || ''));

        if (!attachmentId && ((!orderIdParam && !orderNumberParam) || !fileName)) {
          return res.status(400).json({ success: false, error: 'Wymagane parametry pliku' });
        }

        const order = await findOrderSummaryByIdOrNumber(ctx.db, {
          orderId: orderIdParam,
          orderNumber: orderNumberParam,
        });

        let targetOrderId = order?.id || '';
        let targetFolderKey = folderKey;
        let targetFileName = fileName;

        if (attachmentId) {
          const attRes = await ctx.db.query<AttachmentRow>(
            'SELECT id, order_id, folder_key, file_name, disk_relative_path FROM order_attachments WHERE id = $1 LIMIT 1',
            [attachmentId],
          );
          if (attRes.rows[0]) {
            targetOrderId = attRes.rows[0].order_id;
            targetFolderKey = attRes.rows[0].folder_key;
            targetFileName = attRes.rows[0].file_name;
          }
        }

        if (!targetOrderId) {
          return res.status(404).json({ success: false, error: 'Nie znaleziono zlecenia' });
        }

        const primaryFilePath = path.resolve(
          resolveOrderFilesDir(ctx.paths, targetOrderId, targetFolderKey),
          targetFileName,
        );
        if (isSameOrSubPath(ctx.paths.ordersFilesDir, primaryFilePath) && fs.existsSync(primaryFilePath)) {
          fs.unlinkSync(primaryFilePath);
        }

        if (order?.orderNumber) {
          const legacyDir = resolveLegacyOrderNumberDir(ctx.paths, order.orderNumber);
          if (legacyDir) {
            const legacyFilePath = path.resolve(legacyDir, targetFolderKey, targetFileName);
            if (isSameOrSubPath(ctx.paths.ordersFilesDir, legacyFilePath) && fs.existsSync(legacyFilePath)) {
              fs.unlinkSync(legacyFilePath);
            }
          }
        }

        if (attachmentId) {
          await ctx.db.query('DELETE FROM order_attachments WHERE id = $1 AND order_id = $2', [
            attachmentId,
            targetOrderId,
          ]);
        }
        if (targetFileName) {
          await ctx.db.query(
            'DELETE FROM order_attachments WHERE order_id = $1 AND folder_key = $2 AND file_name = $3',
            [targetOrderId, targetFolderKey, targetFileName],
          );
        }

        await recordAuditEvent(ctx.db, {
          actorUserId: req.authUser?.id ?? null,
          actorUsername: req.authUser?.username || 'system',
          actorDisplayName: req.authUser?.displayName || 'Użytkownik',
          actionType: 'FILE_DELETED',
          entityType: 'order_file',
          entityId: attachmentId || targetFileName,
          metadata: {
            orderId: targetOrderId,
            folderKey: targetFolderKey,
            fileName: targetFileName,
          },
          ipAddress: getClientIp(req),
        });

        return res.json({ success: true, message: 'Plik usunięty z dysku i bazy danych.' });
      } catch (err) {
        console.error('Error deleting file:', err);
        return res.status(500).json({ success: false, error: 'Błąd usuwania pliku' });
      }
    },
  );

  app.post('/api/files/create-folder', deps.requireApiAuth, deps.requireCapability('canDownload'), async (req, res) => {
    const ctx = requireDbAndPaths(res);
    if (!ctx) return;
    try {
      const { orderId, orderNumber, folderName } = req.body || {};
      if ((!orderId && !orderNumber) || !folderName) {
        return res.status(400).json({ success: false, error: 'Brak nazwy folderu lub zlecenia' });
      }
      const order = await findOrderSummaryByIdOrNumber(ctx.db, {
        orderId: typeof orderId === 'string' ? orderId : undefined,
        orderNumber: typeof orderNumber === 'string' ? orderNumber : undefined,
      });
      if (!order) {
        return res.status(404).json({ success: false, error: 'Nie znaleziono zlecenia' });
      }
      const safeOrderId = safeOrderFolderSegment(order.id);
      const safeFolder = sanitizeFolderSegment(String(folderName));
      const targetDir = resolveOrderFilesDir(ctx.paths, order.id, safeFolder);
      fs.mkdirSync(targetDir, { recursive: true });
      return res.json({
        success: true,
        orderId: order.id,
        folderKey: safeFolder,
        diskPath: `files/orders/${safeOrderId}/${safeFolder}`,
      });
    } catch (err) {
      console.error('Error creating folder:', err);
      return res.status(500).json({ success: false, error: 'Błąd tworzenia folderu' });
    }
  });
}
