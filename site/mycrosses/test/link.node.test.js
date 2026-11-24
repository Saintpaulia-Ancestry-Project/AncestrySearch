// The direct link without WebRTC: the file transfer protocol (against a fake data channel with a real queue) and the pairing codes.
import test from "node:test";
import assert from "node:assert/strict";
import { sendFile, createReceiver, cleanName, CHUNK_BYTES, HIGH_WATER, MAX_FILE_BYTES, TransferCancelled } from "../js/sync/transfer.js";
import { encodeCode, decodeCode, fingerprintOf, verificationCode, CODE_PREFIX } from "../js/sync/pairing.js";

/** Two ends of a pretend data channel: what is sent waits in a queue (counted in bufferedAmount) and is delivered a little at a time, like a slow network. */
function pair({ drain = 256 * 1024 } = {}) {
  const a = { readyState: "open", bufferedAmount: 0, bufferedAmountLowThreshold: 0, onbufferedamountlow: null, maxQueued: 0, queue: [], send(d) { this.queue.push(d); this.bufferedAmount += typeof d === "string" ? d.length : d.byteLength; this.maxQueued = Math.max(this.maxQueued, this.bufferedAmount); } };
  const b = { onmessage: null };
  const timer = setInterval(() => {
    let budget = drain;
    while (a.queue.length && budget > 0) { const d = a.queue.shift(), n = typeof d === "string" ? d.length : d.byteLength; a.bufferedAmount -= n; budget -= n; b.onmessage && b.onmessage(d); }
    if (a.bufferedAmount <= a.bufferedAmountLowThreshold && a.onbufferedamountlow) a.onbufferedamountlow();
  }, 1);
  return { a, b, stop: () => clearInterval(timer) };
}
const bytes = (n) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = (i * 31 + 7) & 255; return u; };

test("a file goes over in 64 KB pieces, never more than the high-water mark is queued, and arrives byte for byte", async () => {
  const { a, b, stop } = pair(); const src = bytes(3 * 1024 * 1024 + 123), seen = [];
  const got = await new Promise((resolve, reject) => {
    const rx = createReceiver({ onProgress: (g, t) => seen.push([g, t]), onFile: (blob, name) => resolve({ blob, name }), onError: reject });
    b.onmessage = rx;
    sendFile(a, new Blob([src]), "my-hybridizer-test.zip", { }).catch(reject);
  });
  stop();
  assert.equal(got.name, "my-hybridizer-test.zip");
  assert.deepEqual(new Uint8Array(await got.blob.arrayBuffer()), src);
  assert.ok(a.maxQueued <= HIGH_WATER + CHUNK_BYTES + 200, `the queue stayed small (max ${a.maxQueued})`);
  assert.ok(a.queue.length === 0 && a.bufferedAmount === 0);
  assert.equal(seen[0][0], 0); assert.deepEqual(seen.at(-1), [src.length, src.length]);
  assert.ok(seen.every(([g, t]) => g <= t));
});

test("an empty file, and the pieces are 64 KB", async () => {
  const { a, b, stop } = pair();
  const sizes = []; const orig = a.send.bind(a); a.send = (d) => { if (typeof d !== "string") sizes.push(d.byteLength); orig(d); };
  const blob = await new Promise((resolve, reject) => { b.onmessage = createReceiver({ onFile: (x) => resolve(x), onError: reject }); sendFile(a, new Blob([bytes(CHUNK_BYTES * 2 + 5)]), "x.zip").catch(reject); });
  assert.deepEqual(sizes, [CHUNK_BYTES, CHUNK_BYTES, 5]); assert.equal(blob.size, CHUNK_BYTES * 2 + 5);
  const empty = await new Promise((resolve, reject) => { b.onmessage = createReceiver({ onFile: (x) => resolve(x), onError: reject }); sendFile(a, new Blob([]), "e.zip").catch(reject); });
  assert.equal(empty.size, 0); stop();
});

test("cancel: the sender stops and tells the receiver, who drops the partial file", async () => {
  const { a, b, stop } = pair({ drain: 64 * 1024 }); let cancelled = false, files = 0, n = 0;
  b.onmessage = createReceiver({ onFile: () => files++, onCancel: () => { cancelled = true; }, onError: (e) => { throw e; } });
  await assert.rejects(() => sendFile(a, new Blob([bytes(2 * 1024 * 1024)]), "big.zip", { shouldCancel: () => ++n > 6 }), TransferCancelled);
  for (let i = 0; i < 100 && !cancelled; i++) await new Promise((r) => setTimeout(r, 20));          // the cancel message waits behind what is already queued
  stop();
  assert.equal(cancelled, true); assert.equal(files, 0);
});

test("a closed link, a missing header, extra data, a short file and rubbish are all reported, never half-imported", async () => {
  const closed = { readyState: "closed", bufferedAmount: 0, send() {} };
  await assert.rejects(() => sendFile(closed, new Blob([bytes(100000)]), "x"), /closed/);
  const errs = []; const rx = createReceiver({ onFile: () => errs.push("FILE"), onError: (e) => errs.push(e.message) });
  rx(new Uint8Array(10).buffer);                                           // data before a header
  rx(JSON.stringify({ t: "file", name: "a", size: 4 })); rx(new Uint8Array(5).buffer);       // more than announced
  rx(JSON.stringify({ t: "file", name: "a", size: 10 })); rx(new Uint8Array(4).buffer); rx(JSON.stringify({ t: "end" }));   // short
  rx("not json"); rx(JSON.stringify({ t: "file", name: "a", size: MAX_FILE_BYTES + 1 })); rx(JSON.stringify({ t: "file", name: "a", size: -1 })); rx(JSON.stringify({ t: "end" }));
  assert.ok(!errs.includes("FILE"));
  assert.equal(errs.length, 7, errs.join(" | "));
  assert.match(errs[0], /before the file was announced/); assert.match(errs[1], /More data/); assert.match(errs[2], /incomplete/); assert.match(errs[3], /does not understand/); assert.match(errs[4], /too large/);
  let ok = null; const rx2 = createReceiver({ onFile: (b) => { ok = b; } }); rx2(JSON.stringify({ t: "hello-from-a-newer-version" })); rx2(JSON.stringify({ t: "file", name: "n", size: 1 })); rx2(new Uint8Array(1).buffer); rx2(JSON.stringify({ t: "end" }));
  assert.equal(ok.size, 1, "unknown message types are ignored");
});

test("file names are made safe", () => {
  assert.equal(cleanName("../../etc/passwd"), ".._.._etc_passwd"); assert.equal(cleanName('a\u0000b:c*"d.zip'), "ab_c_d.zip");
  assert.equal(cleanName(""), "file"); assert.equal(cleanName(null), "file"); assert.equal(cleanName("x".repeat(500)).length, 120);
});

const SDP = (fp, extra = "") => `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\na=fingerprint:sha-256 ${fp}\r\n${extra}`;
const FA = "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99", FB = FA.replace("AA:BB", "12:34");

test("pairing codes: written with a prefix, read back, and anything else is refused with a message a person can use", () => {
  const offer = { type: "offer", sdp: SDP(FA) };
  const text = encodeCode(offer); assert.ok(text.startsWith(CODE_PREFIX));
  assert.deepEqual(decodeCode(text, "offer"), offer);
  assert.deepEqual(decodeCode("  " + text + "\n", "offer"), offer, "spaces around a pasted code do not matter");
  assert.deepEqual(decodeCode(JSON.stringify(offer), "offer"), offer, "the bare JSON of the test page is accepted");
  assert.throws(() => decodeCode(text, "answer"), /first device's code|answer/i);
  assert.throws(() => decodeCode(encodeCode({ type: "answer", sdp: SDP(FB) }), "offer"), /answer/i);
  for (const bad of ["", "hello", "HYB1:{", JSON.stringify({ type: "offer" }), JSON.stringify({ type: "pranswer", sdp: SDP(FA) }), JSON.stringify({ type: "offer", sdp: "v=1" }), JSON.stringify({ type: "offer", sdp: "v=0\r\n" }), "x".repeat(20000)])
    assert.throws(() => decodeCode(bad, "offer"), Error, JSON.stringify(bad).slice(0, 30));
});

test("check number: the same on both devices whichever is which, six digits, and it changes when a certificate does", async () => {
  const a = SDP(FA), b = SDP(FB);
  assert.equal(fingerprintOf(a), FA);
  const x = await verificationCode(a, b), y = await verificationCode(b, a);
  assert.match(x, /^\d{3} \d{3}$/); assert.equal(x, y);
  const c = SDP(FA.replace("AA:BB:CC", "AB:BB:CC"));
  assert.notEqual(await verificationCode(c, b), x, "a different certificate (someone in the middle) gives a different number");
  await assert.rejects(() => verificationCode("v=0", b), /fingerprint/);
});
