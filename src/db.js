const Database = require('better-sqlite3');
const path = require('path');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'gateway.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS idempotency_keys (
      idem_key TEXT PRIMARY KEY,
          scope TEXT NOT NULL,
              request_hash TEXT NOT NULL,
                  response_status INTEGER NOT NULL,
                      response_body TEXT NOT NULL,
                          created_at TEXT NOT NULL
                            );
                              CREATE TABLE IF NOT EXISTS processed_provider_events (
                                  event_id TEXT PRIMARY KEY,
                                      charge_id TEXT NOT NULL,
                                          outcome TEXT NOT NULL,
                                              created_at TEXT NOT NULL
                                                );
                                                  CREATE TABLE IF NOT EXISTS charges (
                                                      id TEXT PRIMARY KEY,
                                                          amount_cents INTEGER NOT NULL,
                                                              method TEXT NOT NULL,
                                                                  status TEXT NOT NULL,
                                                                      provider_status TEXT NOT NULL DEFAULT 'pending',
                                                                          buyer_name TEXT NOT NULL,
                                                                              buyer_email TEXT NOT NULL,
                                                                                  buyer_cpf TEXT NOT NULL,
                                                                                      pix_code TEXT,
                                                                                          created_at TEXT NOT NULL,
                                                                                              updated_at TEXT NOT NULL
                                                                                                );
                                                                                                  CREATE TABLE IF NOT EXISTS withdrawals (
                                                                                                      id TEXT PRIMARY KEY,
                                                                                                          idem_key TEXT NOT NULL UNIQUE,
                                                                                                              amount_cents INTEGER NOT NULL,
                                                                                                                  status TEXT NOT NULL,
                                                                                                                      provider_status TEXT NOT NULL DEFAULT 'processing',
                                                                                                                          created_at TEXT NOT NULL,
                                                                                                                              updated_at TEXT NOT NULL
                                                                                                                                );
                                                                                                                                `);

                                                                                                                                db.exec(`
                                                                                                                                      CREATE TABLE IF NOT EXISTS ledger_entries (
                                                                                                                                          id INTEGER PRIMARY KEY AUTOINCREMENT,
                                                                                                                                              charge_id TEXT,
                                                                                                                                                  withdrawal_id TEXT,
                                                                                                                                                      entry_type TEXT NOT NULL,
                                                                                                                                                          amount_cents INTEGER NOT NULL,
                                                                                                                                                              available_now INTEGER NOT NULL DEFAULT 1,
                                                                                                                                                                  description TEXT NOT NULL,
                                                                                                                                                                      created_at TEXT NOT NULL
                                                                                                                                                                        );
                                                                                                                                                                          CREATE TABLE IF NOT EXISTS webhook_attempts (
                                                                                                                                                                              id INTEGER PRIMARY KEY AUTOINCREMENT,
                                                                                                                                                                                  event_id TEXT NOT NULL,
                                                                                                                                                                                      charge_id TEXT NOT NULL,
                                                                                                                                                                                          attempt_number INTEGER NOT NULL,
                                                                                                                                                                                              url TEXT NOT NULL,
                                                                                                                                                                                                  payload TEXT NOT NULL,
                                                                                                                                                                                                      signature TEXT NOT NULL,
                                                                                                                                                                                                          status_code INTEGER,
                                                                                                                                                                                                              response_body TEXT,
                                                                                                                                                                                                                  outcome TEXT NOT NULL,
                                                                                                                                                                                                                      created_at TEXT NOT NULL
                                                                                                                                                                                                                        );
                                                                                                                                                                                                                          CREATE TABLE IF NOT EXISTS timeline_events (
                                                                                                                                                                                                                              id INTEGER PRIMARY KEY AUTOINCREMENT,
                                                                                                                                                                                                                                  entity_type TEXT NOT NULL,
                                                                                                                                                                                                                                      entity_id TEXT NOT NULL,
                                                                                                                                                                                                                                          event_type TEXT NOT NULL,
                                                                                                                                                                                                                                              details TEXT NOT NULL,
                                                                                                                                                                                                                                                  created_at TEXT NOT NULL
                                                                                                                                                                                                                                                    );
                                                                                                                                                                                                                                                    `);

                                                                                                                                                                                                                                                    function registrarEvento(entityType, entityId, eventType, details) {
                                                                                                                                                                                                                                                      db.prepare(
                                                                                                                                                                                                                                                          `INSERT INTO timeline_events (entity_type, entity_id, event_type, details, created_at) VALUES (?, ?, ?, ?, ?)`
                                                                                                                                                                                                                                                            ).run(entityType, entityId, eventType, JSON.stringify(details), new Date().toISOString());
                                                                                                                                                                                                                                                            }

                                                                                                                                                                                                                                                            module.exports = { db, registrarEvento };
                                                                                                                                                                                                                                                            