// Official engine information read directly by the browser. These two Roblox
// hosts send `Access-Control-Allow-Origin: *`, so no Potassium backend is needed:
//   clientsettingscdn.roblox.com  version service + settings feed
//   setup.rbxcdn.com              engine files (only probed, never stored)
// Read-only, no credentials. Cached for 30 minutes in sessionStorage.

const CS = "https://clientsettingscdn.roblox.com";
const TTL_MS = 30 * 60 * 1000;
const FLAGS = ["FIntWasmMemoryPages", "FFlagWasmPreferWebGPU"];

async function getJson(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { credentials: "omit", cache: "no-store", signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

export async function engineInfo({ withFlags = true } = {}) {
  try {
    const c = JSON.parse(sessionStorage.getItem("potassium.engine") || "null");
    if (c && Date.now() - c.at < TTL_MS && (!withFlags || c.value.flags)) return c.value;
  } catch { /* ignore */ }
  const out = { source: "browser (clientsettingscdn.roblox.com)" };
  const [web, win] = await Promise.allSettled([
    getJson(`${CS}/v2/client-version/WebClientApp`),
    getJson(`${CS}/v2/client-version/WindowsPlayer`),
  ]);
  out.web = web.status === "fulfilled" ? { version: web.value.version, clientVersionUpload: web.value.clientVersionUpload } : { error: String(web.reason?.message || web.reason) };
  out.windows = win.status === "fulfilled" ? { version: win.value.version, clientVersionUpload: win.value.clientVersionUpload } : { error: String(win.reason?.message || win.reason) };
  if (/^version-[0-9a-f]{16}$/.test(out.web.clientVersionUpload || "")) {
    out.web.engineBase = `https://setup.rbxcdn.com/webclient/${out.web.clientVersionUpload}-RobloxWebClient`;
  }
  if (withFlags) {
    try {
      // ~1.4 MB JSON; only two values are kept.
      const s = await getJson(`${CS}/v2/settings/application/WebClientApp`, 30000);
      out.flags = Object.fromEntries(FLAGS.map((f) => [f, s.applicationSettings?.[f] ?? null]));
    } catch (e) { out.flags = { error: String(e.message || e) }; }
  }
  if (!out.web.error) {
    try { sessionStorage.setItem("potassium.engine", JSON.stringify({ at: Date.now(), value: out })); } catch { /* ignore */ }
  }
  return out;
}
