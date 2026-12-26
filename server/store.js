import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Small JSON files on disk, so a restart of the PC or server loses nothing. */
export class Store {
  constructor(dir) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
  }

  read(name, fallback) {
    try {
      return JSON.parse(readFileSync(join(this.dir, `${name}.json`), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable data/${name}.json: ${error.message}`);
      return fallback;
    }
  }

  write(name, value) {
    const file = join(this.dir, `${name}.json`);
    const text = JSON.stringify(value);
    try {
      writeFileSync(`${file}.tmp`, text);
      renameSync(`${file}.tmp`, file);
    } catch {
      // Windows virus scanners can briefly hold the file, which blocks the rename.
      writeFileSync(file, text);
    }
  }
}

/** Same interface without touching the disk, for tests and demo mode. */
export class MemoryStore {
  data = new Map();
  read(name, fallback) {
    return this.data.has(name) ? JSON.parse(this.data.get(name)) : fallback;
  }
  write(name, value) {
    this.data.set(name, JSON.stringify(value));
  }
}
