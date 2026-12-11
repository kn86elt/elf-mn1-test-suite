// Fullscreen API, also under the webkit names (Safari before 16.4).

const root = () => document.documentElement;

export const fullscreenElement = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
export const fullscreenSupported = () => !!(root().requestFullscreen ?? root().webkitRequestFullscreen);

/** Resolves true when the request was accepted. Call inside a user gesture. */
export async function enterFullscreen() {
  const request = root().requestFullscreen ?? root().webkitRequestFullscreen;
  if (!request) return false;
  if (fullscreenElement()) return true;
  try { await request.call(root(), { navigationUI: 'hide' }); return true; } catch { return false; }
}

export function exitFullscreen() {
  if (!fullscreenElement()) return;
  const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
  try { Promise.resolve(exit?.call(document)).catch(() => {}); } catch { /* already left */ }
}

export function onFullscreenChange(listener) {
  const event = 'onfullscreenchange' in document ? 'fullscreenchange' : 'webkitfullscreenchange';
  document.addEventListener(event, listener);
}

// Whether the 3D demo starts in fullscreen (display tests always do, audio tests never).
const DEMO_KEY = 'mn1ts.demoFullscreen';
let demoFullscreen = true;

export function loadDemoFullscreen() {
  try {
    const saved = globalThis.localStorage.getItem(DEMO_KEY);
    if (saved !== null) demoFullscreen = saved !== 'false';
  } catch { /* keep the choice in memory */ }
  return demoFullscreen;
}

export function saveDemoFullscreen(value) {
  demoFullscreen = value;
  try { globalThis.localStorage.setItem(DEMO_KEY, String(value)); } catch { /* this page only */ }
}
