// Drop-in replacement for Claude.ai's artifact-only `window.storage` API,
// backed by the browser's localStorage instead. Same method shapes so the
// rest of the app doesn't need to know which one it's talking to.
//
// Swap this out for a real backend (with a database) once you want data
// that survives a cleared browser / synced across devices.

const PREFIX = "market-intel:";

export const storage = {
  async get(key) {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (raw == null) return null;
    return { key, value: raw, shared: false };
  },

  async set(key, value) {
    window.localStorage.setItem(PREFIX + key, value);
    return { key, value, shared: false };
  },

  async delete(key) {
    window.localStorage.removeItem(PREFIX + key);
    return { key, deleted: true, shared: false };
  },

  async list(prefix = "") {
    const keys = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(PREFIX + prefix)) keys.push(k.slice(PREFIX.length));
    }
    return { keys, prefix, shared: false };
  },
};
