// Web Play session statistics from Chrome's console log (chrome_debug.log).
// Same rules as tests/webplay-session-stats.py: only Roblox's own milestone,
// heartbeat, tick and memory lines are read; keystroke lines ([DIRECT KEY]),
// IP addresses, place ids and all other text are ignored. Runs in the page;
// the file never leaves the browser.

const TS = /:\d{4}\/(\d{2})(\d{2})(\d{2})\.(\d{3}):/;
const HB = /\[MAIN\] heartbeat #(\d+) t=([\d.]+)ms delta=([\d.]+)ms/;
const TICK = /Tick \d+ took (\d+) ms \(input drops total: (\d+)\)/;
const MEM = /\[FLog::AppMemUsageStatus\] ([\d.]+)/;
const START = /\[WASM-TIMING\] createWebClient starting at ([\d.]+)ms from page load/;
const PRERUN = /\[WASM-TIMING\] preRun \(before main\): \+([\d.]+)ms/;
const LOST = /lost connection|connection (?:lost|failed)|Error Code: ?\d+|kicked|reconnect/i;
const MILESTONES = [
  ["engineReady", /\[WASM-TIMING\] createWebClient resolved/],
  ["gameDataModel", /UgcExperienceController: join: initialized dm/],
  ["joinSucceeded", /\[LIFECYCLE\] joinGameSucceeded/],
  ["serverConnected", /\[DFLog::NetworkClient\] Connection accepted/],
  ["playable", /\[LIFECYCLE\] defaultLoadingScreenRemoved/],
  ["disconnect", /\[DFLog::NetworkClient\] Client:Disconnect/],
];

const secs = (line) => {
  const m = TS.exec(line);
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : null;
};
export const hms = (t) => `${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}:${(t % 60).toFixed(3).padStart(6, "0")}`;
const median = (s) => (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2);
const pct = (s, p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
const r1 = (x) => Math.round(x * 10) / 10;

export function parse(text) {
  const launches = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes("CONSOLE") || line.includes("DIRECT KEY")) continue;
    const t = secs(line);
    if (t === null) continue;
    let m = START.exec(line);
    if (m) {
      cur = { pageLoad: t - +m[1] / 1000, createWebClient: t, hb: [], ticks: [], mem: [], warnings: 0, inputDrops: 0 };
      launches.push(cur);
      continue;
    }
    if (!cur) continue;
    for (const [k, rx] of MILESTONES) if (!(k in cur) && rx.test(line)) cur[k] = t;
    if ((m = PRERUN.exec(line))) cur.engineFetchCompileMs = +m[1];
    if ((m = HB.exec(line))) cur.hb.push([t, +m[3]]);
    else if ((m = TICK.exec(line))) { cur.ticks.push([t, +m[1]]); cur.inputDrops = +m[2]; }
    else if ((m = MEM.exec(line))) cur.mem.push(+m[1]);
    else if (LOST.test(line)) cur.warnings++;
  }
  return launches.map(summarize);
}

function summarize(l) {
  const base = l.pageLoad, out = { pageLoad: hms(base) };
  for (const k of ["createWebClient", ...MILESTONES.map(([k]) => k)]) if (k in l) out[k + "_s"] = r1(l[k] - base);
  if ("engineFetchCompileMs" in l) out.engineFetchCompile_s = r1(l.engineFetchCompileMs / 1000);
  const start = l.playable, end = l.disconnect ?? l.hb.at(-1)?.[0];
  if (start && end) {
    out.inGame_min = r1((end - start) / 60);
    const hb = l.hb.filter(([t]) => t >= start && t <= end).map(([, d]) => d).sort((a, b) => a - b);
    if (hb.length) {
      out.heartbeats = hb.length;
      out.heartbeatDelta_ms = { median: median(hb), p99: pct(hb, 0.99), max: hb.at(-1) };
      out.stallsOver1s = hb.filter((d) => d > 1000).length;
    }
    const ticks = l.ticks.filter(([t]) => t >= start && t <= end).map(([, d]) => d).sort((a, b) => a - b);
    if (ticks.length) {
      out.ticks = ticks.length;
      out.tick_ms = { median: median(ticks), p99: pct(ticks, 0.99), max: ticks.at(-1) };
    }
    out.inputDropsTotal = l.inputDrops;
  }
  if (l.mem.length) out.engineMemory_MB = l.mem.map((v) => Math.round(v / 1e6));
  out.networkWarnings = l.warnings;
  out.endedBy = "disconnect" in l ? "Client:Disconnect (leaving the game or closing the tab)" : "log ends";
  return out;
}
