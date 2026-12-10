import fs from 'fs';
import { createHash, randomBytes } from 'node:crypto';
import { ALLOWED_AUTH_DEPARTMENTS, type AuthDepartmentId, type AuthUser } from '../../../shared/types/auth.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';
import { makePasswordRecord, passwordMatches, PASSWORD_ALGO, performDummyPasswordWork } from './passwordService.ts';

export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 8;
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export class AuthDomainError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code = 'AUTH_ERROR') {
    super(message);
    this.name = 'AuthDomainError';
    this.status = status;
    this.code = code;
  }
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_salt: string;
  password_hash: string;
  is_admin: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
}

interface DepartmentRow {
  user_id: string;
  department_id: string;
}

interface LegacyUserFileEntry {
  id?: unknown;
  username?: unknown;
  displayName?: unknown;
  departments?: unknown;
  isAdmin?: unknown;
  active?: unknown;
  passwordSalt?: unknown;
  passwordHash?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function normalizeUsername(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isValidUsername(username: string): boolean {
  return /^[a-z0-9._-]{3,40}$/.test(username);
}

export function normalizeDepartments(value: unknown): AuthDepartmentId[] | null {
  if (!Array.isArray(value)) return null;
  const result: AuthDepartmentId[] = [];
  for (const department of value) {
    if (typeof department !== 'string' || !ALLOWED_AUTH_DEPARTMENTS.includes(department as AuthDepartmentId)) {
      return null;
    }
    if (!result.includes(department as AuthDepartmentId)) {
      result.push(department as AuthDepartmentId);
    }
  }
  return result;
}

function mapUserRow(row: UserRow, departments: AuthDepartmentId[]): AuthUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    departments: row.is_admin ? [] : departments,
    isAdmin: Boolean(row.is_admin),
    active: Boolean(row.active),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

async function fetchDepartmentsMap(db: SqlClient, userIds?: string[]): Promise<Map<string, AuthDepartmentId[]>> {
  const map = new Map<string, AuthDepartmentId[]>();
  const res =
    userIds && userIds.length > 0
      ? await db.query<DepartmentRow>(
          `SELECT user_id, department_id FROM user_departments WHERE user_id = ANY($1::text[]) ORDER BY department_id`,
          [userIds],
        )
      : await db.query<DepartmentRow>(`SELECT user_id, department_id FROM user_departments ORDER BY department_id`);

  for (const row of res.rows) {
    if (!ALLOWED_AUTH_DEPARTMENTS.includes(row.department_id as AuthDepartmentId)) continue;
    const list = map.get(row.user_id) ?? [];
    list.push(row.department_id as AuthDepartmentId);
    map.set(row.user_id, list);
  }
  return map;
}

async function loadUserRecordById(db: SqlClient, userId: string): Promise<{ row: UserRow; user: AuthUser } | null> {
  const res = await db.query<UserRow>(
    `SELECT id, username, display_name, password_salt, password_hash, is_admin, active,
            created_at::text AS created_at, updated_at::text AS updated_at
     FROM users WHERE id = $1`,
    [userId],
  );
  if (res.rows.length === 0) return null;
  const deptMap = await fetchDepartmentsMap(db, [userId]);
  const row = res.rows[0];
  return {
    row,
    user: mapUserRow(row, deptMap.get(row.id) ?? []),
  };
}

async function loadUserRecordByUsername(db: SqlClient, username: string): Promise<{ row: UserRow; user: AuthUser } | null> {
  const res = await db.query<UserRow>(
    `SELECT id, username, display_name, password_salt, password_hash, is_admin, active,
            created_at::text AS created_at, updated_at::text AS updated_at
     FROM users WHERE username = $1`,
    [username],
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  const deptMap = await fetchDepartmentsMap(db, [row.id]);
  return {
    row,
    user: mapUserRow(row, deptMap.get(row.id) ?? []),
  };
}

async function createSessionInTx(
  tx: SqlClient,
  userId: string,
  ipAddress: string | null,
  userAgent: string | null,
): Promise<{ rawToken: string; expiresAt: string }> {
  const rawToken = randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const sessionId = `ses_${randomBytes(12).toString('hex')}`;
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  await tx.query(
    `INSERT INTO user_sessions (id, token_hash, user_id, created_at, expires_at, last_seen_at, ip_address, user_agent)
     VALUES ($1, $2, $3, NOW(), $4::timestamptz, NOW(), $5, $6)`,
    [sessionId, tokenHash, userId, expiresAt, ipAddress, userAgent],
  );
  return { rawToken, expiresAt };
}

export async function getBootstrapStatus(db: SqlClient): Promise<{ needsSetup: boolean }> {
  const res = await db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users`);
  return { needsSetup: Number(res.rows[0]?.count || 0) === 0 };
}

export async function bootstrapAdmin(
  db: SqlExecutor,
  input: { username: unknown; displayName: unknown; password: unknown },
  ctx: { ipAddress: string | null; userAgent: string | null },
): Promise<{ user: AuthUser; sessionToken: string; expiresAt: string }> {
  const username = normalizeUsername(input.username);
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';

  if (!isValidUsername(username)) {
    throw new AuthDomainError(400, 'Login może zawierać małe litery, cyfry, kropkę, myślnik i podkreślenie (3–40 znaków).');
  }
  if (displayName.length < 2 || displayName.length > 100) {
    throw new AuthDomainError(400, 'Podaj poprawną nazwę administratora.');
  }
  if (password.length < 10 || password.length > 200) {
    throw new AuthDomainError(400, 'Hasło administratora musi mieć od 10 do 200 znaków.');
  }

  return db.transaction(async (tx) => {
    const countRes = await tx.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users`);
    if (Number(countRes.rows[0]?.count || 0) !== 0) {
      throw new AuthDomainError(409, 'Konto administratora jest już skonfigurowane. Odśwież stronę i zaloguj się.');
    }

    const userId = `usr_${randomBytes(12).toString('hex')}`;
    const pwd = makePasswordRecord(password);

    const insertRes = await tx.query<UserRow>(
      `INSERT INTO users (id, username, display_name, password_salt, password_hash, password_algo, is_admin, active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE, NOW(), NOW())
       RETURNING id, username, display_name, password_salt, password_hash, is_admin, active,
                 created_at::text AS created_at, updated_at::text AS updated_at`,
      [userId, username, displayName, pwd.passwordSalt, pwd.passwordHash, pwd.passwordAlgo],
    );

    const user = mapUserRow(insertRes.rows[0], []);
    const session = await createSessionInTx(tx, user.id, ctx.ipAddress, ctx.userAgent);

    await recordAuditEvent(tx, {
      actorUserId: user.id,
      actorUsername: user.username,
      actorDisplayName: user.displayName,
      actionType: 'AUTH_BOOTSTRAP_ADMIN',
      entityType: 'user',
      entityId: user.id,
      afterState: { username: user.username, displayName: user.displayName, isAdmin: true },
      ipAddress: ctx.ipAddress,
    });

    return { user, sessionToken: session.rawToken, expiresAt: session.expiresAt };
  });
}

/**
 * Jednorazowy, jawny import kont ze starszego users.json wyłącznie przy FIRST_RUN
 * i pustej tabeli users. Nigdy nie zapisuje z powrotem do users.json (brak dual-write).
 */
export async function importLegacyUsersIfEmptyOnFirstRun(
  db: SqlExecutor,
  legacyUsersFilePath: string,
): Promise<number> {
  if (!legacyUsersFilePath || !fs.existsSync(legacyUsersFilePath)) return 0;

  const rawText = fs.readFileSync(legacyUsersFilePath, 'utf-8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return 0;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return 0;

  return db.transaction(async (tx) => {
    const countRes = await tx.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users`);
    if (Number(countRes.rows[0]?.count || 0) !== 0) {
      return 0;
    }

    let imported = 0;
    const seenUsernames = new Set<string>();

    for (const item of parsed as LegacyUserFileEntry[]) {
      const username = normalizeUsername(item?.username);
      const displayName = typeof item?.displayName === 'string' ? item.displayName.trim() : '';
      const passwordSalt = typeof item?.passwordSalt === 'string' ? item.passwordSalt : '';
      const passwordHash = typeof item?.passwordHash === 'string' ? item.passwordHash : '';
      const isAdmin = item?.isAdmin === true;
      const active = item?.active !== false;
      const userId =
        typeof item?.id === 'string' && item.id.trim()
          ? item.id.trim()
          : `usr_${randomBytes(12).toString('hex')}`;

      if (!isValidUsername(username) || seenUsernames.has(username) || !displayName || !passwordSalt || !passwordHash) {
        continue;
      }
      seenUsernames.add(username);

      const departments = normalizeDepartments(Array.isArray(item?.departments) ? item.departments : []) ?? [];
      const createdAt =
        typeof item?.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
          ? item.createdAt
          : new Date().toISOString();
      const updatedAt =
        typeof item?.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
          ? item.updatedAt
          : createdAt;

      await tx.query(
        `INSERT INTO users (id, username, display_name, password_salt, password_hash, password_algo, is_admin, active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz)`,
        [userId, username, displayName, passwordSalt, passwordHash, PASSWORD_ALGO, isAdmin, active, createdAt, updatedAt],
      );

      if (!isAdmin) {
        for (const dept of departments) {
          await tx.query(
            `INSERT INTO user_departments (user_id, department_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [userId, dept],
          );
        }
      }
      imported += 1;
    }

    if (imported > 0) {
      await recordAuditEvent(tx, {
        actorUserId: null,
        actorUsername: 'system',
        actorDisplayName: 'ENCO Flow Migration',
        actionType: 'LEGACY_USERS_IMPORTED',
        entityType: 'system',
        entityId: 'users',
        afterState: { importedCount: imported },
        metadata: { sourceFile: legacyUsersFilePath, mode: 'one_time_pg_import_no_dual_write' },
      });
    }

    return imported;
  });
}

export async function login(
  db: SqlExecutor,
  input: { username: unknown; password: unknown },
  ctx: { ipAddress: string | null; userAgent: string | null },
): Promise<{ user: AuthUser; sessionToken: string; expiresAt: string }> {
  const username = normalizeUsername(input.username);
  const password = typeof input.password === 'string' ? input.password : '';
  const attemptKey = `${ctx.ipAddress || 'unknown'}:${username}`;

  const attemptRes = await db.query<{
    attempt_count: number;
    reset_at: string;
    locked_until: string | null;
  }>(
    `SELECT attempt_count, reset_at::text AS reset_at, locked_until::text AS locked_until
     FROM login_attempts WHERE attempt_key = $1`,
    [attemptKey],
  );

  const nowMs = Date.now();
  const prior = attemptRes.rows[0];
  if (prior) {
    const lockedUntilMs = prior.locked_until ? Date.parse(String(prior.locked_until)) : 0;
    const resetAtMs = Date.parse(String(prior.reset_at));
    if ((Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) || (Number.isFinite(resetAtMs) && resetAtMs > nowMs && Number(prior.attempt_count) >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS)) {
      throw new AuthDomainError(429, 'Zbyt wiele nieudanych prób logowania. Spróbuj ponownie za 15 minut.', 'RATE_LIMITED');
    }
  }

  if (!username || !password || password.length > 200) {
    throw new AuthDomainError(400, 'Wprowadź login i hasło.');
  }

  const found = await loadUserRecordByUsername(db, username);
  const matched = found
    ? passwordMatches(found.row.password_salt, found.row.password_hash, password)
    : (performDummyPasswordWork(password), false);

  if (!found || !found.user.active || !matched) {
    const priorActive = prior && Date.parse(String(prior.reset_at)) > nowMs;
    const nextCount = priorActive ? Number(prior.attempt_count) + 1 : 1;
    const nextResetAt = priorActive
      ? new Date(Date.parse(String(prior.reset_at))).toISOString()
      : new Date(nowMs + LOGIN_RATE_LIMIT_WINDOW_MS).toISOString();
    const lockedUntil =
      nextCount >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS
        ? new Date(nowMs + LOGIN_RATE_LIMIT_WINDOW_MS).toISOString()
        : null;

    await db.query(
      `INSERT INTO login_attempts (attempt_key, username, ip_address, attempt_count, first_attempt_at, reset_at, locked_until)
       VALUES ($1, $2, $3, $4, NOW(), $5::timestamptz, $6::timestamptz)
       ON CONFLICT (attempt_key) DO UPDATE SET
         attempt_count = EXCLUDED.attempt_count,
         reset_at = EXCLUDED.reset_at,
         locked_until = EXCLUDED.locked_until`,
      [attemptKey, username, ctx.ipAddress, nextCount, nextResetAt, lockedUntil],
    );

    await recordAuditEvent(db, {
      actorUserId: found?.user.id ?? null,
      actorUsername: username || 'unknown',
      actorDisplayName: found?.user.displayName ?? (username || 'Nieznany użytkownik'),
      actionType: 'AUTH_LOGIN_FAILED',
      entityType: 'session',
      entityId: username,
      metadata: {
        reason: !found ? 'UNKNOWN_USER' : !found.user.active ? 'INACTIVE_USER' : 'INVALID_PASSWORD',
        attemptCount: nextCount,
      },
      ipAddress: ctx.ipAddress,
    });

    throw new AuthDomainError(401, 'Nieprawidłowy login lub hasło.', 'INVALID_CREDENTIALS');
  }

  return db.transaction(async (tx) => {
    await tx.query(`DELETE FROM login_attempts WHERE attempt_key = $1`, [attemptKey]);
    await tx.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [found.user.id]);
    const session = await createSessionInTx(tx, found.user.id, ctx.ipAddress, ctx.userAgent);

    await recordAuditEvent(tx, {
      actorUserId: found.user.id,
      actorUsername: found.user.username,
      actorDisplayName: found.user.displayName,
      actionType: 'AUTH_LOGIN_SUCCESS',
      entityType: 'session',
      entityId: found.user.id,
      metadata: { isAdmin: found.user.isAdmin, departments: found.user.departments },
      ipAddress: ctx.ipAddress,
    });

    return {
      user: found.user,
      sessionToken: session.rawToken,
      expiresAt: session.expiresAt,
    };
  });
}

export async function getSessionUser(db: SqlClient, rawToken: string | null, touchActivity = true): Promise<AuthUser | null> {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const res = await db.query<{ user_id: string }>(
    `SELECT s.user_id
     FROM user_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > NOW()
       AND u.active = TRUE
     LIMIT 1`,
    [tokenHash],
  );
  if (res.rows.length === 0) return null;

  const userId = res.rows[0].user_id;
  if (touchActivity) {
    await db
      .query(`UPDATE user_sessions SET last_seen_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`, [tokenHash])
      .catch(() => undefined);
  }
  const found = await loadUserRecordById(db, userId);
  return found && found.user.active ? found.user : null;
}

export async function logout(db: SqlClient, rawToken: string | null, ipAddress: string | null): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  const res = await db.query<{ user_id: string }>(
    `UPDATE user_sessions
     SET revoked_at = NOW()
     WHERE token_hash = $1 AND revoked_at IS NULL
     RETURNING user_id`,
    [tokenHash],
  );
  const userId = res.rows[0]?.user_id;
  if (userId) {
    const found = await loadUserRecordById(db, userId);
    await recordAuditEvent(db, {
      actorUserId: userId,
      actorUsername: found?.user.username ?? userId,
      actorDisplayName: found?.user.displayName ?? userId,
      actionType: 'AUTH_LOGOUT',
      entityType: 'session',
      entityId: userId,
      ipAddress,
    });
  }
}

export async function listUsers(db: SqlClient): Promise<AuthUser[]> {
  const res = await db.query<UserRow>(
    `SELECT id, username, display_name, password_salt, password_hash, is_admin, active,
            created_at::text AS created_at, updated_at::text AS updated_at
     FROM users`,
  );
  const deptMap = await fetchDepartmentsMap(db);
  return res.rows
    .map((row) => mapUserRow(row, deptMap.get(row.id) ?? []))
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'pl'));
}

export async function listActiveTaskAssignees(db: SqlClient): Promise<
  Array<{
    id: string;
    username: string;
    displayName: string;
    departments: AuthDepartmentId[];
    isAdmin: boolean;
  }>
> {
  const users = await listUsers(db);
  return users
    .filter((u) => u.active)
    .map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      departments: u.departments,
      isAdmin: u.isAdmin,
    }));
}

export async function createUser(
  db: SqlExecutor,
  actor: AuthUser,
  input: { username: unknown; displayName: unknown; password: unknown; departments: unknown; isAdmin: unknown },
  ipAddress: string | null,
): Promise<AuthUser> {
  const username = normalizeUsername(input.username);
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  const departments = normalizeDepartments(input.departments);
  const isAdmin = input.isAdmin === true;

  if (!isValidUsername(username)) {
    throw new AuthDomainError(400, 'Login musi mieć 3–40 znaków i może zawierać litery, cyfry, kropkę, myślnik lub podkreślenie.');
  }
  if (displayName.length < 2 || displayName.length > 100) {
    throw new AuthDomainError(400, 'Podaj poprawną nazwę użytkownika.');
  }
  if (password.length < 10 || password.length > 200) {
    throw new AuthDomainError(400, 'Hasło początkowe musi mieć od 10 do 200 znaków.');
  }
  if (!departments) {
    throw new AuthDomainError(400, 'Wybrano nieprawidłowy dział.');
  }

  return db.transaction(async (tx) => {
    const existing = await tx.query<{ id: string }>(`SELECT id FROM users WHERE username = $1`, [username]);
    if (existing.rows.length > 0) {
      throw new AuthDomainError(409, 'Taki login jest już zajęty.');
    }

    const userId = `usr_${randomBytes(12).toString('hex')}`;
    const pwd = makePasswordRecord(password);
    const assignedDepts = isAdmin ? [] : departments;

    const insertRes = await tx.query<UserRow>(
      `INSERT INTO users (id, username, display_name, password_salt, password_hash, password_algo, is_admin, active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, NOW(), NOW())
       RETURNING id, username, display_name, password_salt, password_hash, is_admin, active,
                 created_at::text AS created_at, updated_at::text AS updated_at`,
      [userId, username, displayName, pwd.passwordSalt, pwd.passwordHash, pwd.passwordAlgo, isAdmin],
    );

    for (const dept of assignedDepts) {
      await tx.query(
        `INSERT INTO user_departments (user_id, department_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [userId, dept],
      );
    }

    const created = mapUserRow(insertRes.rows[0], assignedDepts);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'USER_CREATED',
      entityType: 'user',
      entityId: created.id,
      afterState: {
        username: created.username,
        displayName: created.displayName,
        departments: created.departments,
        isAdmin: created.isAdmin,
        active: created.active,
      },
      ipAddress,
    });

    return created;
  });
}

export async function updateUser(
  db: SqlExecutor,
  actor: AuthUser,
  userId: string,
  input: { displayName?: unknown; departments?: unknown; isAdmin?: unknown; active?: unknown },
  ipAddress: string | null,
): Promise<AuthUser> {
  return db.transaction(async (tx) => {
    const existingRecord = await loadUserRecordById(tx, userId);
    if (!existingRecord) {
      throw new AuthDomainError(404, 'Nie znaleziono konta użytkownika.');
    }
    const original = existingRecord.user;

    const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : original.displayName;
    const departments = input.departments === undefined ? original.departments : normalizeDepartments(input.departments);
    const isAdmin = typeof input.isAdmin === 'boolean' ? input.isAdmin : original.isAdmin;
    const active = typeof input.active === 'boolean' ? input.active : original.active;

    if (displayName.length < 2 || displayName.length > 100) {
      throw new AuthDomainError(400, 'Podaj poprawną nazwę użytkownika.');
    }
    if (!departments) {
      throw new AuthDomainError(400, 'Wybrano nieprawidłowy dział.');
    }
    if (original.id === actor.id && (!isAdmin || !active)) {
      throw new AuthDomainError(400, 'Nie możesz odebrać sobie uprawnień administratora ani dezaktywować własnego konta.');
    }

    if (original.active && original.isAdmin && (!active || !isAdmin)) {
      const adminCountRes = await tx.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM users WHERE active = TRUE AND is_admin = TRUE`,
      );
      if (Number(adminCountRes.rows[0]?.count || 0) <= 1) {
        throw new AuthDomainError(400, 'System musi mieć co najmniej jednego aktywnego administratora.');
      }
    }

    const assignedDepts = isAdmin ? [] : departments;
    const updateRes = await tx.query<UserRow>(
      `UPDATE users
       SET display_name = $1, is_admin = $2, active = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING id, username, display_name, password_salt, password_hash, is_admin, active,
                 created_at::text AS created_at, updated_at::text AS updated_at`,
      [displayName, isAdmin, active, userId],
    );

    await tx.query(`DELETE FROM user_departments WHERE user_id = $1`, [userId]);
    for (const dept of assignedDepts) {
      await tx.query(
        `INSERT INTO user_departments (user_id, department_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [userId, dept],
      );
    }

    if (!active || (original.isAdmin && !isAdmin)) {
      await tx.query(
        `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
    }

    const updated = mapUserRow(updateRes.rows[0], assignedDepts);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'USER_UPDATED',
      entityType: 'user',
      entityId: updated.id,
      beforeState: {
        displayName: original.displayName,
        departments: original.departments,
        isAdmin: original.isAdmin,
        active: original.active,
      },
      afterState: {
        displayName: updated.displayName,
        departments: updated.departments,
        isAdmin: updated.isAdmin,
        active: updated.active,
      },
      ipAddress,
    });

    return updated;
  });
}

export async function resetPassword(
  db: SqlExecutor,
  actor: AuthUser,
  userId: string,
  newPassword: unknown,
  ipAddress: string | null,
): Promise<void> {
  const password = typeof newPassword === 'string' ? newPassword : '';
  if (password.length < 10 || password.length > 200) {
    throw new AuthDomainError(400, 'Nowe hasło musi mieć od 10 do 200 znaków.');
  }

  await db.transaction(async (tx) => {
    const existingRecord = await loadUserRecordById(tx, userId);
    if (!existingRecord) {
      throw new AuthDomainError(404, 'Nie znaleziono konta użytkownika.');
    }

    const pwd = makePasswordRecord(password);
    await tx.query(
      `UPDATE users
       SET password_salt = $1, password_hash = $2, password_algo = $3, updated_at = NOW()
       WHERE id = $4`,
      [pwd.passwordSalt, pwd.passwordHash, pwd.passwordAlgo, userId],
    );
    await tx.query(
      `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );

    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'USER_PASSWORD_RESET',
      entityType: 'user',
      entityId: existingRecord.user.id,
      metadata: { targetUsername: existingRecord.user.username, sessionsRevoked: true },
      ipAddress,
    });
  });
}
