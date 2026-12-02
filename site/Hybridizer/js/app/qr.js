// QR codes for the pairing code: drawing one on a canvas (no inline styles or markup, so the app's security policy is untouched) and reading one with the camera.
// The two small libraries (qrcode-generator, MIT; jsQR, Apache-2.0) are in ../vendor and are only fetched when this is first used.
function loadScript(src) { return new Promise((resolve, reject) => { const s = document.createElement("script"); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error("Could not load " + src)); document.head.append(s); }); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Draw text as a QR code (error correction L, so a 700 to 800 character pairing code stays readable) on a canvas. Returns the number of modules per side. */
export async function drawQr(canvas, text) {
  if (!window.qrcode) await loadScript("../vendor/qrcode.min.js");
  const q = window.qrcode(0, "L"); q.addData(text, "Byte"); q.make();
  const n = q.getModuleCount(), scale = 6, margin = 4, size = (n + 2 * margin) * scale;
  canvas.width = size; canvas.height = size;
  const cx = canvas.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, size, size); cx.fillStyle = "#000";      // always black on white, whatever the theme
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) cx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
  return n;
}

/** Read a QR code from a canvas (used by the tests, and for a photo of a code). Returns the text or null. */
export async function readQrFromCanvas(canvas) {
  if (!window.jsQR) await loadScript("../vendor/jsQR.js");
  const cx = canvas.getContext("2d", { willReadFrequently: true }), d = cx.getImageData(0, 0, canvas.width, canvas.height), r = window.jsQR(d.data, d.width, d.height);
  return r ? r.data : null;
}

/** Whether this browser can ask for a camera at all. */
export const cameraAvailable = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

/**
 * Show the camera in `video` and resolve with the first QR code's text. signal (AbortController) stops it; the camera is always released.
 * Uses the browser's own reader when there is one, else jsQR.
 */
export async function scanQr(video, { signal, onStatus = () => {} } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  try {
    video.srcObject = stream; video.hidden = false; await video.play();
    const det = window.BarcodeDetector ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null;
    if (!det && !window.jsQR) await loadScript("../vendor/jsQR.js");
    const cv = document.createElement("canvas"), cx = cv.getContext("2d", { willReadFrequently: true });
    onStatus(det ? "Scanning with the built-in reader" : "Scanning");
    while (!(signal && signal.aborted)) {
      await sleep(150); if (!video.videoWidth) continue;
      try {
        if (det) { const r = await det.detect(video); if (r.length) return r[0].rawValue; }
        else { cv.width = video.videoWidth; cv.height = video.videoHeight; cx.drawImage(video, 0, 0); const d = cx.getImageData(0, 0, cv.width, cv.height), r = window.jsQR(d.data, d.width, d.height); if (r) return r.data; }
      } catch (_) { /* a bad frame: try the next one */ }
    }
    return null;
  } finally { stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; video.hidden = true; }
}
