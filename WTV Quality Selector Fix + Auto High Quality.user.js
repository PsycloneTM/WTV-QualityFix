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
    const raw = _getItem.apply(this, arguments);
    if (key !== "stream-settings" || !best) return raw;
    try {
      return JSON.stringify({ ...(raw ? JSON.parse(raw) : {}), quality: best });
    } catch {
      return raw;
    }
  };

  const CHECK =
    '<div data-wtvq-check class="gap-primitive-8 flex items-center"><label class="group/radio flex items-center gap-3 cursor-pointer select-none">' +
    '<span class="relative shrink-0 flex items-center justify-center w-component-radiobutton-md h-component-radiobutton-md rounded-components-radiobutton border-md border-solid transition-colors duration-150 bg-complementary-radiobutton-selected-default border-transparent">' +
    '<span class="inline-flex items-center justify-center shrink-0 size-4 text-complementary-radiobutton-selected-fg">' +
    '<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" role="img" class="size-4" width="1em" height="1em" viewBox="0 0 24 24">' +
    '<path d="M5.36328 11.7383C5.01206 12.0897 5.01219 12.6593 5.36328 13.0107L9.11621 16.7647C9.28496 16.9334 9.51429 17.0273 9.75293 17.0274C9.99156 17.0274 10.2209 16.9334 10.3896 16.7647L18.6465 8.50782C18.998 8.15635 18.998 7.58585 18.6465 7.23438C18.295 6.88291 17.7245 6.88291 17.373 7.23438L9.75293 14.8545L6.63672 11.7383C6.28525 11.3868 5.71475 11.3868 5.36328 11.7383Z" fill="currentColor"/>' +
    "</svg></span></span></label></div>";

  const rowText = (r) => r.querySelector("span.body-semibold")?.textContent.trim();

  function fixUI() {
    queued = false;
    document.querySelectorAll('span[data-testid="ui-badge"]').forEach((b) => {
      const t = b.querySelector("span.transform-gpu");
      if (!t || b.previousElementSibling?.tagName !== "BUTTON") return;
      const s = t.textContent.trim();
      if (label && s !== label && /^(Auto|\d{3,4}p\d*)?$/.test(s)) t.textContent = label;
    });
    document.querySelectorAll('[role="dialog"][data-slot="content"]').forEach((m) => {
      const rows = [...m.querySelectorAll("div.cursor-pointer")];
      if (!rows.some((r) => rowText(r) === "Auto")) return; // not the quality menu
      const target = label && rows.find((r) => rowText(r) === label);
      m.querySelectorAll("[data-wtvq-check]").forEach((c) => {
        if (c.closest("div.cursor-pointer") !== target) c.remove();
      });
      const v = target ? "none" : "";
      [...m.querySelectorAll("label")]
        .filter((l) => !l.closest("[data-wtvq-check]"))
        .forEach((l) => {
          if (l.style.display !== v) l.style.display = v;
        });
      if (target && !target.querySelector("[data-wtvq-check]"))
        target.insertAdjacentHTML("beforeend", CHECK);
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
