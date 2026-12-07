import { api, el, store, num, ago, launchUrl, serverUrl, browserIdentity, rolloutSupport, BROWSER_NAMES, backend } from "./common.js";
import { parseLink } from "./links.js";
import { engineInfo } from "./engine.js";

const view = document.getElementById("view");
const statusbar = document.getElementById("status");
let lastQuery = "";
let lastResults = null;

const settings = () => ({ launchMode: "page", newTab: true, ...store.get("settings", {}) });
const favorites = () => store.get("favorites", []);
const recents = () => store.get("recent", []);

function isFav(placeId) { return favorites().some((f) => f.placeId === placeId); }
function toggleFav(game) {
  const list = favorites();
  const i = list.findIndex((f) => f.placeId === game.placeId);
  if (i >= 0) list.splice(i, 1);
  else list.unshift({ placeId: game.placeId, name: game.name, icon: game.icon || null, added: Date.now() });
  store.set("favorites", list.slice(0, 200));
}
function remember(game) {
  const list = recents().filter((r) => r.placeId !== game.placeId);
  list.unshift({ placeId: game.placeId, name: game.name, icon: game.icon || null, at: Date.now() });
  store.set("recent", list.slice(0, 30));
}

// ---------- status bar: engine version + this browser ----------
async function loadStatus() {
  const id = await browserIdentity();
  const support = rolloutSupport(id);
  const gpu = "gpu" in navigator ? "WebGPU API present" : "no WebGPU";
  statusbar.replaceChildren(
    el("span.pill." + support.level, { title: support.text }, BROWSER_NAMES[id.kind]),
    el("span.muted", {}, `${id.os} · ${gpu}`),
    el("span.sep", {}, "·"),
    el("span#engine.muted", {}, "engine: checking…"),
    el("a.right", { href: "diagnostics.html" }, "Run full diagnostics →"),
  );
  try {
    const e = await engineInfo({ withFlags: false });
    const web = e.web?.version ? `Web Play engine ${e.web.version}` : "engine version unavailable";
    const same = e.web?.version && e.web.version === e.windows?.version ? " (same build as Windows)" : "";
    document.getElementById("engine").textContent = web + same;
  } catch (err) {
    document.getElementById("engine").textContent = "engine: " + err.message;
  }
}

// ---------- cards and details ----------
function icon(src, alt) {
  return src ? el("img.icon", { src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
             : el("div.icon.placeholder", { "aria-hidden": "true" }, (alt || "?").slice(0, 1));
}

function card(game) {
  const votes = (game.upVotes ?? 0) + (game.downVotes ?? 0);
  const rating = votes > 0 ? Math.round((game.upVotes / votes) * 100) + "%" : null;
  return el("button.card", { onclick: () => showPlace(game.placeId, game), title: game.name },
    icon(game.icon, game.name),
    el("div.cardbody", {},
      el("div.title", { text: game.name }),
      el("div.meta", {}, game.playing != null ? `${num(game.playing)} playing` : "", rating ? ` · ${rating} 👍` : ""),
    ),
  );
}

function grid(games, empty) {
  if (!games.length) return el("p.muted", {}, empty);
  return el("div.grid", {}, games.map(card));
}

async function showPlace(placeId, partial) {
  const panel = el("section.detail", {}, el("p.muted", {}, `Loading place ${placeId}…`));
  const back = el("button.link", { onclick: () => render() }, "← Back");
  view.replaceChildren(back, panel);
  let g;
  if (await backend()) {
    try {
      g = await api("/api/resolve?input=" + encodeURIComponent(String(placeId)));
    } catch (err) {
      panel.replaceChildren(el("h2", {}, partial?.name || `Place ${placeId}`), errorBox(err));
      return;
    }
  } else {
    // Browser-only mode: no metadata service, so only what we already know.
    g = { placeId: Number(placeId), name: partial?.name || `Place ${placeId}`, icon: partial?.icon || null, creator: {}, offline: true };
  }
  const s = settings();
  const url = launchUrl(g.placeId, s.launchMode);
  const note = el("p.note", {}, s.launchMode === "start"
    ? "Opens Roblox's official start link. Roblox decides whether it starts in the browser or offers the app."
    : "Opens the game's page on roblox.com. If Roblox has enabled Web Play for your account and browser, a “Play in browser” button is shown there.");
  const playBtn = el("a.btn.primary", {
    href: url, target: s.newTab ? "_blank" : "_self", rel: "noopener noreferrer",
    onclick: () => {
      remember(g);
      result.replaceChildren(el("p.ok", {}, "Opened Roblox in a new tab. Potassium cannot see what happens there: whether the game starts is decided and shown by Roblox."));
    },
  }, "Play ↗");
  const favBtn = el("button.btn", { onclick: () => { toggleFav(g); favBtn.textContent = isFav(g.placeId) ? "★ Favorited" : "☆ Favorite"; } },
    isFav(g.placeId) ? "★ Favorited" : "☆ Favorite");
  const copyBtn = el("button.btn", { onclick: async () => {
    try { await navigator.clipboard.writeText(`https://www.roblox.com/games/${g.placeId}`); copyBtn.textContent = "Copied"; }
    catch { copyBtn.textContent = "Copy failed"; }
  } }, "Copy link");
  const result = el("div");
  const stats = [
    ["Playing now", num(g.playing)], ["Visits", num(g.visits)], ["Server size", g.maxPlayers ?? "–"],
    ["Genre", g.genre || "–"], ["Updated", g.updated ? new Date(g.updated).toLocaleDateString() : "–"],
    ["Place id", g.placeId + (g.rootPlaceId && g.rootPlaceId !== g.placeId ? ` (start place ${g.rootPlaceId})` : "")],
  ];
  panel.replaceChildren(...[
    el("div.dhead", {}, icon(g.icon, g.name),
      el("div", {}, el("h2", { text: g.name }),
        g.offline ? el("p.muted", {}, `place id ${g.placeId}`) : el("p.muted", {}, "by ", g.creator?.name || "unknown", g.creator?.verified ? " ✓" : ""))),
    el("div.actions", {}, playBtn, favBtn, copyBtn),
    note, result,
    g.offline ? el("p.note", {}, "Game details need Potassium's optional metadata service, which is not available here. Launching works without it.") : null,
    g.offline ? null : el("dl.stats", {}, stats.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, String(v))])),
    g.description ? el("p.desc", { text: g.description }) : null,
    g.offline ? null : serversBox(g),
  ].filter(Boolean));
}

// Public servers of a place, each joinable through Roblox's own start link.
function serversBox(g) {
  const box = el("section.servers", {}, el("h3", {}, "Servers"), el("p.muted", {}, "Loading servers…"));
  let cursor = null;
  const list = el("div.serverlist");
  const more = el("button.btn.small", { onclick: () => load() }, "More servers");
  async function load() {
    more.disabled = true;
    try {
      const r = await api(`/api/servers?placeId=${g.placeId}` + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
      cursor = r.next || null;
      for (const sv of r.servers) {
        list.append(el("div.server", {},
          el("span", {}, `${sv.playing ?? "?"}/${sv.maxPlayers ?? "?"} players`),
          el("span.muted", {}, sv.ping != null ? `ping ${sv.ping} ms` : ""),
          el("a.btn.small", { href: serverUrl(g.placeId, sv.id), target: "_blank", rel: "noopener noreferrer",
            onclick: () => remember(g) }, "Join this server ↗")));
      }
      box.replaceChildren(...[el("h3", {}, "Servers"), list.childElementCount ? list : el("p.muted", {}, "No public servers are running; Play starts a new one."),
        cursor && more,
        el("p.note", {}, "Server joins use Roblox's official start link with the server id; whether Roblox's browser client honours a chosen server is not yet verified.")].filter(Boolean));
    } catch (err) { box.replaceChildren(el("h3", {}, "Servers"), errorBox(err)); }
    more.disabled = false;
  }
  load();
  return box;
}

// Roblox's public discovery sorts (Top Trending, Up-and-Coming, …).
async function homeSorts(out) {
  try {
    const r = await api("/api/home");
    for (const s of r.sorts) out.append(el("h3", { text: s.name }), grid(s.games.slice(0, 12), ""));
  } catch (err) { out.append(errorBox(err)); }
}

function userView(q) {
  const input = el("input", { type: "search", placeholder: "Roblox username or user id", maxlength: "20", value: q || "", "aria-label": "User" });
  const out = el("div");
  const form = el("form.search", { onsubmit: (ev) => { ev.preventDefault(); const v = input.value.trim(); if (v) location.hash = "#/user/" + encodeURIComponent(v); } },
    input, el("button.btn.primary", { type: "submit" }, "Find"));
  if (q) {
    out.replaceChildren(el("p.muted", {}, "Loading…"));
    const path = /^[0-9]+$/.test(q) ? `/api/user?id=${q}` : `/api/user?name=${encodeURIComponent(q)}`;
    api(path).then((u) => out.replaceChildren(...[
      el("div.dhead", {}, u.headshot ? el("img.icon", { src: u.headshot, alt: "", referrerpolicy: "no-referrer" }) : el("div.icon.placeholder", {}, "?"),
        el("div", {}, el("h2", { text: u.displayName || u.name }), el("p.muted", {}, `@${u.name}${u.verified ? " ✓" : ""} · joined ${u.created ? new Date(u.created).toLocaleDateString() : "?"} · ${num(u.friendCount)} friends`))),
      el("div.actions", {}, el("a.btn", { href: `https://www.roblox.com/users/${u.id}/profile`, target: "_blank", rel: "noopener noreferrer" }, "Profile on roblox.com ↗")),
      u.description ? el("p.desc", { text: u.description }) : null,
      el("h3", {}, "Favorite experiences"), grid(u.favoriteGames || [], "None public."),
      el("p.note", {}, "Friend lists, online status and private data need the user's Roblox sign-in; Roblox offers no sign-in scope for them to other websites, so Potassium shows public data only."),
    ].filter(Boolean))).catch((err) => out.replaceChildren(errorBox(err)));
  }
  return [el("h1", {}, "People"), form, out];
}

function errorBox(err) {
  return el("div.error", {}, el("strong", {}, "Couldn't load this. "), err.message,
    err.status === 502 ? el("div", {}, el("a", { href: "diagnostics.html" }, "Run diagnostics to see where the connection fails.")) : null);
}

// ---------- views ----------
function homeView() {
  const input = el("input#q", { type: "search", placeholder: "Search games, or paste a Roblox game link / place id", autocomplete: "off", maxlength: "2048", value: lastQuery, "aria-label": "Search or link" });
  const out = el("div#results");
  const form = el("form.search", { onsubmit: async (ev) => {
    ev.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    lastQuery = q;
    // Links and ids are resolved; anything else is a search.
    const looksLikeLink = /^[0-9]+$/.test(q) || /roblox\.com|ro\.blox\.com|^roblox:\/\//i.test(q);
    if (looksLikeLink) {
      const r = parseLink(q);
      if (r.share) {
        out.replaceChildren(el("div.note", {}, "Share links can only be opened on roblox.com (resolving them needs your Roblox sign-in, which Potassium never has). ",
          el("a", { href: r.share, target: "_blank", rel: "noopener noreferrer" }, "Open the share link on roblox.com ↗")));
      } else if (r.rejected) {
        out.replaceChildren(errorBox(new Error(r.rejected)));
      } else {
        showPlace(r.place);
      }
      return;
    }
    if (!(await backend())) {
      out.replaceChildren(el("div.note", {}, "Search needs Potassium's optional metadata service (Roblox's search API does not allow other websites to call it from the browser). Paste a game link or place id instead."));
      return;
    }
    out.replaceChildren(el("p.muted", {}, "Searching…"));
    try {
      const r = await api("/api/search?q=" + encodeURIComponent(q));
      lastResults = r.games;
      out.replaceChildren(grid(r.games, "No games found."));
    } catch (err) { out.replaceChildren(errorBox(err)); }
  } }, input, el("button.btn.primary", { type: "submit" }, "Go"));
  if (lastResults) out.replaceChildren(grid(lastResults, "No games found."));
  else {
    const r = recents().slice(0, 6), f = favorites().slice(0, 6);
    out.replaceChildren(...[
      r.length && el("h3", {}, "Continue playing"), r.length && grid(r, ""),
      f.length && el("h3", {}, "Favorites"), f.length && grid(f, "")].filter(Boolean));
    backend().then((ok) => ok ? homeSorts(out) : out.append(el("div.empty", {},
      el("p", {}, "Paste a game link like ", el("code", {}, "roblox.com/games/1818/Crossroads"), " or a place id."),
      el("p.muted", {}, "Recommendations and search need Potassium's discovery service, which is not reachable right now."))));
  }
  setTimeout(() => input.focus(), 0);
  return [el("h1", {}, "Play"), form, out];
}

function listView(title, items, empty, clearKey) {
  const head = el("div.row", {}, el("h1", {}, title),
    items.length ? el("button.btn.small", { onclick: () => { if (confirm(`Clear ${title.toLowerCase()}?`)) { store.set(clearKey, []); render(); } } }, "Clear") : null);
  const withTime = items.map((i) => ({ ...i }));
  const g = grid(withTime, empty);
  if (clearKey === "recent" && items.length) {
    g.querySelectorAll(".card .meta").forEach((m, i) => { m.textContent = "opened " + ago(items[i].at); });
  }
  return [head, g];
}

function settingsView() {
  const s = settings();
  const mode = el("select#mode", { onchange: (e) => store.set("settings", { ...settings(), launchMode: e.target.value }) },
    el("option", { value: "page", selected: s.launchMode === "page" }, "Game page on roblox.com (shows “Play in browser” when available)"),
    el("option", { value: "start", selected: s.launchMode === "start" }, "Roblox's official start link (/games/start?placeId=)"));
  const tab = el("input", { type: "checkbox", checked: s.newTab, onchange: (e) => store.set("settings", { ...settings(), newTab: e.target.checked }) });
  return [
    el("h1", {}, "Settings"),
    el("label.field", {}, el("span", {}, "When you press Play"), mode),
    el("label.check", {}, tab, " Open Roblox in a new tab"),
    el("h3", {}, "Your data"),
    el("p.muted", {}, "Favorites, recent games and these settings are stored only in this browser. Potassium has no account, sends no analytics and never sees your Roblox sign-in."),
    el("button.btn", { onclick: () => { if (confirm("Delete Potassium's favorites, recents and settings from this browser?")) { store.clear(); render(); } } }, "Delete Potassium data"),
  ];
}

function aboutView() {
  const p = (t) => el("p", {}, t);
  return [
    el("h1", {}, "About Potassium 0.4.0 Experimental"),
    p("Potassium (codename Element 19) is a lightweight launcher and diagnostic tool for Roblox's official browser client, Web Play."),
    el("h3", {}, "What it does"),
    el("ul", {},
      el("li", {}, "Finds games, servers and public profiles through Roblox's public web endpoints, via Potassium's small hosted discovery service (no account, nothing to install)."),
      el("li", {}, "Opens Roblox's own pages on www.roblox.com, where Roblox decides whether Web Play is available to you."),
      el("li", {}, "Checks whether this browser, GPU, memory and network meet what Roblox's web engine actually requires.")),
    el("h3", {}, "What it does not do"),
    el("ul", {},
      el("li", {}, "It does not run, host, copy or modify Roblox's engine. Roblox's engine only runs on play.roblox.com."),
      el("li", {}, "It never asks for, reads or stores your Roblox password, cookie or tokens."),
      el("li", {}, "It does not get around Roblox's rollout, browser checks or any network's filtering.")),
    el("h3", {}, "Known limitations"),
    el("ul", {},
      el("li", {}, "Web Play is a Roblox public beta rolling out gradually (from 2026-12-01). If roblox.com shows no “Play in browser” button, your account or browser is not included yet; Potassium cannot change that."),
      el("li", {}, "Roblox currently supports Chrome on Windows, macOS and Android; other browsers are blocked by default."),
      el("li", {}, "Potassium cannot measure frame rate inside Roblox's page (another site). Use tools/potassium-monitor and Chrome's own tools; see docs/TEST-RESULTS.md.")),
  ];
}

const VIEWS = {
  home: homeView,
  favorites: () => listView("Favorites", favorites(), "No favorites yet. Open a game and press ☆ Favorite.", "favorites"),
  recent: () => listView("Recent", recents(), "Games you open from Potassium appear here.", "recent"),
  user: () => userView(decodeURIComponent((location.hash.match(/^#\/user\/(.+)$/) || [])[1] || "")),
  settings: settingsView,
  about: aboutView,
};

function render() {
  const name = (location.hash.match(/^#\/(\w+)/) || [])[1] || "home";
  const fn = VIEWS[name] || VIEWS.home;
  document.querySelectorAll("nav a[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === name));
  view.replaceChildren(...fn().filter(Boolean));
}

window.addEventListener("hashchange", render);
render();
loadStatus();
