// Where the Potassium discovery API lives. Empty = same origin: Cloudflare Pages
// Functions (functions/api) or the local dev server. Only for a separately hosted
// src/potassium-api: set its origin here and add it to connect-src in _headers.
export const API_BASE = "https://potassium-api.potassiumx.workers.dev";
