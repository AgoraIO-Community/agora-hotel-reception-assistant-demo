import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbCache = new Map<string, DatabaseSync>();

/**
 * Resolve the active SQLite database path, allowing isolated override via SCENARIO_DB_PATH.
 */
export function resolveSandboxDbPath(): string {
  const configured = process.env.SCENARIO_DB_PATH?.trim();
  if (configured) {
    return configured === ':memory:' ? ':memory:' : path.resolve(configured);
  }
  return path.resolve(process.cwd(), '.scenario-data', '02-hotel-reception.sqlite');
}

/**
 * Return a cached DatabaseSync connection for the active SCENARIO_DB_PATH.
 */
export function getSandboxDb(): DatabaseSync {
  const dbPath = resolveSandboxDbPath();
  const existing = dbCache.get(dbPath);
  if (existing) {
    return existing;
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  dbCache.set(dbPath, db);
  return db;
}

/**
 * Close and remove a cached connection (useful for deterministic test teardown).
 */
export function closeSandboxDb(targetPath?: string): void {
  const resolved = targetPath
    ? targetPath === ':memory:'
      ? ':memory:'
      : path.resolve(targetPath)
    : resolveSandboxDbPath();
  const db = dbCache.get(resolved);
  if (db) {
    db.close();
    dbCache.delete(resolved);
  }
}

/**
 * Execute work inside a SQLite BEGIN IMMEDIATE write transaction.
 */
export function withImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if the transaction is already inactive.
    }
    throw error;
  }
}

/**
 * Generate a short uppercase sandbox reference ID with the given prefix.
 */
export function createSandboxId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}
