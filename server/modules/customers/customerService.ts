import fs from 'fs';
import { randomBytes } from 'node:crypto';
import type { CustomerContactRecord, CustomerRecord } from '../../../shared/types/station.ts';
import type { AuthUser } from '../../../shared/types/auth.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';

interface CustomerRow {
  id: string;
  name: string;
  nip: string;
  address: string;
}

interface CustomerContactRow {
  id: string;
  customer_id: string;
  name: string;
  position: string;
  email: string;
  phone: string;
}

function normalizeContacts(rawContacts: unknown): CustomerContactRecord[] {
  if (!Array.isArray(rawContacts)) return [];
  const seen = new Set<string>();
  const result: CustomerContactRecord[] = [];
  for (const raw of rawContacts) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const name = String(entry.name || '').trim();
    if (!name) continue;
    const id = String(entry.id || `cnt_${randomBytes(6).toString('hex')}`).trim();
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      name,
      position: String(entry.position || '').trim(),
      email: String(entry.email || '').trim(),
      phone: String(entry.phone || '').trim(),
    });
  }
  return result;
}

async function fetchCustomerRows(db: SqlClient): Promise<CustomerRecord[]> {
  const customersRes = await db.query<CustomerRow>(
    `SELECT id, name, nip, address
     FROM customers
     ORDER BY LOWER(name) ASC, name ASC`,
  );
  if (customersRes.rows.length === 0) return [];

  const contactsRes = await db.query<CustomerContactRow>(
    `SELECT id, customer_id, name, position, email, phone
     FROM customer_contacts
     ORDER BY created_at ASC, LOWER(name) ASC`,
  );

  const contactsByCustomer = new Map<string, CustomerContactRecord[]>();
  for (const row of contactsRes.rows) {
    const list = contactsByCustomer.get(row.customer_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      position: row.position || '',
      email: row.email || '',
      phone: row.phone || '',
    });
    contactsByCustomer.set(row.customer_id, list);
  }

  return customersRes.rows.map((row) => ({
    id: row.id,
    name: row.name,
    nip: row.nip || '',
    address: row.address || '',
    contacts: contactsByCustomer.get(row.id) ?? [],
  }));
}

export async function listCustomers(db: SqlClient): Promise<CustomerRecord[]> {
  return fetchCustomerRows(db);
}

export async function importLegacyCustomersIfEmpty(
  db: SqlExecutor,
  legacyCustomersPath: string,
): Promise<number> {
  const countRes = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM customers');
  if (Number(countRes.rows[0]?.count || 0) > 0) {
    return 0;
  }
  if (!fs.existsSync(legacyCustomersPath)) {
    return 0;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(legacyCustomersPath, 'utf-8'));
  } catch {
    return 0;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return 0;
  }

  return db.transaction(async (tx) => {
    const again = await tx.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM customers');
    if (Number(again.rows[0]?.count || 0) > 0) return 0;

    let imported = 0;
    for (const raw of parsed) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as Record<string, unknown>;
      const id = String(entry.id || '').trim();
      const name = String(entry.name || '').trim();
      if (!id || !name) continue;
      await tx.query(
        `INSERT INTO customers (id, name, nip, address)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING`,
        [id, name, String(entry.nip || '').trim(), String(entry.address || '').trim()],
      );
      const contacts = normalizeContacts(entry.contacts);
      for (const contact of contacts) {
        await tx.query(
          `INSERT INTO customer_contacts (id, customer_id, name, position, email, phone)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [contact.id, id, contact.name, contact.position || '', contact.email || '', contact.phone || ''],
        );
      }
      imported += 1;
    }
    return imported;
  });
}

export async function upsertCustomer(
  db: SqlExecutor,
  incoming: CustomerRecord,
  actor?: AuthUser,
  ipAddress?: string,
): Promise<CustomerRecord[]> {
  const id = String(incoming.id || '').trim();
  const name = String(incoming.name || '').trim();
  if (!id || !name) {
    throw new Error('Wymagane jest ID i nazwa firmy');
  }
  const incomingContacts = normalizeContacts(incoming.contacts);

  await db.transaction(async (tx) => {
    const existingRes = await tx.query<CustomerRow>(
      'SELECT id, name, nip, address FROM customers WHERE id = $1',
      [id],
    );
    const exists = existingRes.rows.length > 0;

    if (!exists) {
      await tx.query(
        `INSERT INTO customers (id, name, nip, address)
         VALUES ($1, $2, $3, $4)`,
        [id, name, String(incoming.nip || '').trim(), String(incoming.address || '').trim()],
      );
      for (const contact of incomingContacts) {
        await tx.query(
          `INSERT INTO customer_contacts (id, customer_id, name, position, email, phone)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET
             customer_id = EXCLUDED.customer_id,
             name = EXCLUDED.name,
             position = EXCLUDED.position,
             email = EXCLUDED.email,
             phone = EXCLUDED.phone,
             updated_at = NOW()`,
          [contact.id, id, contact.name, contact.position || '', contact.email || '', contact.phone || ''],
        );
      }
    } else {
      await tx.query(
        `UPDATE customers
         SET name = $2, nip = $3, address = $4, updated_at = NOW()
         WHERE id = $1`,
        [
          id,
          name,
          incoming.nip !== undefined ? String(incoming.nip || '').trim() : existingRes.rows[0].nip,
          incoming.address !== undefined ? String(incoming.address || '').trim() : existingRes.rows[0].address,
        ],
      );
      // Merge incoming contacts without erasing other existing contacts on quick add
      for (const contact of incomingContacts) {
        await tx.query(
          `INSERT INTO customer_contacts (id, customer_id, name, position, email, phone)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             position = EXCLUDED.position,
             email = EXCLUDED.email,
             phone = EXCLUDED.phone,
             updated_at = NOW()`,
          [contact.id, id, contact.name, contact.position || '', contact.email || '', contact.phone || ''],
        );
      }
    }

    if (actor) {
      await recordAuditEvent(tx, {
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        actionType: 'CUSTOMER_SAVED',
        entityType: 'customer',
        entityId: id,
        metadata: { name, mergedContacts: incomingContacts.length },
        ipAddress: ipAddress ?? null,
      });
    }
  });

  return fetchCustomerRows(db);
}

export async function updateCustomer(
  db: SqlExecutor,
  customerId: string,
  incoming: CustomerRecord,
  actor?: AuthUser,
  ipAddress?: string,
): Promise<CustomerRecord[] | null> {
  const id = String(customerId || '').trim();
  const name = String(incoming.name || '').trim();
  if (!id || String(incoming.id || '') !== id || !name) {
    throw new Error('Nieprawidłowe dane firmy');
  }
  const nextContacts = normalizeContacts(incoming.contacts);

  const updated = await db.transaction(async (tx) => {
    const existingRes = await tx.query<CustomerRow>(
      'SELECT id, name, nip, address FROM customers WHERE id = $1',
      [id],
    );
    if (existingRes.rows.length === 0) return false;

    await tx.query(
      `UPDATE customers
       SET name = $2, nip = $3, address = $4, updated_at = NOW()
       WHERE id = $1`,
      [id, name, String(incoming.nip || '').trim(), String(incoming.address || '').trim()],
    );

    const existingContacts = await tx.query<{ id: string }>(
      'SELECT id FROM customer_contacts WHERE customer_id = $1',
      [id],
    );
    const keepIds = new Set(nextContacts.map((c) => c.id));
    for (const oldRow of existingContacts.rows) {
      if (!keepIds.has(oldRow.id)) {
        await tx.query('DELETE FROM customer_contacts WHERE id = $1 AND customer_id = $2', [oldRow.id, id]);
      }
    }
    for (const contact of nextContacts) {
      await tx.query(
        `INSERT INTO customer_contacts (id, customer_id, name, position, email, phone)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           position = EXCLUDED.position,
           email = EXCLUDED.email,
           phone = EXCLUDED.phone,
           updated_at = NOW()`,
        [contact.id, id, contact.name, contact.position || '', contact.email || '', contact.phone || ''],
      );
    }

    if (actor) {
      await recordAuditEvent(tx, {
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        actionType: 'CUSTOMER_UPDATED',
        entityType: 'customer',
        entityId: id,
        metadata: { name, contactsCount: nextContacts.length },
        ipAddress: ipAddress ?? null,
      });
    }
    return true;
  });

  if (!updated) return null;
  return fetchCustomerRows(db);
}

export async function deleteCustomer(
  db: SqlExecutor,
  customerId: string,
  actor?: AuthUser,
  ipAddress?: string,
): Promise<CustomerRecord[] | null> {
  const id = String(customerId || '').trim();
  const deleted = await db.transaction(async (tx) => {
    const res = await tx.query<{ id: string; name: string }>(
      'DELETE FROM customers WHERE id = $1 RETURNING id, name',
      [id],
    );
    if (res.rows.length === 0) return false;
    if (actor) {
      await recordAuditEvent(tx, {
        actorUserId: actor.id,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        actionType: 'CUSTOMER_DELETED',
        entityType: 'customer',
        entityId: id,
        metadata: { name: res.rows[0].name },
        ipAddress: ipAddress ?? null,
      });
    }
    return true;
  });

  if (!deleted) return null;
  return fetchCustomerRows(db);
}
