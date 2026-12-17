// Bootstrap: load shared data, validate the catalog, then start the UI.
// Shared files are copied into web/shared/ by tools/sync_web.py (never edited here).

import './core/compat.js';
import { validateCatalog } from './core/catalog.js';
import { App } from './ui/app.js';
import { Configure } from './core/signals.js';

const BASE = new URL('../shared/', import.meta.url);

async function json(path) {
  const res = await fetch(new URL(path, BASE));
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function boot() {
  globalThis.__mn1tsBooted = true; // the module loaded; index.html's fallback message is not needed
  const fatal = document.getElementById('fatal');
  document.getElementById('boot').hidden = true;
  try {
    const [catalog, i18n, font, monoscope, audioFixtures, assetManifest, burnin, signals] = await Promise.all([
      json('tests/catalog.json'), json('i18n/ja.json'), json('specs/font5x7.json'),
      json('specs/monoscope.json'), json('fixtures/audio.json'), json('assets/manifest.json'),
      json('specs/burnin.json'), json('specs/signals.json'),
    ]);
    Configure(signals);
    const errors = validateCatalog(catalog, i18n);
    if (errors.length) throw new Error(`テストカタログが不正なため起動を中止しました:\n${errors.join('\n')}`);
    const app = new App({ catalog, i18n, specs: { font, monoscope, burnin }, audioFixtures, assetManifest, assetBase: new URL('assets/', BASE) });
    app.start();
    globalThis.__mn1ts = app; // for debugging and automated checks
  } catch (e) {
    console.error(e);
    fatal.textContent = `起動できませんでした。\n\n${e.message}\n\nリポジトリ直下で次を実行して開き直してください（共有データのコピーと配信を行います）:\n  python tools/serve_web.py`;
    fatal.hidden = false;
  }
}

boot();
