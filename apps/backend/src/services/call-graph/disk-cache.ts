import fs from 'node:fs';
import path from 'node:path';
import type { FactsCache, FileFacts } from './types';

const MAX_ENTRIES = 20_000;

/** JSON file cache keyed by content hash. Any read or write failure is ignored: the cache only saves time. */
export class DiskFactsCache implements FactsCache {
  private entries = new Map<string, FileFacts>();
  private used = new Set<string>();

  constructor(private readonly file: string) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: number; entries?: Record<string, FileFacts> };
      if (parsed.version === 1 && parsed.entries) this.entries = new Map(Object.entries(parsed.entries));
    } catch { /* missing or corrupt: start empty */ }
  }

  get(key: string) {
    const facts = this.entries.get(key);
    if (facts) this.used.add(key);
    return facts;
  }

  set(key: string, facts: FileFacts) { this.entries.set(key, facts); this.used.add(key); }

  /** Writes only entries this run touched, so deleted and changed files do not accumulate. */
  save() {
    try {
      const entries = Object.fromEntries([...this.used].slice(0, MAX_ENTRIES).map(key => [key, this.entries.get(key)!]));
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ version: 1, entries }));
      fs.renameSync(temp, this.file);
    } catch { /* read-only checkout: skip */ }
  }
}
