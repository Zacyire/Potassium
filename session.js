import { el } from "./common.js";
import { parse } from "./sessionlog.js";

const out = document.getElementById("out"), save = document.getElementById("save");
let results = null;
const COLS = [["pageLoad", "page load"], ["engineFetchCompile_s", "engine fetch+compile s"], ["engineReady_s", "engine ready s"],
  ["serverConnected_s", "server connected s"], ["playable_s", "playable s"], ["inGame_min", "in game min"], ["heartbeats", "heartbeats"],
  ["stallsOver1s", "stalls > 1 s"], ["tick_ms", "tick ms (median/p99/max)"], ["engineMemory_MB", "engine MB"], ["networkWarnings", "network warnings"], ["endedBy", "ended by"]];
const fmt = (v) => v == null ? "–" : Array.isArray(v) ? v.join(" → ") : typeof v === "object" ? `${v.median}/${v.p99}/${v.max}` : String(v);

document.getElementById("file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  results = parse(await f.text());
  window.potassiumSessions = results; // for tests
  save.disabled = !results.length;
  out.replaceChildren(results.length
    ? el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "#"), COLS.map(([, h]) => el("th", {}, h)))),
        el("tbody", {}, results.map((r, i) => el("tr", {}, el("td", {}, i + 1), COLS.map(([k]) => el("td", {}, fmt(r[k])))))))
    : el("p.note", {}, "No Web Play launches found. Was Chrome started with --enable-logging, and did a game start in that run?"));
});
save.addEventListener("click", () => {
  const a = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify(results, null, 2)], { type: "application/json" })), download: "potassium-sessions.json" });
  document.body.append(a); a.click(); a.remove();
});
