// Worker side of the runtime checks in diagnostics.js (from research/independent-webclient/poc).
// Mirrors two things Roblox's engine does from its pthread workers: blocking on
// shared memory with Atomics.wait, and opening WebTransport sessions.
self.onmessage = async (e) => {
  const m = e.data;
  if (m.kind === "pingpong") {
    const a = new Int32Array(m.sab); // [0]: main writes odd, worker writes even
    postMessage({ kind: "started" });
    for (let i = 0; i < m.rounds; i++) {
      if (Atomics.wait(a, 0, 2 * i, 2000) === "timed-out") { postMessage({ kind: "pingpong", ok: false, at: i }); return; }
      Atomics.store(a, 0, 2 * i + 2);
      Atomics.notify(a, 0);
    }
    postMessage({ kind: "pingpong", ok: true });
  } else if (m.kind === "wt") {
    postMessage({ kind: "wt", result: await wtTest(m.url, m.hash) });
  }
};

async function wtTest(url, hashHex) {
  if (typeof WebTransport !== "function") return { error: "WebTransport is not available inside workers" };
  const opts = { requireUnreliable: true };
  if (hashHex) opts.serverCertificateHashes = [{ algorithm: "sha-256", value: new Uint8Array(hashHex.split(":").map((h) => parseInt(h, 16))) }];
  const t0 = performance.now();
  let wt;
  try {
    wt = new WebTransport(url, opts);
    await Promise.race([wt.ready, new Promise((_, r) => setTimeout(() => r(new Error("no handshake within 8 s")), 8000))]);
  } catch (err) { try { wt?.close(); } catch { /* */ } return { error: String(err.message || err) }; }
  const handshakeMs = performance.now() - t0;
  const w = wt.datagrams.writable.getWriter(), rd = wt.datagrams.readable.getReader();
  const rtts = [];
  for (let i = 0; i < 20; i++) {
    const s = performance.now();
    await w.write(new Uint8Array(200).fill(i));
    const r = await Promise.race([rd.read(), new Promise((res) => setTimeout(() => res(null), 1000))]);
    if (r && r.value) rtts.push(performance.now() - s);
  }
  try { wt.close(); } catch { /* */ }
  rtts.sort((a, b) => a - b);
  return { handshakeMs, sent: 20, received: rtts.length, medianMs: rtts[rtts.length >> 1] ?? null };
}
