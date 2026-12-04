# W.tv Quality Selector Fix
 
An unofficial userscript that fixes video quality selector crashes on W.tv caused by Vue/Nuxt Proxy objects failing to clone inside the Amazon IVS Player, and (optionally) keeps playback on the highest available quality, including after you switch streams.
 
## Problem
 
W.tv uses Amazon IVS Player embedded in a Nuxt/Vue app. When changing or auto-selecting video quality, the player internally calls `postMessage` to communicate with its Web Worker. The structured clone algorithm used by `postMessage` cannot handle Vue reactive Proxy objects, causing:
 
```
Uncaught DOMException: Proxy object could not be cloned.
```
 
This crashes the quality selector entirely, leaving users stuck on whatever quality was loaded initially.
 
## Solution
 
The script applies fixes at multiple layers to ensure Proxy objects are stripped before they reach any cloning boundary:
 
1. **`structuredClone` wrapper**: catches clone failures and falls back to a JSON round-trip (`JSON.parse(JSON.stringify())`) that produces a guaranteed plain object
2. **IVS worker intercept**: patches `postMessage` on the IVS worker instance directly; upgrades any quality the site sets automatically and retries with a sanitised message on `DOMException`
3. **Quality drift correction**: listens for worker messages and corrects any ABR-driven quality changes back to the highest available, until the user manually selects a quality
4. **Per-stream reset**: the site reuses a single IVS worker across streams, so the script resets its state on every player `load` and re-requests the quality list, which keeps auto high quality working after you switch streams
5. **`localStorage` spoof**: once the best quality is known, `stream-settings` reads return it in the `quality` field so pre-player code paths see the correct value; every other setting (volume, mute state, etc.) is left to the site
6. **UI sync** *(cosmetic)*: the "Auto" badge on the settings button and the checkmark in the quality menu show the quality actually applied, until you pick one yourself
## Installation
 
### Prerequisites
 
A userscript manager extension:
- [Tampermonkey](https://www.tampermonkey.net/) (Chrome, Firefox, Safari, Edge)
- [Greasemonkey](https://www.greasespot.net/) (Firefox)
- [Violentmonkey](https://violentmonkey.github.io/) (Chrome, Firefox, Edge)
### Steps
 
1. Install a userscript manager (if you haven't already)
2. Click one of the following to install:
   - [Version 1.2 - Quality Fix Only](https://github.com/PsycloneTM/WTV-QualityFix/raw/refs/heads/main/WTV%20Quality%20Selector%20Fix.user.js)
   - [Version 2.0 - Quality Fix + Auto High Quality](https://github.com/PsycloneTM/WTV-QualityFix/raw/refs/heads/main/WTV%20Quality%20Selector%20Fix%20+%20Auto%20High%20Quality.user.js)
3. Click "Install" when prompted
## Usage
 
Once installed, the script runs automatically on all `*.w.tv` pages. You should now be able to:
 
- Select video quality without crashes
- Have quality automatically set to the highest available on load, and again each time you switch streams *(Auto High Quality version)*
- Manually change quality at any time and have your selection respected *(Auto High Quality version)*
- See the applied quality in the settings badge and quality menu instead of "Auto" *(Auto High Quality version)*
Volume and mute are handled entirely by the site.
 
## Technical Details
 
- **Runs at**: `document-start` (before page loads, ensuring patches are in place before IVS initialises)
- **Permissions**: none (`@grant none`; the script runs in the page context so it can patch `Worker`, `structuredClone` and `Storage`)
- **Matches**: All W.tv domains (`*://*.w.tv/*`)
- **License**: MIT
## Compatibility
 
- ✅ Firefox
- ✅ Chrome/Chromium browsers
- ✅ Edge
- ✅ Safari (with Tampermonkey)
## How It Works
 
### Root cause
 
The crash originates deep inside IVS Player's worker bridge:
 
```
setQuality → internal postMessage → Web Worker
                                        ↑
                          Vue Proxy can't be cloned here
                          → DOMException thrown
```
 
### Fix layer 1: `structuredClone`
 
```javascript
window.structuredClone = (o, opts) => {
    try {
        return _clone(o, opts);
    } catch {
        return dp(o); // JSON round-trip strips Proxy wrappers
    }
};
```
 
### Fix layer 2: IVS worker intercept
 
`postMessage` is patched on the IVS worker instance directly. A `setQuality` call made by the page is treated as automatic and upgraded to the highest quality, unless it arrives more than 2 seconds after the script's own call, in which case it is treated as a manual selection and left alone. On `DOMException`, the message is sanitised and retried:
 
```javascript
w.postMessage = function (msg, transfer) {
    try {
        const c = dp(msg);
        if (c?.funcName === "setQuality" && q.length) {
            if (sent && Date.now() - last > GRACE_MS) {
                manual = true;          // real manual change
            } else {
                c.args[0] = dp(q[0]);   // automatic call, force best
            }
        }
        if (c?.funcName === "load") reset();
        return post(c, transfer || []);
    } catch (e) {
        if (e instanceof DOMException) return post(dp(msg), transfer || []);
        throw e;
    }
};
```
 
### Fix layer 3: Quality drift correction
 
Worker messages are monitored for quality events. When the quality list arrives it is applied immediately, and if the player later drifts away from the best quality via ABR before the user has made a manual selection, the script corrects it:
 
```javascript
w.addEventListener("message", (evt) => {
    const { key, value } = dp(evt.data).arg ?? {};
    if (key === "qualities") { q = value; fresh = true; manual = false; send(); }
    else if (key === "quality" && !manual && value.name !== best.name) send();
});
```
 
Once the user manually changes quality via the selector, `manual` is set to `true` and drift correction stops, leaving full control to the user.
 
### Fix layer 4: Per-stream reset
 
W.tv keeps one IVS worker alive and sends a new `load` message whenever you open another stream. Each `load` clears the script's per-stream state and polls `getQualities` every 500 ms (15 s timeout) until a fresh quality list arrives. The new list is then applied exactly like the first one.
 
### Fix layer 5: `localStorage` spoof
 
```javascript
Storage.prototype.getItem = function (key) {
    const raw = _getItem.apply(this, arguments);
    if (key !== "stream-settings" || !best) return raw;
    try {
        return JSON.stringify({ ...(raw ? JSON.parse(raw) : {}), quality: best });
    } catch {
        return raw;
    }
};
```
 
Only the `quality` field is replaced. Volume, mute state and any other stored settings pass through untouched.
 
### Fix layer 6: UI sync
 
Because the script talks to the worker directly, the page's own state still says "Auto". A `MutationObserver` rewrites the badge text and moves the menu's checkmark to the row matching the applied quality. This is purely visual and stops as soon as you select a quality manually.
 
## Troubleshooting
 
**Script not working?**
- Ensure your userscript manager is enabled
- Check the script is enabled in your userscript manager's dashboard
- Verify you're on a `*.w.tv` domain
- Hard refresh the page (`Ctrl+Shift+R` / `Cmd+Shift+R`)
- Open the browser console (`F12`) and check for errors
**`403` on `/join` in the console?**
This is a request made by the site to its own API and is unrelated to the script.
 
**Still having issues?**
- Open the browser console (`F12`)
- Look for any messages related to `DOMException` or `Proxy`
- [Report an issue](https://github.com/PsycloneTM/WTV-QualityFix/issues) and include the full console output and the stream URL
## Contributing
 
Contributions are welcome! Please feel free to submit issues or pull requests.
 
## License
 
MIT License. See [LICENSE](LICENSE) for details.
 
## Author
 
**CycloneTM**
 
## Changelog
 
### v2.0
- Fixed auto high quality only working on the first stream: player state now resets on every `load`, and the quality list is re-requested until a fresh one arrives
- Manual selection is detected as a `setQuality` call more than 2 seconds after the script's own, so the page's automatic calls on stream start are no longer mistaken for a manual choice
- Clears the previous stream's quality when a new IVS worker is created
- Settings badge and quality menu checkmark now show the applied quality instead of "Auto"
- `localStorage` spoof now only replaces the `quality` field of `stream-settings`; volume and mute state are no longer overwritten with defaults
- Trimmed the script: no console logging, no extra navigation or `terminate` hooks
### v1.8
- Fixed audio bug where volume and mute state were being overwritten on load
- `localStorage` spoof now only patches the `quality` field; all other settings (volume, mute state, etc.) are left entirely to the site's own logic
### v1.5
- Auto high quality now only applies on initial load. Manual quality changes via the selector are fully respected and no longer overridden
- Drift correction disabled once the user has made a manual quality selection
 
### v1.4
- Replaced `Worker.prototype.postMessage` patching with a per-instance IVS worker intercept for more targeted and reliable interception
- Added IVS worker message listener to detect quality list and drift events, auto-correcting any ABR quality changes back to the highest available
- Added polling on `load` to request qualities from the worker if not yet received, with a 15 s timeout to avoid indefinite polling
- Updated `localStorage` spoof to dynamically reflect the best known quality rather than a hardcoded preset
- Removed all console logging for a cleaner, release-ready build
### v1.3
- Added `Worker.prototype.postMessage` interception to fix the root crash path (`setQuality → postMessage → DOMException`)
- Added `player.setQuality` wrapper in Auto High Quality version to deproxy quality objects before they enter IVS
- Added IVS player instance polling (Auto High Quality version) to handle async Nuxt initialisation
- Improved `structuredClone` fallback with a final `return obj` safety net
### v1.2
- Refactored `deproxy` helper for reuse across all fix layers
- Extended `structuredClone` wrapper with additional fallback
### v1.1
- Added auto high quality feature
- Forces highest available playback quality by default
### v1.0
- Initial release
- Basic Proxy clone error fix via `structuredClone` wrapper
---
 
**Disclaimer**: This is an unofficial userscript and is not affiliated with or endorsed by W.tv.
 
