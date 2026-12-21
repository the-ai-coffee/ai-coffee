// In-memory stand-in for a Netlify Blobs store: the calls the quiz and
// GameDay APIs use, including conditional writes (onlyIfNew / onlyIfMatch).
export function memoryStore() {
  const data = new Map(); // key -> { raw, etag }
  let version = 0;
  const parse = (raw, type) => (type === "json" ? JSON.parse(raw) : raw);
  return {
    data,
    async get(key, { type } = {}) {
      const entry = data.get(key);
      return entry ? parse(entry.raw, type) : null;
    },
    async getWithMetadata(key, { type } = {}) {
      const entry = data.get(key);
      return entry ? { data: parse(entry.raw, type), etag: entry.etag } : null;
    },
    async setJSON(key, value, { onlyIfNew, onlyIfMatch } = {}) {
      const current = data.get(key);
      if (onlyIfNew && current) return { modified: false };
      if (onlyIfMatch !== undefined && current?.etag !== onlyIfMatch) return { modified: false };
      const etag = `"${++version}"`;
      data.set(key, { raw: JSON.stringify(value), etag });
      return { modified: true, etag };
    },
    async delete(key) {
      data.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return {
        blobs: [...data.entries()].filter(([key]) => key.startsWith(prefix)).map(([key, e]) => ({ key, etag: e.etag })),
      };
    },
  };
}
