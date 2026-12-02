// A plain script (not a module, so it runs even when the app's modules fail to load). If the app has not drawn its first screen after a few
// seconds, "Loading..." is replaced by an explanation and two ways out. The usual cause is the browser mixing old cached files with new ones
// right after an update (the server lets browsers reuse a file for 10 minutes). The notice sits INSIDE <main>, so the app wipes it by itself
// the moment it draws its first screen: a slow start only shows it for a moment.
// It must stay a separate file: the page's security policy does not allow inline scripts.
(function () {
  var DELAY_MS = 8000, firstError = "";
  function note(msg) { if (!firstError && msg) firstError = String(msg).slice(0, 300); }
  window.addEventListener("error", function (e) { note(e && (e.message || (e.target && e.target.src && "Could not load " + e.target.src))); }, true);
  window.addEventListener("unhandledrejection", function (e) { note(e && e.reason && (e.reason.message || e.reason)); });

  function el(tag, text, attrs) {
    var n = document.createElement(tag);
    if (text) n.textContent = text;
    for (var k in attrs || {}) n.setAttribute(k, attrs[k]);
    return n;
  }

  /** Fetch every file of the app again, ignoring the browser's stored copies (this refreshes them), then reload. */
  function freshReload(button, status) {
    button.disabled = true;
    status.textContent = "Fetching fresh copies of the app files…";
    var base = new URL("./", location.href);
    var plain = function (u) { return fetch(u, { cache: "reload" }).catch(function () {}); };
    fetch(new URL("precache.json", base), { cache: "reload" })
      .then(function (r) { return r.json(); })
      .then(function (list) {
        var urls = (list.files || []).map(function (f) { return new URL(f, base).href; }).concat([base.href, new URL("sw.js", base).href]);
        return Promise.all(urls.map(plain));
      })
      .catch(function () { /* offline or no list: the reload below still tries */ })
      .then(function () { location.reload(); });
  }

  /** Remove the service worker and the app's stored copy (not the records), then reload. Works without any of the app's own code. */
  function removeCopy(button, status) {
    button.disabled = true;
    status.textContent = "Removing the saved copy of the app…";
    var done = function () { location.reload(); };
    var p = Promise.resolve();
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      p = navigator.serviceWorker.getRegistrations().then(function (regs) { return Promise.all(regs.map(function (r) { return r.unregister(); })); });
    }
    if (window.caches && caches.keys) {
      p = p.then(function () { return caches.keys(); }).then(function (names) {
        return Promise.all(names.filter(function (n) { return n.indexOf("hybridizer-") === 0; }).map(function (n) { return caches.delete(n); }));
      });
    }
    p.then(done, done);
  }

  function show() {
    var main = document.getElementById("main"), waiting = document.getElementById("loading");
    if (!main || !waiting || !main.contains(waiting)) return;          // the app has drawn something: nothing to say
    var box = el("div", "", { "class": "warn", role: "alert", id: "boot-watchdog" });
    var head = el("p"); head.appendChild(el("strong", "The app has not started.")); box.appendChild(head);      // no style attribute: the security policy blocks them
    box.appendChild(el("p", "This often happens right after an update, when the browser still holds older copies of some files. Your crosses and seedlings are stored separately and are not touched."));
    var status = el("p", "", { "class": "muted", role: "status" });
    var fix = el("button", "Fetch fresh files and reload", { type: "button" });
    var remove = el("button", "Remove the saved copy of the app and reload", { type: "button", "class": "secondary" });
    fix.addEventListener("click", function () { freshReload(fix, status); });
    remove.addEventListener("click", function () { removeCopy(remove, status); });
    var row = el("p");
    row.appendChild(fix); row.appendChild(document.createTextNode(" ")); row.appendChild(remove);
    box.appendChild(row);
    box.appendChild(status);
    box.appendChild(el("p", "Keyboard shortcut for the same thing: Ctrl+Shift+R (Cmd+Shift+R on a Mac).", { "class": "muted small" }));
    if (firstError) box.appendChild(el("p", "Technical detail: " + firstError, { "class": "muted small" }));
    waiting.parentNode.insertBefore(box, waiting.nextSibling);
  }

  setTimeout(show, DELAY_MS);
})();
