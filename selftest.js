import { parseLink } from "./links.js";

const cases = [
  ["1818", { place: 1818 }], ["  606849621 ", { place: 606849621 }], ["0", "rejected"], ["99999999999999999999999", "rejected"],
  ["https://www.roblox.com/games/1818/Crossroads", { place: 1818 }], ["roblox.com/games/1818", { place: 1818 }],
  ["https://web.roblox.com/games/1818/x?privateServerLinkCode=1", { place: 1818 }],
  ["https://www.roblox.com/de/games/1818/Crossroads#!/about", { place: 1818 }], ["HTTPS://WWW.ROBLOX.COM/GAMES/1818", { place: 1818 }],
  ["https://www.roblox.com/games/start?placeId=1818&launchData=x", { place: 1818 }], ["https://play.roblox.com/games/start?placeId=1818", { place: 1818 }],
  ["roblox://placeId=1818", { place: 1818 }], ["roblox://experiences/start?placeId=1818", { place: 1818 }],
  ["https://ro.blox.com/Ebh5?af_dp=roblox%3A%2F%2F&af_web_dp=https%3A%2F%2Fwww.roblox.com%2Fgames%2F1818", { place: 1818 }],
  ["https://www.roblox.com/share?code=abc123&type=ExperienceDetails", { share: "https://www.roblox.com/share?code=abc123&type=ExperienceDetails" }],
  ["https://roblox.zzzzhub.net/games/1818", "rejected"], ["https://evilroblox.com/games/1818", "rejected"],
  ["https://www.roblox.com.evil.net/games/1818", "rejected"], ["https://user@www.roblox.com/games/1818", "rejected"],
  ["javascript:alert(1)", "rejected"], ["https://www.roblox.com/users/1/profile", "rejected"], ["", "rejected"],
];
// Session log parser (web/sessionlog.js), synthetic lines in Chrome's log format.
const L = (t, msg) => `[1:2:1206/${t}:INFO:CONSOLE:1] "${msg}", source: https://play.roblox.com/x.js (1)`;
const log = [
  L("100002.000", "[WASM-TIMING] createWebClient starting at 2000.0ms from page load"),
  L("100006.000", "[WASM-TIMING] preRun (before main): +4000.0ms"),
  L("100010.000", "[WASM-TIMING] createWebClient resolved: +8000ms total"),
  L("100020.000", "[LIFECYCLE] defaultLoadingScreenRemoved placeId=1"),
  L("100020.500", "[MAIN] heartbeat #1 t=1ms delta=500.0ms"),
  L("100022.500", "[MAIN] heartbeat #2 t=1ms delta=2000.0ms"),
  L("100022.600", "[DIRECT KEY] w"),
  L("100023.000", "Tick 5 took 12 ms (input drops total: 0)"),
  L("100080.000", "[6] x [DFLog::NetworkClient] Client:Disconnect"),
].join("\n");
const [s] = (await import("./sessionlog.js")).parse(log);
const sessionCases = [
  ["playable_s", s.playable_s === 20], ["engineFetchCompile_s", s.engineFetchCompile_s === 4], ["inGame_min", s.inGame_min === 1],
  ["heartbeats", s.heartbeats === 2], ["stallsOver1s", s.stallsOver1s === 1], ["tick median", s.tick_ms?.median === 12],
  ["no key text kept", !JSON.stringify(s).includes("DIRECT")],
];
for (const [name, ok] of sessionCases) cases.push([`sessionlog: ${name}`, ok ? "__ok" : "__bad"]);
let pass = 0;
const lines = cases.map(([input, want]) => {
  if (want === "__ok" || want === "__bad") {
    if (want === "__ok") pass++;
    return `${want === "__ok" ? "PASS" : "FAIL"}  ${input}`;
  }
  const got = parseLink(input);
  const ok =want === "rejected" ? "rejected" in got : JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++;
  return `${ok ? "PASS" : "FAIL"}  ${JSON.stringify(input)} -> ${JSON.stringify(got)}`;
});
const summary = `${pass}/${cases.length} passed`;
document.getElementById("out").textContent = summary + "\n\n" + lines.join("\n");
window.potassiumSelfTest = { pass, total: cases.length };
