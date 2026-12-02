// "Link two devices on the same Wi-Fi": a direct connection with no server. One device shows a QR code, the other scans it and sends an answer back
// (share, paste or file); the link opens; both people check that the same six-digit number is on both screens; then each device sends its sync file.
// A received file goes to the usual preview on this page and is only imported when the person chooses Import.
import { h } from "../dom.js";
import { msgOf } from "./common.js";
import { Link, revealAddress, decodeCode } from "../../sync/pairing.js";
import { sendFile, createReceiver, TransferCancelled } from "../../sync/transfer.js";
import { exportSync } from "../../sync/export.js";
import { drawQr, scanQr, cameraAvailable } from "../qr.js";

const mb = (n) => (n / 1048576).toFixed(1);

/** ctx: { loadIntoPreview(blob, name) } shows a received file in the normal import preview. */
export function linkSection(app, ctx) {
  const { repo } = app;
  const root = h("div", { class: "panel linksec" });
  const err = h("div", { class: "bad", role: "alert" }), stage = h("div", {});
  let link = null, abort = null, meConfirmed = false, peerReady = false, sending = false, cancelSend = false, verifyShown = false, answered = false;
  const progressBox = h("div", { role: "status", class: "linkprogress" });

  const photos = h("select", { "aria-label": "What to send over the link" }, h("option", { value: "none" }, "Data only"), h("option", { value: "thumbs", selected: true }, "Thumbnails (small)"), h("option", { value: "all" }, "All photos (large)"));
  const reset = () => { if (abort) abort.abort(); abort = null; if (link) link.close(); link = null; meConfirmed = false; peerReady = false; sending = false; cancelSend = false; verifyShown = false; answered = false; progressBox.replaceChildren(); err.textContent = ""; stage.replaceChildren(intro()); };

  function intro() {
    return h("div", {},
      h("p", {}, "Link this device with another one of yours on the same Wi-Fi, and send the records straight across. No file to move and no internet service in between."),
      h("div", { class: "row" },
        h("button", { onclick: () => start() }, "Show a pairing code"), h("button", { class: "secondary", onclick: () => join() }, "Scan the other device's code")),
      h("label", { class: "f" }, "What to send", photos),
      h("p", { class: "muted small" }, "On one device choose Show a pairing code (a QR code appears); on the other choose Scan. A computer without a camera can show the code; the phone scans it and then sends its answer back."));
  }

  // ---------------------------------------------------------------- the device that SHOWS the code
  async function start() {
    reset();
    stage.replaceChildren(h("p", { class: "muted", role: "status" }, "Your browser may ask to use the microphone. Nothing is recorded: this only lets the browser show this device's address on your Wi-Fi, which the link needs."));
    try {
      await revealAddress();
      link = new Link("starter", { onChange: onLinkChange, onMessage });
      const code = await link.makeOffer();
      const canvas = h("canvas", { class: "qrcanvas", role: "img", "aria-label": "Pairing code as a QR code" });
      await drawQr(canvas, code);
      const answerBox = h("textarea", { class: "link-answer", rows: 3, "aria-label": "Answer from the other device", placeholder: "Paste the answer here", oninput: () => takeAnswer(answerBox.value) });
      const file = h("input", { type: "file", accept: ".txt,text/plain", "aria-label": "Answer file", onchange: async () => { if (file.files[0]) { answerBox.value = (await file.files[0].text()).trim(); takeAnswer(answerBox.value); } } });
      const codeBox = h("textarea", { class: "link-code", rows: 3, readonly: true, "aria-label": "Pairing code as text" }, code);
      stage.replaceChildren(
        h("p", {}, h("b", {}, "1. "), "On the other device choose ", h("b", {}, "Scan the other device's code"), " and point its camera at this code."), canvas,
        h("details", {}, h("summary", {}, "No camera? Use the code as text"), h("p", { class: "muted small" }, "Copy this text to the other device (a message to yourself works) and paste it there."), codeBox,
          h("button", { class: "secondary", onclick: () => copy(code) }, "Copy the code")),
        h("p", {}, h("b", {}, "2. "), "The other device then shows an ", h("b", {}, "answer"), ". Send it back here: it is pasted below, or loaded from a file, and the link opens by itself."),
        answerBox, h("label", { class: "f" }, "or load the answer file", file), h("div", { class: "muted", role: "status", id: "link-state" }, "Waiting for the other device…"),
        h("button", { class: "secondary", onclick: reset }, "Cancel"));
    } catch (e) { err.textContent = msgOf(e); stage.replaceChildren(intro()); }
  }
  async function takeAnswer(text) {
    if (!link || link.role !== "starter" || answered || !text.trim()) return;
    try { await link.acceptAnswer(text); answered = true; setState("Answer received: connecting…"); }
    catch (e) { setState(msgOf(e), true); }
  }

  // ---------------------------------------------------------------- the device that SCANS the code
  async function join() {
    reset();
    const video = h("video", { class: "scanvideo", playsinline: "", muted: true, hidden: true, "aria-label": "Camera" });
    const paste = h("textarea", { class: "link-paste", rows: 3, "aria-label": "Pairing code from the other device", placeholder: "or paste the code text here" });
    const status = h("div", { class: "muted", role: "status" }, "");
    const useBtn = h("button", { class: "secondary", onclick: () => gotCode(paste.value) }, "Use this code");
    abort = new AbortController();
    stage.replaceChildren(h("p", {}, "On the other device choose ", h("b", {}, "Show a pairing code"), ", then point this camera at the QR code."), video, status, paste, useBtn, h("button", { class: "secondary", onclick: reset }, "Cancel"));
    await revealAddress();
    if (cameraAvailable()) {
      scanQr(video, { signal: abort.signal, onStatus: (t) => { status.textContent = t + "… hold the camera steady, about 20 to 30 cm from the other screen."; } })
        .then((text) => { if (text) gotCode(text); }).catch((e) => { status.textContent = "The camera could not be used (" + ((e && e.message) || e) + "). Paste the code text instead."; });
    } else status.textContent = "This device has no camera to use here. Paste the code text instead.";
  }
  async function gotCode(text) {
    try {
      decodeCode(text, "offer");
      if (abort) abort.abort();
      link = new Link("joiner", { onChange: onLinkChange, onMessage });
      const answer = await link.makeAnswer(text);
      const box = h("textarea", { class: "link-answer-out", rows: 3, readonly: true, "aria-label": "Your answer" }, answer);
      stage.replaceChildren(
        h("p", {}, h("b", {}, "Now send this answer back to the other device. "), "Choose Send, then pick a way to send it to yourself (a message app works), and open it on the other device. Or copy it and paste it there."),
        h("div", { class: "row" }, h("button", { onclick: () => shareAnswer(answer) }, "Send my answer…"), h("button", { class: "secondary", onclick: () => copy(answer) }, "Copy the answer")),
        box, h("div", { class: "muted", role: "status", id: "link-state" }, "Waiting for the other device… this can take a minute. Keep this page open."),
        h("button", { class: "secondary", onclick: reset }, "Cancel"));
    } catch (e) { err.textContent = msgOf(e); }
  }
  async function shareAnswer(text) {
    try {
      const f = new File([text], "pairing-answer.txt", { type: "text/plain" });
      if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: "Pairing answer" }); else if (navigator.share) await navigator.share({ text, title: "Pairing answer" }); else throw new Error("Sharing is not available here: use Copy the answer.");
    } catch (e) { if (e && e.name === "AbortError") return; err.textContent = msgOf(e); try { await navigator.clipboard.writeText(text); err.textContent += " The answer was copied instead: paste it into a message to yourself."; } catch (_) { /* leave the message */ } }
  }
  async function copy(text) { try { await navigator.clipboard.writeText(text); app.toast("Copied."); } catch (_) { err.textContent = "Could not copy: select the text and copy it yourself."; } }
  function setState(text, bad = false) { const el = stage.querySelector("#link-state"); if (el) { el.textContent = text; el.className = bad ? "bad" : "muted"; } }

  // ---------------------------------------------------------------- the link is up
  const receiver = createReceiver({
    onProgress: (got, total, name) => showProgress("in", got, total, name),
    onFile: (blob, name) => { showProgress("in", blob.size, blob.size, name, true); ctx.loadIntoPreview(blob, name); app.toast("A file arrived: check the summary below, then choose Import."); },
    onError: (e) => { err.textContent = msgOf(e); },
    onCancel: () => { err.textContent = "The other device cancelled."; showProgress("in", 0, 0, "", false); },
  });
  function onMessage(data) {
    if (typeof data === "string") { try { const m = JSON.parse(data); if (m && m.t === "ready") { peerReady = true; maybeSend(); return; } if (m && m.t === "bye") { err.textContent = "The other device closed the link."; return; } } catch (_) { /* the receiver reports it */ } }
    receiver(data);
  }
  async function onLinkChange(info) {
    if (!link) return;
    if (!info.open) { setState(info.connection === "failed" && link.role === "joiner" ? "Still waiting for the other device… (it needs your answer; this can take a minute)" : info.connection === "connecting" ? "Connecting…" : "Waiting for the other device…"); if (verifyShown && info.channel === "closed") { err.textContent = "The link closed."; } return; }
    if (verifyShown) return; verifyShown = true;
    try { showVerify(await link.verification()); } catch (e) { err.textContent = msgOf(e); }
  }
  function showProgress(dir, got, total, name, done) {
    let row = progressBox.querySelector(".p-" + dir);
    if (!row) { row = h("div", { class: "p-" + dir }); progressBox.append(row); }
    if (!total && !done) { row.replaceChildren(); return; }
    row.replaceChildren(h("div", {}, dir === "in" ? (done ? `Received ${name} (${mb(total)} MB).` : `Receiving ${name}: ${mb(got)} of ${mb(total)} MB`) : (done ? `Sent (${mb(total)} MB).` : `Sending: ${mb(got)} of ${mb(total)} MB`)), done ? null : h("progress", { max: total || 1, value: got }),
      dir === "out" && !done ? h("button", { class: "secondary", onclick: () => { cancelSend = true; } }, "Cancel sending") : null);
  }
  function showVerify(code) {
    const go = h("button", { onclick: () => confirmMatch() }, "Yes, they match");
    stage.replaceChildren(
      h("p", { class: "ok" }, h("b", {}, "Linked.")),
      h("p", {}, "Check that the other device shows the same number:"), h("div", { class: "checknum", "aria-label": "Check number " + code }, code),
      h("p", { class: "muted small" }, "If the numbers differ, someone else may have answered the code: close the link. Nothing is sent until both devices have confirmed."),
      h("div", { class: "row" }, go, h("button", { class: "secondary", onclick: () => { try { if (link && link.channelOpen) link.channel.send(JSON.stringify({ t: "bye" })); } catch (_) { /* closed */ } reset(); } }, "No, close the link")), progressBox);
  }
  function confirmMatch() {
    meConfirmed = true;
    stage.querySelector("button").disabled = true;
    stage.append(h("p", { class: "muted", role: "status", id: "link-wait" }, peerReady ? "Sending…" : "Waiting for the other device to confirm the number…"));
    try { link.channel.send(JSON.stringify({ t: "ready" })); } catch (e) { err.textContent = msgOf(e); return; }
    maybeSend();
  }
  async function maybeSend() {
    if (!meConfirmed || !peerReady || sending || !link) return;
    sending = true; cancelSend = false;
    const wait = stage.querySelector("#link-wait"); if (wait) wait.textContent = "Both devices confirmed.";
    try {
      const o = await exportSync(repo, { mode: "full", photos: photos.value });
      await sendFile(link.channel, o.blob, o.name, { onProgress: (s, t) => showProgress("out", s, t), shouldCancel: () => cancelSend });
      showProgress("out", o.blob.size, o.blob.size, o.name, true);
      stage.append(h("p", {}, "Your records were sent. When the other device has finished too, close the link."), h("button", { class: "secondary", onclick: reset }, "Close the link"));
    } catch (e) { if (!(e instanceof TransferCancelled)) err.textContent = msgOf(e); else showProgress("out", 0, 0, "", false); }
    sending = false;
  }

  reset();
  root.append(h("h2", {}, "Link two devices on the same Wi-Fi"), stage, err);
  return root;
}
