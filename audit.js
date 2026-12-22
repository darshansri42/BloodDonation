import { createHash } from 'node:crypto';

// Hash-chained, append-only event log. Each entry commits to the previous hash,
// so any edit or deletion makes verify() fail. Stores metadata only; message bodies are
// kept separately under envelope encryption (see README).
export class AuditLog {
  #entries = [];

  record(event) {
    const prev = this.#entries.at(-1)?.hash ?? 'GENESIS';
    const body = { ...event, seq: this.#entries.length + 1, at: new Date().toISOString(), prev };
    const entry = { ...body, hash: digest(body) };
    this.#entries.push(entry);
    return entry;
  }

  all() {
    return [...this.#entries];
  }

  verify() {
    let prev = 'GENESIS';
    for (const { hash, ...body } of this.#entries) {
      if (body.prev !== prev || digest(body) !== hash) return false;
      prev = hash;
    }
    return true;
  }
}

function digest(body) {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}
