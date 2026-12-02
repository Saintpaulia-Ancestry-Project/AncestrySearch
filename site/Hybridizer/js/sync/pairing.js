// Pairing two devices for a direct link, with no server: one device makes an OFFER, shows it as a QR code; the other scans it, makes an ANSWER and sends it
// back (share, paste or a file); the link opens. The pieces without WebRTC are here so Node can test them; the WebRTC link itself is Link (bottom).
//
// The offer and answer are WebRTC session descriptions as text (about 600 to 800 characters): they hold the device's address on the Wi-Fi and a fingerprint of
// its certificate. Anyone who can SEE the code could answer it, so the two screens also show a short check number made from both fingerprints, and data only
// flows after each person has confirmed that the numbers match.

export const CODE_PREFIX = "HYB1:";
const MAX_CODE_CHARS = 12000;

/** The text that goes into the QR code / the answer file: a prefix, then {type, sdp}. */
export const encodeCode = (desc) => CODE_PREFIX + JSON.stringify({ type: desc.type, sdp: desc.sdp });

/**
 * Read a pasted, scanned or loaded code. expected: "offer" or "answer". Throws an Error with a message for the person when it is not one.
 * Also accepts the bare {type, sdp} JSON the earlier test page made.
 */
export function decodeCode(text, expected) {
  let t = String(text ?? "").trim();
  if (!t) throw new Error("There is no code yet.");
  if (t.length > MAX_CODE_CHARS) throw new Error("That text is too long to be a pairing code.");
  if (t.startsWith(CODE_PREFIX)) t = t.slice(CODE_PREFIX.length);
  let o; try { o = JSON.parse(t); } catch (_) { throw new Error("That is not a pairing code. Copy the whole text, or scan the code again."); }
  if (!o || typeof o.sdp !== "string" || (o.type !== "offer" && o.type !== "answer")) throw new Error("That is not a pairing code.");
  if (expected && o.type !== expected) throw new Error(o.type === "offer" ? "That is the first device's code. Choose “Scan the other device's code” on this device, or paste the ANSWER here." : "That is an answer. Paste it on the device that showed the code.");
  if (!/^v=0/.test(o.sdp) || !/a=fingerprint:/.test(o.sdp)) throw new Error("That code is damaged: copy the whole text, or scan it again.");
  return { type: o.type, sdp: o.sdp };
}

/** The certificate fingerprint of a session description (colon-separated hex), or null. */
export function fingerprintOf(sdp) { const m = /a=fingerprint:\S+ ([0-9A-Fa-f:]+)/.exec(String(sdp)); return m ? m[1].toUpperCase() : null; }

/** A six-digit check number ("482 913") both devices compute from the same two fingerprints, whichever is which. Different fingerprints give a different number. */
export async function verificationCode(sdpA, sdpB) {
  const fa = fingerprintOf(sdpA), fb = fingerprintOf(sdpB);
  if (!fa || !fb) throw new Error("The link has no certificate fingerprint to check.");
  const bytes = new TextEncoder().encode([fa, fb].sort().join("|"));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const n = ((hash[0] << 24) | (hash[1] << 16) | (hash[2] << 8) | hash[3]) >>> 0;
  const s = String(n % 1000000).padStart(6, "0");
  return `${s.slice(0, 3)} ${s.slice(3)}`;
}

// ---------------------------------------------------------------- the WebRTC link (browser only)
/** Chrome hides the device's real network address behind a ".local" name unless the page holds microphone permission, and many phones cannot resolve it. Asking (nothing is recorded) shows the real address. */
export async function revealAddress() {
  try {
    const s = await Promise.race([navigator.mediaDevices.getUserMedia({ audio: true }), new Promise((_, rej) => setTimeout(() => rej(new Error("no answer")), 15000))]);
    s.getTracks().forEach((t) => t.stop()); return true;
  } catch (_) { return false; }
}

const gather = (pc) => new Promise((resolve) => {
  if (pc.iceGatheringState === "complete") return resolve();
  const t = setTimeout(resolve, 6000);
  pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); resolve(); } });
});

/**
 * One link. role "starter" makes the offer, "joiner" answers it. onChange(state) is called with
 * { connection, channel, waiting }: `waiting` stays true until the data channel is open; the joiner's connection may say "failed" for a while because the
 * answer has not reached the starter yet (a WhatsApp round trip took 15 s, the link then opened by itself at 99 s): that is NOT given up on.
 */
export class Link {
  constructor(role, { onChange = () => {}, onMessage = () => {}, iceServers = [] } = {}) { this.role = role; this.onChange = onChange; this.onMessage = onMessage; this.iceServers = iceServers; this.pc = null; this.channel = null; this.closed = false; }
  _setup() {
    this.pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc.onconnectionstatechange = () => this._tell();
    this.pc.oniceconnectionstatechange = () => this._tell();
    return this.pc;
  }
  _channel(ch) {
    this.channel = ch; ch.binaryType = "arraybuffer";
    ch.onopen = () => this._tell(); ch.onclose = () => this._tell(); ch.onerror = () => this._tell();
    ch.onmessage = (e) => this.onMessage(e.data);
  }
  _tell() { if (this.closed) return; const open = !!this.channel && this.channel.readyState === "open"; this.onChange({ connection: this.pc ? this.pc.connectionState : "new", channel: this.channel ? this.channel.readyState : "none", open, waiting: !open }); }
  async makeOffer() {
    const pc = this._setup(); this._channel(pc.createDataChannel("sync"));
    await pc.setLocalDescription(await pc.createOffer()); await gather(pc);
    return encodeCode(pc.localDescription);
  }
  async makeAnswer(offerText) {
    const offer = decodeCode(offerText, "offer"), pc = this._setup();
    pc.ondatachannel = (e) => this._channel(e.channel);
    await pc.setRemoteDescription(offer); await pc.setLocalDescription(await pc.createAnswer()); await gather(pc);
    return encodeCode(pc.localDescription);
  }
  async acceptAnswer(answerText) {
    if (!this.pc || this.pc.signalingState !== "have-local-offer") throw new Error("This device is not waiting for an answer.");
    await this.pc.setRemoteDescription(decodeCode(answerText, "answer"));
  }
  /** The six-digit check number, once both descriptions are set. */
  async verification() { return verificationCode(this.pc.localDescription.sdp, this.pc.remoteDescription.sdp); }
  get channelOpen() { return !!this.channel && this.channel.readyState === "open"; }
  close() { this.closed = true; try { if (this.channel) this.channel.close(); } catch (_) { /* gone */ } try { if (this.pc) this.pc.close(); } catch (_) { /* gone */ } }
}
