/** Same interface as the BrowserStore in web/storage.js, for the tests. */
export class MemoryStore {
  data = new Map();
  read(name, fallback) {
    return this.data.has(name) ? JSON.parse(this.data.get(name)) : fallback;
  }
  write(name, value) {
    this.data.set(name, JSON.stringify(value));
  }
}
