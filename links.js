// Client-side port of src/potassium/src/links.rs, so the website needs no backend
// to accept pasted links. Same rules: only roblox.com hosts, ro.blox.com app
// links and roblox:// are accepted; everything else is rejected.
// Tests: tests/links.test.html (same cases as the Rust unit tests).

const MAX_INPUT = 2048;
const MAX_ID = 2 ** 53;

/** @returns {{place:number}|{share:string}|{rejected:string}} */
export function parseLink(input) {
  const s = String(input ?? "").trim();
  if (!s) return { rejected: "Paste a Roblox game link or a place id." };
  if (s.length > MAX_INPUT) return { rejected: "That text is too long to be a Roblox link." };
  if (/^[0-9]+$/.test(s)) return placeId(s);

  if (/^roblox:\/\//i.test(s)) {
    const v = queryValue(s.slice(9), "placeId");
    return v ? placeId(v) : { rejected: "This roblox:// link does not name a place." };
  }

  const parts = splitUrl(s);
  if (!parts) return { rejected: "That is not a Roblox link or a place id." };
  const { host, path, query } = parts;

  if (host.toLowerCase() === "ro.blox.com") {
    const inner = queryValue(query, "af_web_dp");
    if (!inner) return { rejected: "This ro.blox.com link has no game address." };
    let decoded;
    try { decoded = decodeURIComponent(inner.replace(/\+/g, " ")); } catch { decoded = null; }
    if (!decoded || /^https:\/\/ro\.blox\.com/i.test(decoded)) return { rejected: "This ro.blox.com link has no readable game address." };
    return parseLink(decoded);
  }
  if (!isRobloxHost(host)) return { rejected: "Only links on roblox.com are accepted." };

  const lower = path.toLowerCase();
  if (lower === "/games/start" || lower === "/games/start/") {
    const v = queryValue(query, "placeId");
    return v ? placeId(v) : { rejected: "This start link does not name a place." };
  }
  const segs = path.split("/").filter(Boolean);
  const i = segs.findIndex((p) => p.toLowerCase() === "games");
  if (i >= 0 && segs[i + 1] && /^[0-9]+$/.test(segs[i + 1])) return placeId(segs[i + 1]);
  if ((lower === "/share" || lower === "/share/") && queryValue(query, "code")) {
    return { share: `https://www.roblox.com/share?${query}` };
  }
  return { rejected: "This Roblox link is not a game link." };
}

function placeId(s) {
  if (!/^[0-9]{1,20}$/.test(s)) return { rejected: "That place id is not valid." };
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0 || n > MAX_ID) return { rejected: "That place id is not valid." };
  return { place: n };
}

function splitUrl(s) {
  let rest = s.replace(/^https?:\/\//i, "");
  rest = rest.split("#")[0];
  const cut = rest.search(/[/?]/);
  const authority = cut >= 0 ? rest.slice(0, cut) : rest;
  const after = cut >= 0 ? rest.slice(cut) : "";
  if (!authority || authority.includes("@") || /\s/.test(authority)) return null;
  const host = authority.split(":")[0];
  const q = after.indexOf("?");
  const path = q >= 0 ? after.slice(0, q) : after;
  const query = q >= 0 ? after.slice(q + 1) : "";
  return { host, path: path || "/", query };
}

function isRobloxHost(h) {
  const l = h.toLowerCase();
  return l === "roblox.com" || l.endsWith(".roblox.com");
}

function queryValue(query, key) {
  const q = query.includes("?") ? query.slice(query.indexOf("?") + 1) : query;
  for (const pair of q.split("&")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    if (pair.slice(0, eq).toLowerCase() === key.toLowerCase() && pair.length > eq + 1) return pair.slice(eq + 1);
  }
  return null;
}
