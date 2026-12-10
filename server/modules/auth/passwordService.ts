import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const PASSWORD_ALGO = 'scrypt-node-default-64';

export interface PasswordRecord {
  passwordSalt: string;
  passwordHash: string;
  passwordAlgo: string;
}

/**
 * Zachowuje dokładne parametry scryptSync(password, salt, 64) z ENCO Flow 2.0/2.1,
 * aby istniejące konta z users.json były w pełni zgodne bez wymuszania resetu haseł.
 */
export function makePasswordRecord(password: string): PasswordRecord {
  const passwordSalt = randomBytes(16).toString('hex');
  const passwordHash = scryptSync(password, passwordSalt, 64).toString('hex');
  return {
    passwordSalt,
    passwordHash,
    passwordAlgo: PASSWORD_ALGO,
  };
}

export function passwordMatches(passwordSalt: string, expectedHashHex: string, password: string): boolean {
  if (!passwordSalt || !expectedHashHex) {
    performDummyPasswordWork(password);
    return false;
  }
  const expected = Buffer.from(expectedHashHex, 'hex');
  const actual = Buffer.from(scryptSync(password, passwordSalt, 64).toString('hex'), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function performDummyPasswordWork(password: string): void {
  scryptSync(password || 'dummy', randomBytes(16).toString('hex'), 64);
}
