import { API_BASE } from "./config.js";

// Shared helpers. No framework; every piece of text from Roblox or the user is
// set with textContent, never innerHTML.

export const VERSION = "0.4.0";

// Optional metadata service (search, game details, icons, direct-route network
// check). The website works without it; this tells the pages whether it exists.
let backendPromise = null;
export function backend() {
  if (!backendPromise) {
    backendPromise = (async () => {
      if (new URLSearchParams(location.search).get("backend") === "off") return false;
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1500);
      try {
        const r = await fetch(API_BASE + "/api/health", { signal: ctrl.signal, cache: "no-store", credentials: "omit" });
        return r.ok && (await r.json()).name === "Potassium";
      } catch { return false; } finally { clearTimeout(t); }
    })();
  }
  return backendPromise;
}

export async function api(path, { timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(API_BASE + path, { signal: ctrl.signal, cache: "no-store", credentials: "omit" });
    let body = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    if (!res.ok) {
      const msg = body?.message || `Potassium's server answered HTTP ${res.status}.`;
      throw Object.assign(new Error(msg), { status: res.status, body });
    }
    return body;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("Timed out waiting for Potassium's discovery service.");
    if (e instanceof TypeError) throw new Error("Potassium's discovery service is not reachable.");
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/** el("div.card", {onclick}, child, "text") */
export function el(spec, props = {}, ...children) {
  // spec: tag[#id][.class...]
  const [head, ...classes] = spec.split(".");
  const [tag, id] = head.split("#");
  const node = document.createElement(tag || "div");
  if (id) node.id = id;
  if (classes.length) node.className = classes.join(" ");
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem("potassium." + key);
      return v === null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem("potassium." + key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  },
  clear() {
    for (const k of Object.keys(localStorage)) if (k.startsWith("potassium.")) localStorage.removeItem(k);
  },
};

export function num(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "–";
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1e4) return (n / 1e3).toFixed(0) + "K";
  return n.toLocaleString();
}

export function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/** Official launch URLs. Potassium only ever opens pages on www.roblox.com. */
/** Official start link for one public server (Roblox deep-link parameter gameInstanceId). */
export function serverUrl(placeId, serverId) {
  if (!/^[0-9]{1,16}$/.test(String(placeId)) || !/^[0-9a-f-]{36}$/.test(serverId)) throw new Error("bad server");
  return `https://www.roblox.com/games/start?placeId=${placeId}&gameInstanceId=${serverId}`;
}

export function launchUrl(placeId, mode) {
  const id = String(placeId);
  if (!/^[0-9]{1,16}$/.test(id)) throw new Error("bad place id");
  return mode === "start"
    ? `https://www.roblox.com/games/start?placeId=${id}`
    : `https://www.roblox.com/games/${id}`;
}

/** Browser identity from User-Agent Client Hints (Chromium) with a UA fallback. */
export async function browserIdentity() {
  const uad = navigator.userAgentData;
  let brands = uad?.brands?.map((b) => `${b.brand} ${b.version}`) || [];
  let full = null, platform = uad?.platform || navigator.platform || "unknown";
  if (uad?.getHighEntropyValues) {
    try {
      const h = await uad.getHighEntropyValues(["fullVersionList", "platformVersion", "architecture", "bitness"]);
      full = h.fullVersionList?.filter((b) => !/Not.?A.?Brand/i.test(b.brand)).map((b) => `${b.brand} ${b.version}`);
      platform = `${h.platform || platform}${h.platformVersion ? " " + h.platformVersion : ""}${h.architecture ? " " + h.architecture : ""}${h.bitness ? "-" + h.bitness : ""}`;
    } catch { /* not granted */ }
  }
  const names = (uad?.brands || []).map((b) => b.brand);
  let kind = "other";
  if (names.includes("Google Chrome")) kind = "chrome";
  else if (names.includes("Microsoft Edge")) kind = "edge";
  else if (navigator.brave) kind = "brave";
  else if (names.includes("Opera") || names.includes("Opera GX")) kind = "opera";
  else if (names.includes("Chromium")) kind = "chromium";
  else if (/Firefox\//.test(navigator.userAgent)) kind = "firefox";
  else if (/Safari\//.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent)) kind = "safari";
  if (/Electron\//.test(navigator.userAgent)) kind = "electron";
  const os = /Windows/.test(platform) ? "Windows" : /mac/i.test(platform) ? "macOS" : /Android/.test(platform) ? "Android" : /CrOS|Chrome OS/.test(navigator.userAgent + platform) ? "ChromeOS" : platform;
  return { kind, os, platform, brands: full || brands.filter((b) => !/Not.?A.?Brand/i.test(b)), userAgent: navigator.userAgent };
}

export const BROWSER_NAMES = {
  chrome: "Google Chrome", edge: "Microsoft Edge", brave: "Brave", opera: "Opera", chromium: "Chromium-based browser",
  firefox: "Firefox", safari: "Safari", electron: "Electron (embedded Chromium)", other: "Unknown browser",
};

/** Roblox Web Play public beta (2026-12-01): Chrome on Windows, macOS, Android. */
export function rolloutSupport(id) {
  const supportedOs = ["Windows", "macOS", "Android"].includes(id.os);
  if (id.kind === "chrome" && supportedOs) return { level: "pass", text: `Chrome on ${id.os}: a combination Roblox supports in the Web Play beta.` };
  if (id.kind === "chrome" && id.os === "ChromeOS") return { level: "warn", text: "ChromeOS is not on Roblox's announced list (Chrome on Windows, macOS, Android). Roblox decides; nothing Potassium can change." };
  if (["edge", "brave", "opera", "chromium", "electron"].includes(id.kind)) return { level: "warn", text: `${BROWSER_NAMES[id.kind]} uses Chromium, but Roblox blocks browsers other than Chrome by default during the beta (staff said Edge support is being worked on). Use Chrome to play.` };
  return { level: "fail", text: `${BROWSER_NAMES[id.kind]} is not supported by Roblox Web Play. Use Chrome on Windows, macOS or Android.` };
}
