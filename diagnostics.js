import { api, el, browserIdentity, rolloutSupport, BROWSER_NAMES, VERSION, backend } from "./common.js";
import { engineInfo } from "./engine.js";

const sectionsEl = document.getElementById("sections");
const verdictEl = document.getElementById("verdict");
const exportBtn = document.getElementById("export");
let report = null;

// Requirements the engine checks for, as read from WasmPlayer.js / WebClient.js
// (version-aef21dbbee1e453e, 0.749.0.7491426). See research/WEB-ENGINE-ANALYSIS.md.
const ENGINE_GPU_FEATURES = ["texture-compression-bc", "texture-compression-bc-sliced-3d", "texture-compression-etc2",
  "texture-compression-astc", "texture-formats-tier1", "rg11b10ufloat-renderable", "float32-filterable", "timestamp-query"];

function check(section, id, label, level, value, explain) {
  return { section, id, label, level, value: value == null ? "" : String(value), explain: explain || "" };
}

async function timed(fn) {
  const t = performance.now();
  try { const v = await fn(); return { ok: true, ms: Math.round(performance.now() - t), v }; }
  catch (e) { return { ok: false, ms: Math.round(performance.now() - t), error: String(e?.message || e) }; }
}

async function browserChecks(engine) {
  const out = [];
  const id = await browserIdentity();
  const s = rolloutSupport(id);
  out.push(check("Browser", "browser", "Browser", s.level, `${BROWSER_NAMES[id.kind]} · ${id.brands.join(", ") || "version hidden"}`, s.text));
  out.push(check("Browser", "platform", "Platform", "info", id.platform));
  out.push(check("Browser", "wasm", "WebAssembly", typeof WebAssembly === "object" ? "pass" : "fail",
    typeof WebAssembly === "object" ? "available" : "missing", "The engine is a ~100 MB WebAssembly module (Emscripten)."));
  out.push(check("Browser", "isolated", "Cross-origin isolation", self.crossOriginIsolated ? "pass" : "fail",
    self.crossOriginIsolated ? "active" : "not active",
    "Needed for SharedArrayBuffer and threads. Roblox's page sends COOP/COEP; if this fails here, an extension or policy is interfering."));
  out.push(check("Browser", "sab", "SharedArrayBuffer", typeof SharedArrayBuffer === "function" ? "pass" : "fail",
    typeof SharedArrayBuffer === "function" ? "available" : "missing", "The engine runs on pthreads over shared memory."));

  const pages = parseInt(engine?.flags?.FIntWasmMemoryPages ?? "32767", 10) || 32767;
  const mib = Math.round((pages * 65536) / 1048576);
  const mem = await timed(async () => { let m = new WebAssembly.Memory({ initial: pages, maximum: pages, shared: true }); const n = m.buffer.byteLength; m = null; return n; });
  out.push(check("Memory", "wasmmem", `Engine memory (${mib} MiB shared)`, mem.ok ? "pass" : "fail",
    mem.ok ? `allocated ${Math.round(mem.v / 1048576)} MiB in ${mem.ms} ms` : mem.error,
    `Roblox's loader creates one fixed shared WebAssembly.Memory of FIntWasmMemoryPages=${pages} pages before starting. If the browser refuses it, Web Play cannot start ("Unable to start Roblox").`));
  const dm = navigator.deviceMemory;
  out.push(check("Memory", "devicemem", "Device memory (browser-reported)", dm == null ? "info" : dm >= 8 ? "pass" : dm >= 4 ? "warn" : "fail",
    dm == null ? "not reported" : `${dm} GB (rounded by the browser${dm === 8 ? "; may be more" : ""})`,
    "Roblox planned 6 GB RAM for general launch and notes Web Play uses more memory than the native client."));
  const est = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => null) : null;
  out.push(check("Memory", "storage", "Browser storage quota", est ? (est.quota > 2e9 ? "pass" : "warn") : "info",
    est ? `${(est.quota / 1e9).toFixed(1)} GB quota, ${(est.usage / 1e6).toFixed(1)} MB used by this site` : "unknown",
    "The engine caches assets and stores settings in the browser (Origin Private File System, rbx-storage-*)."));
  out.push(check("Memory", "opfs", "Origin Private File System", navigator.storage?.getDirectory ? "pass" : "fail",
    navigator.storage?.getDirectory ? "available" : "missing", "Used by the engine for its local storage."));

  const cores = navigator.hardwareConcurrency || 0;
  out.push(check("CPU", "cores", "Logical CPU cores", cores >= 4 ? "pass" : cores ? "fail" : "info", cores || "unknown",
    "Roblox's minimum for Windows: a 5th-gen Intel Core i5 (2015) or better; the engine pre-starts 8 worker threads. A browser cannot read the CPU model; see 'This PC' below."));
  return { id, checks: out };
}

async function gpuChecks() {
  const out = [];
  const gl = document.createElement("canvas").getContext("webgl2");
  if (gl) {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const r = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    out.push(check("Graphics", "webgl2", "WebGL 2", "pass", r, "Used only for the engine's host information; rendering uses WebGPU since 2026-11-19."));
  } else out.push(check("Graphics", "webgl2", "WebGL 2", "warn", "unavailable", "Graphics acceleration may be disabled."));

  if (!("gpu" in navigator)) {
    out.push(check("Graphics", "webgpu", "WebGPU", "fail", "API missing", "Web Play renders with WebGPU; Roblox blocks devices without it."));
    return out;
  }
  const ad = await timed(() => navigator.gpu.requestAdapter({ powerPreference: "high-performance" }));
  if (!ad.ok || !ad.v) {
    out.push(check("Graphics", "webgpu", "WebGPU adapter", "fail", ad.error || "no adapter", "The browser has WebGPU but gave no adapter (blocklisted GPU/driver, or hardware acceleration off)."));
    return out;
  }
  const a = ad.v;
  const info = a.info || {};
  const desc = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(" · ") || "details hidden";
  out.push(check("Graphics", "webgpu", "WebGPU adapter", a.isFallbackAdapter || info.isFallbackAdapter ? "warn" : "pass", desc,
    a.isFallbackAdapter || info.isFallbackAdapter ? "Software fallback adapter: expect very low performance." : "Requested with powerPreference high-performance, as the engine does."));
  if (/intel/i.test(info.vendor || "")) {
    out.push(check("Graphics", "gpuchoice", "GPU selection", "warn", "integrated GPU selected",
      "Roblox lists a known issue: on PCs with integrated and discrete GPUs, Chrome picks the integrated one. Windows Settings > System > Display > Graphics can set Chrome to 'High performance'."));
  }
  const bc = a.features.has("texture-compression-bc"), etc2 = a.features.has("texture-compression-etc2");
  out.push(check("Graphics", "texcomp", "Texture compression (BC or ETC2)", bc || etc2 ? "pass" : "fail",
    [bc && "BC", etc2 && "ETC2", a.features.has("texture-compression-astc") && "ASTC"].filter(Boolean).join(", ") || "none",
    "The engine throws 'WebGPU requires BC or ETC2 texture compression' without one."));
  const want = ENGINE_GPU_FEATURES.filter((f) => a.features.has(f) && (f !== "texture-compression-bc-sliced-3d" || bc));
  const dev = await timed(() => a.requestDevice({ requiredFeatures: want }));
  out.push(check("Graphics", "gpudevice", "WebGPU device with the engine's features", dev.ok ? "pass" : "fail",
    dev.ok ? `created in ${dev.ms} ms: ${want.join(", ")}` : dev.error, "Same feature request the engine makes at start."));
  if (dev.ok) {
    const l = dev.v.limits;
    out.push(check("Graphics", "gpulimits", "WebGPU limits", "info",
      `maxBufferSize ${Math.round(l.maxBufferSize / 1048576)} MiB, maxTextureDimension2D ${l.maxTextureDimension2D}, maxStorageBufferBindingSize ${Math.round(l.maxStorageBufferBindingSize / 1048576)} MiB`));
    dev.v.destroy();
  }
  return out;
}

function featureChecks() {
  const f = (id, label, ok, explain, levelIfMissing = "fail") =>
    check("Platform features", id, label, ok ? "pass" : levelIfMissing, ok ? "available" : "missing", explain);
  let worklet = false;
  try { worklet = typeof AudioWorkletNode === "function"; } catch { /* */ }
  return [
    f("webtransport", "WebTransport", typeof WebTransport === "function", "Multiplayer game traffic: HTTP/3 (QUIC, UDP 443) to *.qdmux.roblox.com with datagrams."),
    f("audioworklet", "AudioWorklet", worklet, "Engine audio runs in an AudioWorklet (audio-processor-fast.js)."),
    f("workers", "Web Workers", typeof Worker === "function", "The engine's threads are Web Workers."),
    f("offscreen", "OffscreenCanvas", typeof OffscreenCanvas === "function", "Used by the engine for rendering helpers.", "warn"),
    f("pointerlock", "Pointer Lock", "requestPointerLock" in Element.prototype, "Mouse look in first person. Chrome always shows its own 'press Esc' notice.", "warn"),
    f("gamepad", "Gamepad API", typeof navigator.getGamepads === "function", "Controller support.", "warn"),
    f("locks", "Web Locks", !!navigator.locks, "Roblox uses a lock so only one Web Play tab runs at a time.", "warn"),
    ...wasmFeatureChecks(),
  ];
}

// WebAssembly features the engine needs, read from WebClient.wasm (section
// layout) and WebClient.js (JS API use) for 0.749.0.7491426:
//   import of shared memory      -> threads (atomics)
//   DataCount section (id 12)    -> bulk memory
//   Tag section (id 13)          -> exception handling
//   WebAssembly.promising / Suspending, used unconditionally -> JSPI
// Each module below is a minimal valid module using only that feature.
const WASM_PROBES = {
  threads: [0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,5,4,1,3,1,1,10,11,1,9,0,65,0,254,16,2,0,26,11],
  bulk: [0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,5,3,1,0,1,10,14,1,12,0,65,0,65,0,65,0,252,10,0,0,11],
  exceptions: [0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,10,8,1,6,0,6,64,25,11,11],
  simd: [0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11],
};

function wasmFeatureChecks() {
  const v = (k) => { try { return WebAssembly.validate(new Uint8Array(WASM_PROBES[k])); } catch { return false; } };
  const w = (id, label, ok, explain, levelIfMissing = "fail") =>
    check("WebAssembly", id, label, ok ? "pass" : levelIfMissing, ok ? "supported" : "not supported", explain);
  const jspi = typeof WebAssembly.Suspending === "function" && typeof WebAssembly.promising === "function";
  return [
    w("wasm-threads", "Threads and atomics", v("threads"), "The engine imports one shared memory used by its 8 pthread workers."),
    w("wasm-bulk", "Bulk memory", v("bulk"), "WebClient.wasm has a DataCount section (bulk-memory operations)."),
    w("wasm-eh", "Exception handling", v("exceptions"), "WebClient.wasm declares exception tags (Tag section)."),
    w("wasm-jspi", "JS Promise Integration (JSPI)", jspi, "WebClient.js wraps engine exports with WebAssembly.promising and imports with WebAssembly.Suspending, without a fallback. Chrome has shipped JSPI since version 137."),
    w("wasm-simd", "SIMD (128-bit)", v("simd"), "Not confirmed as required (the binary's feature list is stripped); shown for information.", "info"),
  ];
}

// Runtime checks: exercise (not just detect) the mechanisms the engine relies on,
// with small original code. Ported from research/independent-webclient/poc.
// None of this is Roblox code; passing means the browser can do what the
// engine needs, not that Roblox gameplay works.
const JSPI_MODULE = [0,97,115,109,1,0,0,0, 1,5,1,96,0,1,127, 2,11,1,3,101,110,118,3,103,101,116,0,0,
  3,2,1,0, 7,7,1,3,114,117,110,0,1, 10,6,1,4,0,16,0,11]; // (import "env" "get") (export "run") = call 0

function inWorker(msg, timeoutMs, onStart) {
  return new Promise((resolve) => {
    const w = new Worker("diag-worker.js");
    const t = setTimeout(() => { w.terminate(); resolve({ error: "worker did not answer" }); }, timeoutMs);
    w.onmessage = (e) => { if (e.data?.kind === "started") { onStart?.(); return; } clearTimeout(t); w.terminate(); resolve(e.data); };
    w.onerror = (e) => { clearTimeout(t); w.terminate(); resolve({ error: e.message || "worker failed to start" }); };
    w.postMessage(msg);
  });
}

async function runtimeChecks() {
  const S = "Engine runtime (live tests)";
  const out = [];
  // 1. JSPI: wasm calls an async import, suspends, resumes with its value.
  const j = await timed(async () => {
    if (typeof WebAssembly.Suspending !== "function") throw new Error("WebAssembly.Suspending missing");
    const get = new WebAssembly.Suspending(async () => { await new Promise((r) => setTimeout(r, 20)); return 42; });
    const { instance } = await WebAssembly.instantiate(new Uint8Array(JSPI_MODULE), { env: { get } });
    const v = await WebAssembly.promising(instance.exports.run)();
    if (v !== 42) throw new Error("returned " + v);
    return v;
  });
  out.push(check(S, "rt-jspi", "JSPI suspend and resume", j.ok ? "pass" : "fail", j.ok ? `wasm paused for an async call and resumed (${j.ms} ms)` : j.error,
    "WebClient.js uses JSPI without a fallback; a browser that only exposes the names but cannot suspend would fail here."));
  // 2. pthread-style blocking: a worker Atomics.wait()s on shared memory.
  if (typeof SharedArrayBuffer === "function" && self.crossOriginIsolated) {
    const sab = new SharedArrayBuffer(4), a = new Int32Array(sab), rounds = 2000;
    let started;
    const ready = new Promise((r) => { started = r; setTimeout(r, 5000); });
    const done = inWorker({ kind: "pingpong", sab, rounds }, 12000, () => started());
    await ready; // the worker may start late (first load through coi-sw.js); never busy-wait before it runs
    const t = performance.now(), deadline = t + 4000;
    let i = 0;
    for (; i < rounds; i++) {
      Atomics.store(a, 0, 2 * i + 1); Atomics.notify(a, 0);
      while (Atomics.load(a, 0) !== 2 * i + 2 && performance.now() < deadline) { /* main thread may not block */ }
      if (performance.now() >= deadline) break;
    }
    const us = ((performance.now() - t) / Math.max(i, 1)) * 1000;
    const r = await done;
    out.push(check(S, "rt-atomics", "Worker blocking on shared memory", i === rounds && r.ok ? (us < 200 ? "pass" : "warn") : "fail",
      i === rounds ? `${rounds} round trips, ${us.toFixed(1)} µs each` : `stalled after ${i} round trips`,
      "The engine's ~16 threads synchronise with Atomics.wait/notify. Slow round trips (> 200 µs) mean a throttled or overloaded browser."));
  } else out.push(check(S, "rt-atomics", "Worker blocking on shared memory", "fail", "needs cross-origin isolation"));
  // 3. WebGPU: render 20,000 instanced triangles into a 1280x720 target, 60 frames.
  out.push(await gpuBench(S));
  // 4. WebTransport opened from a worker, as the engine does (only with ?wt=).
  const p = new URLSearchParams(location.search);
  if (p.get("wt")) {
    const r = await inWorker({ kind: "wt", url: p.get("wt"), hash: p.get("wthash") }, 40000);
    const res = r.result || r;
    out.push(check(S, "rt-wt-worker", "WebTransport from a worker", res.error ? "fail" : res.received >= 18 ? "pass" : "warn",
      res.error || `handshake ${res.handshakeMs.toFixed(0)} ms, ${res.received}/${res.sent} datagrams, median ${res.medianMs?.toFixed(2)} ms`,
      "Roblox opens its game connection from engine worker threads, not the page."));
  }
  return out;
}

async function gpuBench(S) {
  const name = "WebGPU render benchmark";
  if (!("gpu" in navigator)) return check(S, "rt-gpu", name, "fail", "WebGPU missing");
  const r = await timed(async () => {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("no adapter");
    const device = await adapter.requestDevice();
    const format = "rgba8unorm";
    const target = device.createTexture({ size: [1280, 720], format, usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const mod = device.createShaderModule({ code: `
      struct U { t: f32 };
      @group(0) @binding(0) var<uniform> u: U;
      struct O { @builtin(position) p: vec4f, @location(0) c: vec3f };
      @vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> O {
        let fi = f32(i); let a = u.t * (0.2 + fract(fi * 0.618) * 2.0) + fi;
        let ctr = vec2f(fract(fi * 0.1234) * 2.0 - 1.0, fract(fi * 0.5678) * 2.0 - 1.0);
        var c = array<vec2f, 3>(vec2f(0.0, 0.02), vec2f(-0.017, -0.01), vec2f(0.017, -0.01));
        let q = c[v]; var o: O;
        o.p = vec4f(ctr + vec2f(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a)), 0.0, 1.0);
        o.c = vec3f(fract(fi * 0.31), fract(fi * 0.71), fract(fi * 0.13)); return o;
      }
      @fragment fn fs(i: O) -> @location(0) vec4f { return vec4f(i.c, 1.0); }` });
    const pipe = device.createRenderPipeline({ layout: "auto", vertex: { module: mod, entryPoint: "vs" }, fragment: { module: mod, entryPoint: "fs", targets: [{ format }] } });
    const ubuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const bind = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ubuf } }] });
    const view = target.createView(), times = [];
    for (let f = 0; f < 61; f++) {
      const s = performance.now();
      device.queue.writeBuffer(ubuf, 0, new Float32Array([f / 60]));
      const enc = device.createCommandEncoder();
      const pass = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
      pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.draw(3, 20000); pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      if (f) times.push(performance.now() - s); // frame 0 includes pipeline warm-up
    }
    device.destroy();
    times.sort((x, y) => x - y);
    return { p50: times[30], p95: times[57], gpu: [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(" ") };
  });
  if (!r.ok) return check(S, "rt-gpu", name, "fail", r.error);
  const { p50, p95, gpu } = r.v;
  return check(S, "rt-gpu", name, p50 < 8 ? "pass" : "warn",
    `${gpu || "GPU"}: 20,000 triangles at 1280×720, ${p50.toFixed(2)} ms per frame (p95 ${p95.toFixed(2)} ms)`,
    "A simple, repeatable load to compare machines and the GPU setting (integrated vs high performance). It is not a Roblox frame-rate prediction.");
}

// Optional: test WebTransport (HTTP/3 = QUIC over UDP) end to end against an
// endpoint Potassium operates (tools/potassium-wt-probe). Roblox's own game
// servers cannot be probed without a real join, but this exercises the same
// browser API, protocol and port class. Configure with
//   diagnostics.html?wt=https://host:port/&wthash=<sha-256 hex, colon-separated>
async function transportChecks() {
  const p = new URLSearchParams(location.search);
  const url = p.get("wt");
  const S = "Network (WebTransport / QUIC)";
  if (!url) return [check(S, "wt", "WebTransport path test", "info", "no test endpoint configured",
    "Needs a Potassium WebTransport endpoint (tools/potassium-wt-probe). The API check above only proves the browser has WebTransport, not that UDP/QUIC passes this network.")];
  if (typeof WebTransport !== "function") return [check(S, "wt", "WebTransport path test", "fail", "API missing")];
  const opts = { requireUnreliable: true };
  const hex = p.get("wthash");
  if (hex) opts.serverCertificateHashes = [{ algorithm: "sha-256", value: new Uint8Array(hex.split(":").map((h) => parseInt(h, 16))) }];
  const out = [];
  const t0 = performance.now();
  let wt;
  try {
    wt = new WebTransport(url, opts);
    await Promise.race([wt.ready, new Promise((_, rej) => setTimeout(() => rej(new Error("no handshake within 8 s (UDP blocked or endpoint down)")), 8000))]);
  } catch (e) {
    try { wt?.close(); } catch { /* */ }
    return [check(S, "wt", "WebTransport handshake", "fail", `${e.message || e} after ${Math.round(performance.now() - t0)} ms`,
      "QUIC over UDP did not get through. Roblox's multiplayer uses the same transport; on this network Web Play would likely load but not connect to game servers.")];
  }
  out.push(check(S, "wt", "WebTransport handshake", "pass", `${Math.round(performance.now() - t0)} ms to ${new URL(url).host}`, "HTTP/3 session over QUIC (UDP) established."));
  // Datagram round trips (unreliable, like Roblox's game packets).
  try {
    const w = wt.datagrams.writable.getWriter(), r = wt.datagrams.readable.getReader();
    const rtts = [];
    for (let i = 0; i < 20; i++) {
      const s = performance.now();
      await w.write(new Uint8Array(200).fill(i));
      const got = await Promise.race([r.read(), new Promise((res) => setTimeout(() => res(null), 1000))]);
      if (got && !got.done) rtts.push(performance.now() - s);
    }
    w.releaseLock(); r.releaseLock();
    rtts.sort((a, b) => a - b);
    const lost = 20 - rtts.length;
    out.push(check(S, "wt-dgram", "Datagram round trips (20 × 200 B)", lost <= 2 ? "pass" : "warn",
      rtts.length ? `median ${rtts[Math.floor(rtts.length / 2)].toFixed(1)} ms, max ${rtts.at(-1).toFixed(1)} ms, lost ${lost}` : "all lost",
      `maxDatagramSize ${wt.datagrams.maxDatagramSize ?? "?"} bytes.`));
  } catch (e) { out.push(check(S, "wt-dgram", "Datagrams", "fail", String(e.message || e))); }
  // Reliable stream echo, 1 MiB.
  try {
    const s = performance.now();
    const bidi = await wt.createBidirectionalStream();
    const w = bidi.writable.getWriter(), r = bidi.readable.getReader();
    const size = 1 << 20;
    const reading = (async () => { let n = 0; while (n < size) { const { done, value } = await r.read(); if (done) break; n += value.length; } return n; })();
    for (let off = 0; off < size; off += 65536) await w.write(new Uint8Array(65536));
    await w.close();
    const n = await reading;
    const sec = (performance.now() - s) / 1000;
    out.push(check(S, "wt-stream", "Stream echo (1 MiB)", n === size ? "pass" : "warn", `${n} bytes back in ${(sec * 1000).toFixed(0)} ms (${((n * 8) / 1e6 / sec).toFixed(0)} Mbit/s each way)`));
  } catch (e) { out.push(check(S, "wt-stream", "Stream echo", "fail", String(e.message || e))); }
  try { wt.close(); } catch { /* */ }
  return out;
}

async function networkBrowserChecks(engine) {
  const out = [];
  const v = await timed(async () => {
    const r = await fetch("https://clientsettingscdn.roblox.com/v2/client-version/WebClientApp", { cache: "no-store", credentials: "omit" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    if (!j.clientVersionUpload) throw new Error("unexpected answer (filter page?)");
    return j;
  });
  out.push(check("Network (this browser's route)", "b-version", "Engine version service", v.ok ? "pass" : "fail",
    v.ok ? `${v.v.version} in ${v.ms} ms` : `${v.error} after ${v.ms} ms`,
    "Fetched by this browser, through whatever proxy Windows or a filter has configured. Same request the engine makes at every start."));
  const base = engine?.web?.engineBase;
  if (base) {
    const c = await timed(async () => {
      const r = await fetch(base + "/audio-processor-fast.js", { cache: "no-store", credentials: "omit" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const t = await r.text();
      if (!t.includes("AudioWorkletProcessor")) throw new Error("unexpected content");
      return t.length;
    });
    out.push(check("Network (this browser's route)", "b-cdn", "Engine CDN (setup.rbxcdn.com)", c.ok ? "pass" : "fail",
      c.ok ? `${c.v} bytes in ${c.ms} ms` : `${c.error} after ${c.ms} ms`, "Where the browser downloads WebClient.wasm and the engine's content."));
  }
  // Opaque (no-cors) requests without credentials: proves the browser can reach
  // the host, not what answered. Possible because this page uses COEP credentialless.
  for (const [host, why] of [["www.roblox.com", "website, sign-in, Play in browser button"], ["play.roblox.com", "Web Play host page"], ["apis.roblox.com", "APIs"], ["gamejoin.roblox.com", "game join"]]) {
    const r = await timed(() => fetch(`https://${host}/`, { mode: "no-cors", credentials: "omit", cache: "no-store" }));
    out.push(check("Network (this browser's route)", "b-" + host, host, r.ok ? "pass" : "fail",
      r.ok ? `reachable in ${r.ms} ms (content not visible to this page)` : `failed after ${r.ms} ms`,
      `${why}. A failure here, with the direct route below also failing, points to the network, not the browser.`));
  }
  return out;
}

async function serverChecks() {
  const out = [];
  if (!(await backend())) {
    out.push(check("Network (direct route)", "netcheck", "Stage-by-stage check (DNS/TCP/TLS/HTTP)", "info", "not available on the website",
      "A web page cannot see DNS, TCP or TLS stages. Optional: run the native tool (potassium.exe --netcheck) on the PC for that detail. The browser-route checks above already show whether Roblox is reachable."));
    return { checks: out, net: null };
  }
  let sys = null;
  try { sys = await api("/api/browsers"); } catch { /* server optional for browser checks */ }
  if (sys) {
    if (sys.cpu) out.push(check("This PC", "cpu", "Processor", "info", sys.cpu, "Compare with Roblox's minimum: 5th-gen Intel Core i5 (2015) or better; all Apple Silicon Macs."));
    const chrome = sys.chrome;
    out.push(check("This PC", "chrome", "Google Chrome installed", chrome ? "pass" : "warn",
      chrome ? `${chrome.version || "version unknown"}` : "not found",
      chrome ? "" : "Roblox's Web Play beta supports Chrome. Other installed browsers: " + (sys.installed.map((b) => `${b.name} ${b.version || ""}`).join(", ") || "none detected") + "."));
  }
  let net;
  try {
    net = await api("/api/netcheck", { timeoutMs: 60000 });
  } catch (e) {
    out.push(check("Network (direct route)", "netcheck", "Stage check", "info", e.message, "Needs potassium.exe running."));
    return { checks: out, net: null };
  }
  for (const h of net.hosts) {
    const stages = ["DNS", "TCP", "TLS", "HTTP"].map((s) => h.stages?.[s]?.ok ? `${s} ✓${h.stages[s].ms != null ? " " + h.stages[s].ms + "ms" : ""}` : h.stages?.[s] ? `${s} ✗` : null).filter(Boolean).join("  ");
    out.push(check("Network (direct route)", "d-" + h.host + h.path, `${h.host}`, h.ok ? "pass" : "fail",
      h.ok ? `${stages}${h.status ? "  · HTTP " + h.status : ""}` : `${h.failedStage} failed: ${h.detail}`, h.purpose));
  }
  out.push(check("Network (direct route)", "d-summary", "Summary", net.failedRequired ? "fail" : "pass", net.summary,
    `Not tested: ${net.notTested}.`));
  const p = net.proxy || {};
  if (p.proxyEnabled || p.autoConfigUrl) {
    out.push(check("Network (direct route)", "proxy", "Windows proxy for this user", "warn",
      [p.proxyEnabled ? `proxy ${p.proxyServer}` : null, p.autoConfigUrl ? `PAC ${p.autoConfigUrl}` : null].filter(Boolean).join(", "),
      "Chrome sends Web Play's traffic through this. Web filters (e.g. Lightspeed) decide here. WebTransport (QUIC) usually cannot pass an explicit proxy."));
  } else {
    out.push(check("Network (direct route)", "proxy", "Windows proxy for this user", "info", "none configured (automatic detection may still apply)"));
  }
  return { checks: out, net };
}

function renderChecks(all) {
  const bySection = new Map();
  for (const c of all) { if (!bySection.has(c.section)) bySection.set(c.section, []); bySection.get(c.section).push(c); }
  sectionsEl.replaceChildren(...[...bySection].map(([name, list]) =>
    el("section.diag", {}, el("h2", {}, name),
      el("table", {}, el("tbody", {}, list.map((c) =>
        el("tr", {},
          el("td.lv", {}, el("span.pill." + c.level, {}, c.level.toUpperCase())),
          el("td.lbl", {}, c.label),
          el("td", {}, el("div", {}, c.value), c.explain ? el("div.muted.small", {}, c.explain) : null))))))));
}

function verdict(all) {
  const blocking = all.filter((c) => c.level === "fail" && !c.section.startsWith("Network"));
  const netFail = all.filter((c) => c.level === "fail" && c.section.startsWith("Network"));
  const browserWarn = all.find((c) => c.id === "browser" && c.level !== "pass");
  let title, text, level;
  if (blocking.length) {
    level = "fail"; title = "This browser cannot run Roblox's web engine as it is.";
    text = "Failed: " + blocking.map((c) => c.label).join(", ") + ".";
  } else if (netFail.length) {
    level = "fail"; title = "This browser can run the engine, but the network does not reach Roblox.";
    text = "Failed: " + netFail.map((c) => c.label).join(", ") + ". This is a network restriction, not a browser problem. Only the network's administrators can allow Roblox; Potassium does not route around filters.";
  } else if (browserWarn) {
    level = "warn"; title = "The engine's technical requirements are met, but Roblox does not support this browser yet.";
    text = browserWarn.explain;
  } else {
    level = "pass"; title = "This browser meets the web engine's technical requirements and reaches Roblox.";
    text = "Whether “Play in browser” appears is decided by Roblox's gradual rollout for your account and its device check; only roblox.com can show that. Multiplayer (WebTransport over UDP 443) is only proven by joining a game.";
  }
  verdictEl.replaceChildren(el("div.verdict." + level, {}, el("strong", {}, title), el("p", {}, text)));
  return { level, title, text };
}

async function run() {
  const btn = document.getElementById("run");
  btn.disabled = true; btn.textContent = "Running…";
  verdictEl.replaceChildren(el("p.muted", {}, "Running checks (the network part takes up to ~10 s)…"));
  const started = new Date();
  let engine = null;
  try { engine = await engineInfo(); } catch { /* shown below */ }
  const { id, checks: b } = await browserChecks(engine);
  const g = await gpuChecks();
  const f = [...featureChecks(), ...(await runtimeChecks())];
  const nb =[...(await networkBrowserChecks(engine)), ...(await transportChecks())];
  const engineChecks = [check("Engine", "engine", "Official Web Play engine", engine?.web?.version ? "info" : "warn",
    engine?.web?.version ? `${engine.web.version} (${engine.web.clientVersionUpload}); Windows client ${engine.windows?.version || "?"}` : "unavailable (clientsettingscdn.roblox.com not reachable)",
    "Roblox ships Web Play weekly, built from the same version as the desktop client. Potassium reads the version; it never downloads or serves the engine.")];
  renderChecks([...engineChecks, ...b, ...g, ...f, ...nb]);
  const s = await serverChecks();
  const all = [...engineChecks, ...b, ...g, ...f, ...nb, ...s.checks];
  renderChecks(all);
  const v = verdict(all);
  report = { tool: "Potassium", version: VERSION, kind: "diagnostics", startedAt: started.toISOString(), finishedAt: new Date().toISOString(),
    verdict: v, browser: id, engine, checks: all, directRoute: s.net, note: "No account data, cookies or personal data are included." };
  window.potassiumReport = report; // for the test scripts in tests/
  exportBtn.disabled = false;
  btn.disabled = false; btn.textContent = "Run again";
}

exportBtn.addEventListener("click", () => {
  if (!report) return;
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `potassium-diagnostics-${report.startedAt.replace(/[:.]/g, "-")}.json` });
  document.body.append(a); a.click(); a.remove();
});

// Optional: measure how fast this browser downloads the real engine binary from
// Roblox's CDN. Streams and discards the bytes (nothing is stored or served).
document.getElementById("speed").addEventListener("click", async (ev) => {
  const btn = ev.currentTarget;
  if (!confirm("Download Roblox's WebClient.wasm (about 100 MB) from setup.rbxcdn.com to measure speed? The data is discarded.")) return;
  btn.disabled = true;
  let engine;
  try { engine = await engineInfo({ withFlags: false }); } catch (e) { btn.textContent = e.message; btn.disabled = false; return; }
  const url = engine?.web?.engineBase + "/WebClient.wasm";
  const t0 = performance.now();
  try {
    const r = await fetch(url, { cache: "no-store", credentials: "omit" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const total = Number(r.headers.get("content-length")) || 0;
    const reader = r.body.getReader();
    let got = 0, first = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (first === null) first = performance.now() - t0;
      got += value.length;
      btn.textContent = `Downloading… ${(got / 1048576).toFixed(0)} MiB`;
    }
    const s = (performance.now() - t0) / 1000;
    const res = { url, bytes: got, declared: total, seconds: +s.toFixed(2), mbps: +((got * 8) / 1e6 / s).toFixed(1), firstByteMs: Math.round(first) };
    btn.textContent = `${(got / 1048576).toFixed(1)} MiB in ${s.toFixed(1)} s (${res.mbps} Mbit/s, first byte ${res.firstByteMs} ms)`;
    if (report) report.engineDownload = res;
    console.log("[Potassium] engine download test", res);
  } catch (e) {
    btn.textContent = "Download failed: " + e.message;
  }
  btn.disabled = false;
});

// Hosts without custom headers (GitHub Pages): get isolation from coi-sw.js,
// reloading once after it takes control. Never loops: one attempt per tab.
async function ensureIsolation() {
  if (self.crossOriginIsolated || !("serviceWorker" in navigator)) return false;
  if (sessionStorage.getItem("potassium.coi")) return false;
  sessionStorage.setItem("potassium.coi", "1");
  try {
    await navigator.serviceWorker.register("coi-sw.js", { scope: "./" });
    await navigator.serviceWorker.ready;
    location.reload();
    return true;
  } catch { return false; }
}

document.getElementById("run").addEventListener("click", run);
if (!(await ensureIsolation())) run();
