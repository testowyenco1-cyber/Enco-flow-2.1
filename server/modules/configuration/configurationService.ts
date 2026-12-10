import type { AuthUser } from '../../../shared/types/auth.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';

export interface ConfigurationLoadResult<T> {
  value: T;
  source: 'database' | 'legacy_file' | 'default';
  imported: boolean;
}

interface ConfigurationRow<T = unknown> {
  value: T;
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT');
}

function cloneJson<T>(value: T): T {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new Error('Wartość konfiguracji nie może zostać zapisana jako JSON.');
  if (serialized.length > 2_000_000) throw new Error('Konfiguracja przekracza dozwolony rozmiar 2 MB.');
  return JSON.parse(serialized) as T;
}

/**
 * PostgreSQL is the source of truth. When a key is first requested, import its
 * legacy JSON file once, or initialize it from the supplied default. The
 * original file is deliberately never changed or deleted.
 */
export async function loadConfiguration<T>(
  db: SqlExecutor,
  configKey: string,
  legacyFilePath: string,
  fallback: T,
): Promise<ConfigurationLoadResult<T>> {
  if (!configKey.trim() || configKey.length > 160) {
    throw new Error('Nieprawidłowy klucz konfiguracji aplikacji.');
  }

  return db.transaction(async (tx) => {
    const current = await tx.query<ConfigurationRow<T>>(
      'SELECT value FROM app_configurations WHERE config_key = $1 LIMIT 1',
      [configKey],
    );
    if (current.rows[0]) {
      return { value: current.rows[0].value, source: 'database', imported: false };
    }

    const fs = await import('node:fs/promises');
    let value: T;
    let source: 'legacy_file' | 'default' = 'default';
    try {
      const fileContent = await fs.readFile(legacyFilePath, 'utf8');
      try {
        value = cloneJson(JSON.parse(fileContent) as T);
        source = 'legacy_file';
      } catch {
        throw new Error(`Nie można zaimportować konfiguracji „${configKey}”: plik legacy zawiera nieprawidłowy JSON.`);
      }
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      value = cloneJson(fallback);
    }

    const inserted = await tx.query<{ config_key: string }>(
      `INSERT INTO app_configurations (config_key, value)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (config_key) DO NOTHING
       RETURNING config_key`,
      [configKey, JSON.stringify(value)],
    );
    const persisted = await tx.query<ConfigurationRow<T>>(
      'SELECT value FROM app_configurations WHERE config_key = $1 LIMIT 1',
      [configKey],
    );
    if (!persisted.rows[0]) throw new Error(`Nie udało się zainicjalizować konfiguracji „${configKey}”.`);

    const wasImportedHere = inserted.rows.length > 0;
    if (wasImportedHere) {
      await recordAuditEvent(tx, {
        actorUsername: 'system',
        actorDisplayName: 'Migracja konfiguracji ENCO Flow',
        actionType: 'APP_CONFIGURATION_INITIALIZED',
        entityType: 'application_configuration',
        entityId: configKey,
        afterState: { source, initialized: true },
      });
    }
    return {
      value: persisted.rows[0].value,
      source: wasImportedHere ? source : 'database',
      imported: wasImportedHere,
    };
  });
}

export async function saveConfiguration<T>(
  db: SqlExecutor,
  configKey: string,
  value: T,
  actor: AuthUser,
  ipAddress: string | null,
  actionType = 'APP_CONFIGURATION_UPDATED',
): Promise<T> {
  if (!configKey.trim() || configKey.length > 160) {
    throw new Error('Nieprawidłowy klucz konfiguracji aplikacji.');
  }
  const normalized = cloneJson(value);

  return db.transaction(async (tx) => {
    const current = await tx.query<ConfigurationRow>(
      'SELECT value FROM app_configurations WHERE config_key = $1 FOR UPDATE',
      [configKey],
    );
    await tx.query(
      `INSERT INTO app_configurations (config_key, value, updated_by_user_id)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (config_key) DO UPDATE
       SET value = EXCLUDED.value,
           updated_by_user_id = EXCLUDED.updated_by_user_id,
           updated_at = NOW()`,
      [configKey, JSON.stringify(normalized), actor.id],
    );
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType,
      entityType: 'application_configuration',
      entityId: configKey,
      beforeState: current.rows[0] ? { value: current.rows[0].value } : null,
      afterState: { value: normalized },
      metadata: { configKey },
      ipAddress,
    });
    return normalized;
  });
}
