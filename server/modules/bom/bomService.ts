import { randomBytes } from 'node:crypto';
import type { AuthUser } from '../../../shared/types/auth.ts';
import type { OrderRecord, OrderStationRecord } from '../../../shared/types/station.ts';
import {
  BomRuleValidationError,
  calculateBom,
  validateBomManualException,
  validateBomRuleSet,
  type BomCalculationResult,
  type BomDiff,
  type BomLine,
  type BomManualException,
  type BomRuleSet,
} from '../../../shared/domain/bomEngine.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';

export class BomServiceError extends Error {
  readonly statusCode: number;
  readonly payload: Record<string, unknown>;

  constructor(statusCode: number, message: string, payload: Record<string, unknown> = {}) {
    super(message);
    this.name = 'BomServiceError';
    this.statusCode = statusCode;
    this.payload = payload;
  }
}

interface BomRuleSetRow {
  id: string;
  version: number | string;
  title: string;
  source_description: string;
  status: BomRuleSet['status'];
  rules: unknown;
  created_at: string;
  created_by_name: string;
  published_at: string | null;
  published_by_name: string;
}

interface BomExceptionRow {
  id: string;
  order_id: string;
  station_id: string;
  action: 'ADD' | 'EXCLUDE';
  target_line_id: string;
  line: unknown;
  reason: string;
  active: boolean;
  created_by_name: string;
  created_at: string;
}

interface BomCalculationRow {
  id: string;
  order_id: string;
  station_id: string;
  rule_set_id: string;
  rule_set_version: number | string;
  input_snapshot: unknown;
  lines: unknown;
  manual_exceptions: unknown;
  diff: unknown;
  calculated_by_name: string;
  created_at: string;
}

export interface BomRuleSetInput {
  title: string;
  sourceDescription?: string;
  rules: unknown[];
}

export interface BomRuleSetSummary {
  id: string;
  version: number;
  title: string;
  sourceDescription: string;
  status: BomRuleSet['status'];
  ruleCount: number;
  enabledRuleCount: number;
  createdAt: string;
  createdBy: string;
  publishedAt?: string;
  publishedBy?: string;
}

export interface BomCalculationHistoryEntry {
  id: string;
  orderId: string;
  stationId: string;
  ruleSetId: string;
  ruleSetVersion: number;
  lineCount: number;
  activeLineCount: number;
  calculatedBy: string;
  createdAt: string;
  diff: BomDiff;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value === undefined || value === null ? fallback : value as T;
}

function mapRuleSet(row: BomRuleSetRow): BomRuleSet {
  return {
    id: row.id,
    version: Number(row.version),
    title: row.title,
    sourceDescription: row.source_description,
    status: row.status,
    rules: parseJson(row.rules, []),
    createdAt: new Date(row.created_at).toISOString(),
    createdBy: row.created_by_name,
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : undefined,
    publishedBy: row.published_by_name || undefined,
  };
}

function mapException(row: BomExceptionRow): BomManualException {
  return {
    id: row.id,
    action: row.action,
    targetLineId: row.target_line_id || undefined,
    line: row.line ? parseJson(row.line, undefined) : undefined,
    reason: row.reason,
  };
}

function mapCalculation(row: BomCalculationRow): BomCalculationResult {
  const snapshot = parseJson<any>(row.input_snapshot, {});
  return {
    orderId: row.order_id,
    orderNumber: String(snapshot.orderNumber || ''),
    stationId: row.station_id,
    stationCode: String(snapshot.stationCode || ''),
    ruleSetId: row.rule_set_id,
    ruleSetVersion: Number(row.rule_set_version),
    inputSnapshot: snapshot.inputSnapshot || {
      sectionsAN: {},
      items: [],
      stationType: '',
      stationSize: '',
    },
    lines: parseJson<BomLine[]>(row.lines, []),
    manualExceptions: parseJson<BomManualException[]>(row.manual_exceptions, []),
    diff: parseJson<BomDiff>(row.diff, { added: [], removed: [], changed: [] }),
  };
}

const RULE_SET_COLUMNS = `SELECT
  id, version, title, source_description, status, rules,
  created_at::text AS created_at, created_by_name,
  published_at::text AS published_at, published_by_name
 FROM bom_rule_sets`;

async function requireActiveRuleSet(db: SqlClient): Promise<BomRuleSet> {
  const result = await db.query<BomRuleSetRow>(
    `${RULE_SET_COLUMNS} WHERE status = 'ACTIVE' ORDER BY version DESC LIMIT 1`,
  );
  if (!result.rows[0]) {
    throw new BomServiceError(
      409,
      'Nie opublikowano jeszcze reguł BOM. Dział Techniczny musi utworzyć i opublikować pierwszą zatwierdzoną wersję.',
      { code: 'BOM_RULE_SET_NOT_PUBLISHED' },
    );
  }
  return mapRuleSet(result.rows[0]);
}

async function listActiveExceptions(
  db: SqlClient,
  orderId: string,
  stationId: string,
): Promise<BomManualException[]> {
  const result = await db.query<BomExceptionRow>(
    `SELECT id, order_id, station_id, action, target_line_id, line, reason,
            active, created_by_name, created_at::text AS created_at
     FROM bom_manual_exceptions
     WHERE order_id = $1 AND station_id = $2 AND active = TRUE
     ORDER BY created_at ASC, id ASC`,
    [orderId, stationId],
  );
  return result.rows.map(mapException);
}

async function latestCalculation(
  db: SqlClient,
  orderId: string,
  stationId: string,
): Promise<BomCalculationRow | null> {
  const result = await db.query<BomCalculationRow>(
    `SELECT id, order_id, station_id, rule_set_id, rule_set_version,
            input_snapshot, lines, manual_exceptions, diff,
            calculated_by_name, created_at::text AS created_at
     FROM bom_calculations
     WHERE order_id = $1 AND station_id = $2
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [orderId, stationId],
  );
  return result.rows[0] ?? null;
}

function ensureStationBelongsToOrder(order: OrderRecord, stationId: string): OrderStationRecord {
  const station = order.stations?.find((entry) => entry.id === stationId && entry.orderId === order.id);
  if (!station) throw new BomServiceError(404, 'Nie znaleziono stacji w podanym zleceniu.');
  return station;
}

export async function listBomRuleSets(db: SqlClient): Promise<BomRuleSetSummary[]> {
  const result = await db.query<BomRuleSetRow>(
    `${RULE_SET_COLUMNS} ORDER BY version DESC LIMIT 100`,
  );
  return result.rows.map((row) => {
    const ruleSet = mapRuleSet(row);
    return {
      id: ruleSet.id,
      version: ruleSet.version,
      title: ruleSet.title,
      sourceDescription: ruleSet.sourceDescription,
      status: ruleSet.status,
      ruleCount: ruleSet.rules.length,
      enabledRuleCount: ruleSet.rules.filter((rule) => rule.enabled).length,
      createdAt: ruleSet.createdAt || '',
      createdBy: ruleSet.createdBy || '',
      publishedAt: ruleSet.publishedAt,
      publishedBy: ruleSet.publishedBy,
    };
  });
}

export async function getActiveBomRuleSet(db: SqlClient): Promise<BomRuleSet | null> {
  const result = await db.query<BomRuleSetRow>(
    `${RULE_SET_COLUMNS} WHERE status = 'ACTIVE' ORDER BY version DESC LIMIT 1`,
  );
  return result.rows[0] ? mapRuleSet(result.rows[0]) : null;
}

export async function createBomRuleSetDraft(
  db: SqlExecutor,
  input: BomRuleSetInput,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<BomRuleSet> {
  let normalized: ReturnType<typeof validateBomRuleSet>;
  try {
    normalized = validateBomRuleSet(input);
  } catch (error) {
    if (error instanceof BomRuleValidationError) {
      throw new BomServiceError(400, error.message);
    }
    throw error;
  }

  return db.transaction(async (tx) => {
    const counterResult = await tx.query<{ last_version: number | string }>(
      'SELECT last_version FROM bom_rule_version_counter WHERE id = 1 FOR UPDATE',
    );
    if (!counterResult.rows[0]) {
      throw new BomServiceError(500, 'Brakuje licznika wersji reguł BOM. Sprawdź migracje bazy.');
    }
    const version = Number(counterResult.rows[0].last_version) + 1;
    const id = `bom_rules_${String(version).padStart(4, '0')}`;
    await tx.query(
      'UPDATE bom_rule_version_counter SET last_version = $1 WHERE id = 1',
      [version],
    );
    const inserted = await tx.query<BomRuleSetRow>(
      `INSERT INTO bom_rule_sets (
         id, version, title, source_description, status, rules,
         created_by_user_id, created_by_name
       ) VALUES ($1, $2, $3, $4, 'DRAFT', $5::jsonb, $6, $7)
       RETURNING id, version, title, source_description, status, rules,
         created_at::text AS created_at, created_by_name,
         published_at::text AS published_at, published_by_name`,
      [
        id,
        version,
        normalized.title,
        normalized.sourceDescription,
        JSON.stringify(normalized.rules),
        actor.id,
        actor.displayName || actor.username,
      ],
    );
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'BOM_RULE_SET_DRAFT_CREATED',
      entityType: 'bom_rule_set',
      entityId: id,
      afterState: { version, title: normalized.title, ruleCount: normalized.rules.length },
      ipAddress,
    });
    return mapRuleSet(inserted.rows[0]);
  });
}

export async function publishBomRuleSet(
  db: SqlExecutor,
  ruleSetId: string,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<BomRuleSet> {
  return db.transaction(async (tx) => {
    const result = await tx.query<BomRuleSetRow>(
      `${RULE_SET_COLUMNS} WHERE id = $1 FOR UPDATE`,
      [ruleSetId],
    );
    const draft = result.rows[0];
    if (!draft) throw new BomServiceError(404, 'Nie znaleziono zestawu reguł BOM.');
    if (draft.status !== 'DRAFT') {
      throw new BomServiceError(409, 'Można opublikować wyłącznie wersję w statusie DRAFT.');
    }

    const previous = await tx.query<{ id: string; version: number | string }>(
      `SELECT id, version FROM bom_rule_sets WHERE status = 'ACTIVE' FOR UPDATE`,
    );
    await tx.query(
      `UPDATE bom_rule_sets
       SET status = 'SUPERSEDED'
       WHERE status = 'ACTIVE'`,
    );
    const published = await tx.query<BomRuleSetRow>(
      `UPDATE bom_rule_sets
       SET status = 'ACTIVE', published_by_user_id = $1, published_by_name = $2, published_at = NOW()
       WHERE id = $3
       RETURNING id, version, title, source_description, status, rules,
         created_at::text AS created_at, created_by_name,
         published_at::text AS published_at, published_by_name`,
      [actor.id, actor.displayName || actor.username, ruleSetId],
    );
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'BOM_RULE_SET_PUBLISHED',
      entityType: 'bom_rule_set',
      entityId: ruleSetId,
      beforeState: { previousActive: previous.rows[0] ?? null },
      afterState: {
        id: ruleSetId,
        version: Number(published.rows[0].version),
        title: published.rows[0].title,
      },
      ipAddress,
    });
    return mapRuleSet(published.rows[0]);
  });
}

export async function listBomManualExceptions(
  db: SqlClient,
  orderId: string,
  stationId: string,
): Promise<BomManualException[]> {
  const station = await db.query<{ id: string }>(
    'SELECT id FROM order_stations WHERE id = $1 AND order_id = $2 LIMIT 1',
    [stationId, orderId],
  );
  if (!station.rows[0]) throw new BomServiceError(404, 'Nie znaleziono stacji w podanym zleceniu.');
  return listActiveExceptions(db, orderId, stationId);
}

export async function createBomManualException(
  db: SqlExecutor,
  orderId: string,
  stationId: string,
  input: unknown,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<BomManualException> {
  const id = `bom_exc_${randomBytes(12).toString('hex')}`;
  let normalized: BomManualException;
  try {
    normalized = validateBomManualException({ ...(input as object), id });
  } catch (error) {
    if (error instanceof BomRuleValidationError) throw new BomServiceError(400, error.message);
    throw error;
  }

  return db.transaction(async (tx) => {
    const station = await tx.query<{ id: string }>(
      'SELECT id FROM order_stations WHERE id = $1 AND order_id = $2 LIMIT 1',
      [stationId, orderId],
    );
    if (!station.rows[0]) throw new BomServiceError(404, 'Nie znaleziono stacji w podanym zleceniu.');

    await tx.query(
      `INSERT INTO bom_manual_exceptions (
         id, order_id, station_id, action, target_line_id, line, reason,
         created_by_user_id, created_by_name
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
      [
        normalized.id,
        orderId,
        stationId,
        normalized.action,
        normalized.targetLineId || '',
        normalized.line ? JSON.stringify(normalized.line) : null,
        normalized.reason,
        actor.id,
        actor.displayName || actor.username,
      ],
    );
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'BOM_MANUAL_EXCEPTION_CREATED',
      entityType: 'bom_manual_exception',
      entityId: id,
      afterState: normalized as unknown as Record<string, unknown>,
      metadata: { orderId, stationId },
      ipAddress,
    });
    return normalized;
  });
}

export async function deactivateBomManualException(
  db: SqlExecutor,
  orderId: string,
  stationId: string,
  exceptionId: string,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const current = await tx.query<BomExceptionRow>(
      `SELECT id, order_id, station_id, action, target_line_id, line, reason,
              active, created_by_name, created_at::text AS created_at
       FROM bom_manual_exceptions
       WHERE id = $1 AND order_id = $2 AND station_id = $3 AND active = TRUE
       FOR UPDATE`,
      [exceptionId, orderId, stationId],
    );
    if (!current.rows[0]) return false;
    await tx.query(
      'UPDATE bom_manual_exceptions SET active = FALSE, updated_at = NOW() WHERE id = $1',
      [exceptionId],
    );
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'BOM_MANUAL_EXCEPTION_DEACTIVATED',
      entityType: 'bom_manual_exception',
      entityId: exceptionId,
      beforeState: mapException(current.rows[0]) as unknown as Record<string, unknown>,
      afterState: { active: false },
      metadata: { orderId, stationId },
      ipAddress,
    });
    return true;
  });
}

async function buildCalculation(
  db: SqlClient,
  order: OrderRecord,
  station: OrderStationRecord,
): Promise<{ result: BomCalculationResult; ruleSet: BomRuleSet }> {
  const ruleSet = await requireActiveRuleSet(db);
  const exceptions = await listActiveExceptions(db, order.id, station.id);
  const previous = await latestCalculation(db, order.id, station.id);
  const previousLines = previous ? parseJson<BomLine[]>(previous.lines, []) : [];
  try {
    const result = calculateBom(ruleSet, order, station, exceptions, previousLines);
    return { result, ruleSet };
  } catch (error) {
    if (error instanceof BomRuleValidationError) throw new BomServiceError(400, error.message);
    throw error;
  }
}

export async function previewBom(
  db: SqlClient,
  order: OrderRecord,
  stationId: string,
): Promise<{ result: BomCalculationResult; ruleSet: BomRuleSet }> {
  const station = ensureStationBelongsToOrder(order, stationId);
  return buildCalculation(db, order, station);
}

export async function calculateAndSaveBom(
  db: SqlExecutor,
  order: OrderRecord,
  stationId: string,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<{ calculationId: string; createdAt: string; result: BomCalculationResult }> {
  const station = ensureStationBelongsToOrder(order, stationId);
  return db.transaction(async (tx) => {
    const { result, ruleSet } = await buildCalculation(tx, order, station);
    const id = `bom_calc_${randomBytes(12).toString('hex')}`;
    const now = new Date().toISOString();
    await tx.query(
      `INSERT INTO bom_calculations (
         id, order_id, station_id, rule_set_id, rule_set_version, input_snapshot,
         lines, manual_exceptions, diff, calculated_by_user_id, calculated_by_name
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11)`,
      [
        id,
        order.id,
        station.id,
        ruleSet.id,
        ruleSet.version,
        JSON.stringify({
          orderNumber: order.orderNumber,
          stationCode: station.stationCode,
          inputSnapshot: result.inputSnapshot,
        }),
        JSON.stringify(result.lines),
        JSON.stringify(result.manualExceptions),
        JSON.stringify(result.diff),
        actor.id,
        actor.displayName || actor.username,
      ],
    );
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'BOM_CALCULATED',
      entityType: 'bom_calculation',
      entityId: id,
      afterState: {
        orderId: order.id,
        stationId: station.id,
        ruleSetId: ruleSet.id,
        ruleSetVersion: ruleSet.version,
        totalLines: result.lines.length,
        activeLines: result.lines.filter((line) => !line.isExcluded).length,
      },
      ipAddress,
    });
    return { calculationId: id, createdAt: now, result };
  });
}

export async function listBomCalculationHistory(
  db: SqlClient,
  orderId: string,
  stationId: string,
  limit = 50,
): Promise<BomCalculationHistoryEntry[]> {
  const station = await db.query<{ id: string }>(
    'SELECT id FROM order_stations WHERE id = $1 AND order_id = $2 LIMIT 1',
    [stationId, orderId],
  );
  if (!station.rows[0]) throw new BomServiceError(404, 'Nie znaleziono stacji w podanym zleceniu.');
  const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 50)));
  const result = await db.query<BomCalculationRow>(
    `SELECT id, order_id, station_id, rule_set_id, rule_set_version,
            input_snapshot, lines, manual_exceptions, diff, calculated_by_name,
            created_at::text AS created_at
     FROM bom_calculations
     WHERE order_id = $1 AND station_id = $2
     ORDER BY created_at DESC, id DESC
     LIMIT $3`,
    [orderId, stationId, safeLimit],
  );
  return result.rows.map((row) => {
    const lines = parseJson<BomLine[]>(row.lines, []);
    const diff = parseJson<BomDiff>(row.diff, { added: [], removed: [], changed: [] });
    return {
      id: row.id,
      orderId: row.order_id,
      stationId: row.station_id,
      ruleSetId: row.rule_set_id,
      ruleSetVersion: Number(row.rule_set_version),
      lineCount: lines.length,
      activeLineCount: lines.filter((line) => !line.isExcluded).length,
      calculatedBy: row.calculated_by_name,
      createdAt: new Date(row.created_at).toISOString(),
      diff,
    };
  });
}

export async function getBomCalculation(
  db: SqlClient,
  orderId: string,
  stationId: string,
  calculationId: string,
): Promise<BomCalculationResult | null> {
  const result = await db.query<BomCalculationRow>(
    `SELECT id, order_id, station_id, rule_set_id, rule_set_version,
            input_snapshot, lines, manual_exceptions, diff, calculated_by_name,
            created_at::text AS created_at
     FROM bom_calculations
     WHERE id = $1 AND order_id = $2 AND station_id = $3
     LIMIT 1`,
    [calculationId, orderId, stationId],
  );
  return result.rows[0] ? mapCalculation(result.rows[0]) : null;
}
