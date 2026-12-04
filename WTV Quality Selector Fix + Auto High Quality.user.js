// ==UserScript==
// @name         WTV Quality Selector Fix + Auto High Quality
// @namespace    http://tampermonkey.net/
// @version      2.0
// @description  Forces playback quality to the highest available on w.tv
// @author       CycloneTM
// @match        *://*.w.tv/*
// @grant        none
// @run-at       document-start
// @updateURL    https://github.com/PsycloneTM/WTV-QualityFix/raw/refs/heads/main/WTV%20Quality%20Selector%20Fix%20+%20Auto%20High%20Quality.user.js
// @downloadURL  https://github.com/PsycloneTM/WTV-QualityFix/raw/refs/heads/main/WTV%20Quality%20Selector%20Fix%20+%20Auto%20High%20Quality.user.js
// @license      MIT
// ==/UserScript==

(function () {
  "use strict";

  const GRACE_MS = 2000;
  const dp = (o) => {
    try {
      return JSON.parse(JSON.stringify(o));
    } catch {
      return o;
    }
  };

  const _clone = window.structuredClone;
  window.structuredClone = (o, opts) => {
    try {
      return _clone(o, opts);
    } catch {
      return dp(o);
    }
  };

  let best = null,
    label = null,
    queued = false;

  const _getItem = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) {
    if (key !== "stream-settings" || !best) return _getItem.apply(this, arguments);
    return JSON.stringify({ volume: 50, isMuted: false, quality: best });
  };

  const rowText = (r) => r.querySelector("span.body-semibold")?.textContent.trim();

  function fixUI() {
    queued = false;
    document.querySelectorAll('span[data-testid="ui-badge"]').forEach((b) => {
      const t = b.querySelector("span.transform-gpu");
      if (!t || b.previousElementSibling?.tagName !== "BUTTON") return;
      const s = t.textContent.trim();
      if (label && (s === "Auto" || (b.dataset.wtvq && s !== label))) {
        t.textContent = label;
        b.dataset.wtvq = "1";
      }
    });
    document.querySelectorAll('[role="dialog"][data-slot="content"]').forEach((m) => {
      const rows = [...m.querySelectorAll("div.cursor-pointer")];
      const auto = rows.find((r) => rowText(r) === "Auto");
      if (!auto) return;
      m.querySelectorAll("[data-wtvq-check]").forEach((c) => {
        const r = c.closest("div.cursor-pointer");
        if (!label || !r || rowText(r) !== label) c.remove();
      });
      const lbl = auto.querySelector("label");
      if (!lbl) return;
      const target = label && rows.find((r) => rowText(r) === label);
      lbl.style.display = target ? "none" : "";
      if (target && !target.querySelector("[data-wtvq-check]")) {
        const copy = lbl.parentElement.cloneNode(true);
        copy.dataset.wtvqCheck = "1";
        copy.querySelector("label").style.display = "";
        target.appendChild(copy);
      }
    });
  }
  const queueFix = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(fixUI);
  };
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver(queueFix).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    queueFix();
  });

  const _Worker = window.Worker;
  window.Worker = function (url, opts) {
    const w = new _Worker(url, opts);
    if (!String(url).includes("ivs")) return w;

    best = label = null;
    queueFix();
    const post = w.postMessage.bind(w);
    let q = [],
      sent = false,
      manual = false,
      fresh = false,
      last = 0,
      timer;

    const send = () => {
      if (!q.length) return;
      best = dp(q[0]);
      sent = true;
      last = Date.now();
      label = best.name;
      queueFix();
      post({ id: 0, funcName: "setQuality", args: [best, false] });
    };

    const reset = () => {
      sent = manual = fresh = false;
      clearInterval(timer);
      const t0 = Date.now();
      timer = setInterval(() => {
        if (fresh || Date.now() - t0 > 15000) return clearInterval(timer);
        post({ id: 0, funcName: "getQualities" });
      }, 500);
    };

    w.addEventListener("message", (evt) => {
      try {
        const d = dp(evt.data);
        if (d?.type !== 12) return;
        const { key, value } = d.arg ?? {};
        if (key === "qualities" && Array.isArray(value) && value.length) {
          q = value;
          fresh = true;
          manual = false;
          send();
        } else if (key === "quality" && value?.name && best && !manual && value.name !== best.name) {
          send();
        }
      } catch {}
    });

    w.postMessage = function (msg, transfer) {
      try {
        const c = dp(msg);
        if (c?.funcName === "setQuality" && q.length) {
          if (sent && Date.now() - last > GRACE_MS) {
            manual = true;
            label = null;
            queueFix();
          } else {
            c.args[0] = dp(q[0]);
          }
        }
        if (c?.funcName === "load") reset();
        return post(c, transfer || []);
      } catch (e) {
        if (e instanceof DOMException) return post(dp(msg), transfer || []);
        throw e;
      }
    };
    return w;
  };
})();
