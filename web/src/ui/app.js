// UI: home (category tabs + start list), test stage.
//
// One-key run: from the test chosen on the home screen,
// ↓ / downward flick / wheel down advances through every step in the selected
// category (core/flow.js) and ends back at home; ↑ / upward flick / wheel up goes back one
// step. Display runs start in fullscreen when the browser allows it, audio runs stay in the
// window, and the demo follows its check box; Esc ends the run
// unless the help dialog is open. I toggles explanations; other tests also
// keep Space as an alias, while M02 uses Space to cycle looks. No results are recorded.

import { paramOptions, testsForTarget } from '../core/catalog.js';
import { AutoAdvance } from '../core/autoadvance.js';
import { Flow } from '../core/flow.js';
import { TestRunner } from '../core/runner.js';
import { AudioTestPlayer } from '../audio/player.js';
import { AudioView } from './audioview.js';
import { HelpView } from './help.js';
import { BurnInView } from './burnin.js';
import { SignalsView } from './signals.js';
import { h } from './dom.js';
import {
  enterFullscreen, exitFullscreen, fullscreenElement, fullscreenSupported, loadDemoFullscreen, onFullscreenChange, saveDemoFullscreen,
} from './fullscreen.js';
import { GestureRecognizer } from './gestures.js';
import { loadVfdLook, saveVfdLook, VFD_PALETTE } from './vfd.js';
import { createPatterns } from '../display/patterns.js';
import { observeDevicePixels, PixelCanvas } from '../display/canvas.js';
import { SCENE, cycleLook, parameterApplies, renderReference } from '../demo/scene.js';
import { webgl2Supported } from '../demo/gl.js';
import {
  CRT_DEFAULTS, CRT_DAMPER_WIRES, CRT_MASKS, CRT_MONITORS, formatColorBleed, formatMaskInfo, formatScanlineInfo,
} from '../demo/crt.js';

const TARGET = 'web';
const CATEGORY_ORDER = ['display', 'audio', 'stereo', 'tracking', 'demo', 'settings'];
// Literal reading of the spec: a downward flick (finger moves down) goes to the next step.
const WHEEL_STEP = 40; // accumulated deltaY (px) per step
const WHEEL_COOLDOWN_MS = 300; // one step per gesture, also for trackpad inertia
const AUTO_TICK_MS = 100;
const DEMO_AUTO_MS = 10000; // each look of the demo

/** Check box with its label. It gives the focus back, so that keys keep controlling the test. */
const checkbox = (id, label, checked, onchange) => h('label', { class: 'check' },
  h('input', { type: 'checkbox', id, checked, onchange: (e) => { e.currentTarget.blur(); onchange(e.currentTarget.checked); } }), label);

const COLOR_NAMES = new Map([
  ['0,0,0', '黒'], ['255,255,255', '白'], ['255,0,0', '赤'], ['0,255,0', '緑'],
  ['0,0,255', '青'], ['0,255,255', 'シアン'], ['255,0,255', 'マゼンタ'], ['255,255,0', '黄'],
]);

const fmtColor = (c) => {
  if (!Array.isArray(c) || c.length !== 3 || !c.every(Number.isInteger)) return null;
  const name = COLOR_NAMES.get(c.join(','));
  if (name) return name;
  if (c[0] === c[1] && c[1] === c[2]) return `グレー ${c[0]}`;
  return `(${c.join(', ')})`;
};

export function fmtValue(i18n, name, v) {
  if (name === 'steps' && v === 0) return '連続';
  if (name === 'ballSize') {
    const percent = Math.round((v - 1) * 100);
    return `${percent > 0 ? '+' : percent < 0 ? '-' : '±'}${Math.abs(percent)}%`;
  }
  const translated = i18n?.paramValues?.[name]?.[String(v)];
  if (translated !== undefined) return translated;
  const c = fmtColor(v);
  if (c) return c;
  if (typeof v === 'object') return JSON.stringify(v);
  const unit = i18n?.paramUnits?.[name];
  return `${String(v)}${unit ?? ''}`;
}

const isPlayback = (test) => ['pcm', 'avSync', 'motion'].includes(test?.renderer);

export class App {
  constructor({ catalog, i18n, specs, audioFixtures, assetManifest, assetBase }) {
    this.catalog = catalog;
    this.i18n = i18n;
    this.tests = testsForTarget(catalog, TARGET);
    this.flow = new Flow(this.tests);
    // The settings tab has nothing to show now; it returns with the language choice.
    this.categories = CATEGORY_ORDER.filter((c) => this.tests.some((t) => t.category === c));
    this.audioRegions = new Map(audioFixtures.signals.map((s) => [s.id, s.regions]));
    this.audioDurations = new Map(assetManifest.assets
      .filter((asset) => asset.kind === 'audio')
      .map((asset) => [asset.path, asset.audio.durationSec]));
    this.el = {
      home: document.getElementById('home'), tabs: document.getElementById('tabs'),
      homeHelp: document.getElementById('home-help'),
      list: document.getElementById('list'), settings: document.getElementById('settings'),
      stage: document.getElementById('stage'), screen: document.getElementById('screen'), gl: document.getElementById('gl'),
      hud: document.getElementById('hud'), audioview: document.getElementById('audioview'),
      help: document.getElementById('help-dialog'),
    };
    this.tab = 'display';
    this.pos = null;
    this.crtPage = 'demo';
    this.lookPage = false; // the audio panel shows the look of the meters; only the user leaves this page
    this.explain = false;
    this.explainBeforeAudio = null;
    this.gesture = null; // how the pending navigation was triggered: key | pointer | wheel | auto | null
    this.fullscreenRun = false; // leaving run fullscreen ends the run unless help is open
    this.notice = null;
    this.player = new AudioTestPlayer();
    this.pixelCanvas = new PixelCanvas(this.el.screen, () => {
      this.runner.resized();
      this.updateStatus();
    });
    this.runner = new TestRunner({
      patterns: createPatterns(specs),
      pixelCanvas: this.pixelCanvas,
      glCanvas: this.el.gl,
      observeDevicePixels,
      player: this.player,
      assetUrl: (p) => new URL(p, assetBase).href,
      audioRegions: (id) => this.audioRegions.get(id) ?? [],
    });
    this.runner.onChange(() => this.updateStatus());
    this.audioView = new AudioView({
      root: this.el.audioview,
      player: this.player,
      getSnapshot: () => this.signals?.active
        ? { state: this.signals.running ? 'Running' : 'Stopped', status: { position: 0 } }
        : ({ state: this.runner.state, status: this.runner.status() ?? {} }),
      audioRegions: (id) => this.audioRegions.get(id) ?? [],
      audioDuration: (asset) => this.audioDurations.get(asset),
    });
    this.audioMode = false;
    this.audioAuto = new AutoAdvance(); // off unless a run starts from the Audio start button; never saved
    this.demoAuto = new AutoAdvance(DEMO_AUTO_MS);
    this.autoTimer = null;
    this.help = new HelpView({ root: this.el.help, i18n: this.i18n, tests: this.tests, getEnvironment: () => this.environment() });
    this.utility = new BurnInView(this.el.home, specs.burnin, i18n.utilities, this.help);
    this.signals = new SignalsView(this);
  }

  start() {
    this.renderTabs();
    this.el.homeHelp.addEventListener('click', () => this.showHelp());
    window.addEventListener('hashchange', () => this.route());
    window.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('keyup', (e) => {
      if (!this.el.stage.hidden && e.key === ' ') e.preventDefault(); // no button activation by Space
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.runner.stop(); // stop sound/motion when hidden
    });
    onFullscreenChange(() => this.onFullscreenChange());
    window.addEventListener('pagehide', () => this.runner.close());
    this.bindGestures();
    this.route();
  }

  // ------------------------------------------------------------ routing

  /** Hash: #D02 or #D02/3 (1-based step). */
  static hashOf(test, si) {
    return si > 0 ? `#${test.id}/${si + 1}` : `#${test.id}`;
  }

  route() {
    this.utility.close();
    this.signals.close();
    const m = /^#\/?([A-Z][0-9]{2})(?:\/([0-9]+))?$/.exec(decodeURIComponent(location.hash));
    if (m?.[1] === 'U03' && !m[2]) {
      this.tab = 'audio';
      this.notice = null;
      const { hash } = location;
      this.showHome().then(() => { if (location.hash === hash) this.signals.open(); });
      return;
    }
    if (m && ['U01', 'U02'].includes(m[1])) {
      this.tab = 'display';
      this.notice = null;
      this.showHome(m[1]);
      return;
    }
    const pos = m ? this.flow.find(m[1], m[2] ? Number(m[2]) - 1 : 0) : null;
    if (pos && this.flow.at(pos).test.category === 'demo' && !webgl2Supported()) {
      this.tab = 'demo'; // its list says why the demo cannot open
      history.replaceState(null, '', location.pathname + location.search);
      this.showHome();
    } else if (pos) this.openPos(pos);
    else this.showHome();
  }

  /** Navigate to a flow position (from a user action). */
  go(pos, gesture) {
    if (!pos) return;
    if (pos.done) {
      this.finish(pos.category);
      return;
    }
    this.gesture = gesture;
    this.pos = pos; // now, not on hashchange: fast repeated keys must chain from here
    const { test } = this.flow.at(pos);
    const hash = App.hashOf(test, pos.si);
    if (location.hash === hash) this.route();
    else location.hash = hash;
  }

  next(gesture) { if (this.pos) this.go(this.flow.next(this.pos), gesture); }
  prev(gesture) { if (this.pos) this.go(this.flow.prev(this.pos), gesture); }

  /** Start a run at a test from the home screen (click / Enter: a user gesture). */
  begin(test, auto = false) {
    this.notice = null;
    this.audioAuto.enabled = auto;
    if (test.category === 'demo' ? loadDemoFullscreen() : test.category !== 'audio') this.enterFullscreen();
    this.go(this.flow.find(test.id), 'pointer');
  }

  enterFullscreen() {
    enterFullscreen().then((entered) => { // not allowed here: run in the window
      if (entered) this.fullscreenRun = true;
      else this.syncFullscreenCheck();
    });
  }

  exitFullscreen() {
    this.fullscreenRun = false;
    exitFullscreen();
  }

  /** The check box in the demo panel shows the current state, however it changed. */
  syncFullscreenCheck() {
    const check = this.el.hud?.querySelector('#demo-fullscreen');
    if (check) check.checked = !!fullscreenElement();
  }

  /** From the demo panel: switches while the test goes on, and is the choice for the next start. */
  setDemoFullscreen(on) {
    saveDemoFullscreen(on);
    if (on) this.enterFullscreen();
    else this.exitFullscreen();
  }

  onFullscreenChange(element = fullscreenElement()) {
    this.syncFullscreenCheck();
    if (element || !this.fullscreenRun) return;
    this.fullscreenRun = false;
    if (this.help.isOpen) {
      this.help.close();
      return;
    }
    if (!this.el.stage.hidden) this.quit();
  }

  /** Esc: stop sound, leave fullscreen, back to home. */
  quit() {
    this.exitFullscreen();
    this.runner.stop().finally(() => { location.hash = '#'; });
  }

  /** Past the last step: back to home with a note. */
  finish(category) {
    this.tab = category;
    this.notice = `${this.i18n.categories[category]} のテストを最後まで実行しました。`;
    this.quit();
  }

  async showHome(utilityId) {
    const hash = location.hash;
    this.stopAutoTimer();
    this.audioAuto.enabled = false;
    this.demoAuto.enabled = false;
    this.lookPage = false;
    this.pos = null; // now: a key pressed while the test closes must not open another one
    this.audioView.stop();
    if (this.audioMode && this.explainBeforeAudio !== null) this.explain = this.explainBeforeAudio;
    this.explainBeforeAudio = null;
    this.audioMode = false;
    await this.runner.close();
    if (this.pos || hash !== location.hash) return; // superseded by a faster navigation
    this.exitFullscreen();
    this.el.stage.hidden = true;
    this.el.stage.classList.remove('split', 'audio-pcm', 'audio-avsync');
    this.el.hud.hidden = !this.explain;
    this.el.home.hidden = false;
    this.renderTabs();
    this.renderHome();
    if (utilityId) this.utility.open(utilityId);
  }

  /** The runner is silent once playback ends, so the wait needs its own timer. */
  startAutoTimer() {
    this.autoTimer ??= setInterval(() => this.autoTick(), AUTO_TICK_MS);
  }

  stopAutoTimer() {
    clearInterval(this.autoTimer);
    this.autoTimer = null;
  }

  autoTick() {
    let blocked = this.help.isOpen || document.hidden;
    if (this.runner.test?.category === 'demo') {
      if (this.demoAuto.update(performance.now(), this.runner.state === 'Running', blocked)) this.cycleDemoLook(1, true);
      return;
    }
    if (this.lookPage && this.pos && this.flow.next(this.pos).done) blocked = true; // going home would close the page
    const ended = this.runner.state === 'Ready' && this.runner.status()?.lastResult === 'ended';
    if (this.audioMode && this.audioAuto.update(performance.now(), ended, blocked)) this.next('auto');
  }

  // ------------------------------------------------------------ home

  renderTabs() {
    this.el.tabs.replaceChildren(...this.categories.map((c) => h('button', {
      role: 'tab', type: 'button', 'aria-selected': String(c === this.tab),
      onclick: () => { this.tab = c; this.renderTabs(); this.renderHome(); },
    }, this.i18n.categories[c] ?? c)));
  }

  renderHome() {
    const settings = this.tab === 'settings';
    this.el.list.hidden = settings;
    this.el.settings.hidden = !settings;
    if (settings) return;
    const available = this.tab !== 'demo' || webgl2Supported();
    const items = this.flow.items.filter((it) => it.test.category === this.tab).map(({ test }) => {
      const text = this.i18n.tests[test.id];
      return h('li', {}, h('button', { type: 'button', disabled: !available, onclick: () => this.begin(test) },
        h('span', { class: 'id' }, test.id),
        h('span', {}, text.name)),
      available ? null : h('p', { class: 'hint warn-text' }, 'このブラウザでは表示できません（WebGL2 が必要です）'));
    });
    const first = this.flow.items.find((it) => it.test.category === this.tab)?.test;
    const auto = this.tab === 'audio';
    const intro = h('div', { class: 'intro' },
      h('div', { class: 'row' },
        first && available ? h('button', { type: 'button', class: 'primary start', onclick: () => this.begin(first, auto) },
          auto ? '最初から(自動進行)' : '最初から開始') : null,
        this.tab === 'demo' && available && fullscreenSupported()
          ? checkbox('home-fullscreen', '全画面', loadDemoFullscreen(), saveDemoFullscreen) : null),
      this.notice ? h('p', { class: 'notice' }, this.notice) : null,
      this.tab === 'audio'
        ? h('p', { class: 'hint warn-text' },
          '音量を下げてから始め、少しずつ上げてください。')
        : null);
    this.el.list.replaceChildren(intro, h('ul', { class: 'tests' }, items));
    if (this.tab === 'display') {
      const u = this.i18n.utilities;
      this.el.list.append(h('h2', {}, u.title), h('ul', { class: 'tests' }, ['U01', 'U02'].map(id =>
        h('li', {}, h('button', { type: 'button', onclick: () => { location.hash = id; } },
          h('span', { class: 'id' }, id), h('span', {}, u[id]))))));
    }
    if (this.tab === 'audio') {
      const u = this.i18n.utilities;
      this.el.list.append(h('h2', {}, u.title), h('ul', { class:'tests' },
        h('li', {}, h('button', { type:'button', onclick:()=>{location.hash='U03';} },
          h('span', {class:'id'}, 'U03'), h('span', {}, u.U03)))));
    }
  }

  environment() {
    const pc = this.pixelCanvas.info;
    return {
      userAgent: navigator.userAgent,
      screen: { width: screen.width, height: screen.height, devicePixelRatio: globalThis.devicePixelRatio },
      canvas: pc.width ? pc : null,
      audio: this.player.info(),
      fullscreen: fullscreenSupported(),
    };
  }

  showHelp(testId = null) {
    this.resetGestureTimer?.();
    this.help.show(testId);
  }

  // ------------------------------------------------------------ stage

  async openPos(pos) {
    const gesture = this.gesture;
    this.gesture = null;
    this.pos = pos;
    this.notice = null;
    const { test, step } = this.flow.at(pos);
    if (test.id === 'M02') this.crtPage = 'demo';
    this.demoAuto.enabled = false;
    this.el.home.hidden = true;
    this.el.stage.hidden = false;
    const audioMode = test.category === 'audio';
    if (audioMode && !this.audioMode) this.explainBeforeAudio = this.explain;
    if (!audioMode && this.audioMode && this.explainBeforeAudio !== null) {
      this.explain = this.explainBeforeAudio;
      this.explainBeforeAudio = null;
    }
    this.audioMode = audioMode;
    if (audioMode) this.explain = true;
    this.el.stage.classList.toggle('split', audioMode);
    this.el.stage.classList.toggle('audio-pcm', audioMode && test.renderer === 'pcm');
    this.el.stage.classList.toggle('audio-avsync', audioMode && test.renderer === 'avSync');
    if (audioMode && test.renderer === 'pcm') this.audioView.start(test);
    else this.audioView.stop();
    if (audioMode || test.category === 'demo') this.startAutoTimer();
    else this.stopAutoTimer();
    this.applyExplain();
    await this.runner.open(test, step.params, { assetIndex: step.assetIndex });
    if (this.pos !== pos) return; // superseded by a faster navigation
    this.buildHud();
    // Audio starts on arrival when the navigation was a user gesture (or audio is already unlocked).
    const unlocked = this.player.ctx?.state === 'running';
    if ((test.renderer === 'pcm' || test.renderer === 'avSync') && (gesture === 'key' || gesture === 'pointer' || unlocked)) {
      await this.runner.start();
    }
  }

  toggleExplain(force) {
    if (this.audioMode) {
      this.explain = true;
      this.applyExplain();
      return;
    }
    this.explain = force ?? !this.explain;
    this.applyExplain();
    if (this.explain && this.runner.test?.category === 'demo') this.buildHud();
  }

  /** Off: nothing but the test on screen (no panel, no buttons, no cursor). */
  applyExplain() {
    const show = this.audioMode || this.explain;
    this.el.hud.hidden = !show;
    this.el.stage.classList.toggle('hide-cursor', !show);
    this.updateStatus();
  }

  async togglePlay() {
    const r = this.runner;
    if (r.state === 'Running') await r.stop();
    else if (r.state === 'Ready' || r.state === 'Paused') await r.start();
  }

  /** auto: the panel keeps its scroll position and any drag in progress. */
  async cycleDemoLook(step, auto = false) {
    const r = this.runner;
    if (r.test?.category !== 'demo') return;
    if (!auto) this.demoAuto.restart();
    const look = cycleLook({ material: r.params.material, background: r.params.background }, r.test.constraints, step);
    await r.setParam('material', look.material);
    if (r.params.background !== look.background) {
      await r.setParam('background', look.background);
      // The wall scene is computed from time 0, so a long unattended run must not carry its time over.
      if (auto) r.reset();
    }
    if (auto) this.syncLookSelects();
    else if (this.explain) this.buildHud();
  }

  syncLookSelects() {
    const { test, params } = this.runner;
    for (const name of ['material', 'background']) {
      const select = this.el.hud.querySelector(`#p-${name}`);
      if (select) select.value = String(paramOptions(test, name).indexOf(params[name]));
    }
    this.showUsedParams();
  }

  /** The number and the size of the balls share one place: each demo has only one of them. */
  showUsedParams() {
    const { test, params } = this.runner;
    if (test.category !== 'demo') return;
    for (const name of this.paramNames(test)) {
      for (const el of this.el.hud.querySelectorAll(`#p-${name}, label[for="p-${name}"]`)) {
        (el.closest('.crt-control') ?? el).hidden = !parameterApplies(name, params.background);
      }
    }
  }

  async demoSelfCheck() {
    const handler = this.runner.test?.id === 'M02' ? this.runner.handler : null;
    if (!handler?.snapshot || !handler.gl?.supported) return { passed: false, results: [], error: 'M02 の WebGL2 renderer が開いていません' };
    const results = [];
    const scenes = [
      ...this.runner.test.constraints.background.flatMap((background) => [{ background, t: 0.35 }, { background, t: 1.0 }]),
      { background: 'wall', t: 10.0, balls: 2 },
      { background: 'wall', t: 30.0, balls: 32 },
      { background: 'shallow', t: 2.35, ballSize: 2 },
      { background: 'room', t: 2.35, ballSize: 0.5 },
    ];
    try {
      for (const { t, ...scene } of scenes) {
        for (const material of this.runner.test.constraints.material) {
          const params = { ...SCENE.defaults, ...scene, material, aa: 1 };
          const gpu = await handler.snapshot(t, 64, 36, params);
          const reference = renderReference(64, 36, t, params);
          let matched = 0, maxDiff = 0;
          for (let pixel = 0; pixel < 64 * 36; pixel++) {
            let pixelMatches = true;
            for (let channel = 0; channel < 3; channel++) {
              const i = pixel * 3 + channel;
              const diff = Math.abs(gpu[i] - reference[i]);
              maxDiff = Math.max(maxDiff, diff);
              if (diff > 2) pixelMatches = false;
            }
            if (pixelMatches) matched++;
          }
          results.push({ material, ...scene, t, matchRatio: matched / (64 * 36), maxDiff });
        }
      }
      return { passed: results.length === 60 && results.every((result) => result.matchRatio >= 0.98), results };
    } catch (error) {
      return { passed: false, results, error: error.message ?? String(error) };
    }
  }

  onKey(e) {
    if (this.help.isOpen) return; // Dialog owns Escape while open; test controls stay inactive.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === '?' || e.key.toLowerCase() === 'h') {
      e.preventDefault();
      this.showHelp(this.signals.active ? 'U03' : this.utility.id ?? this.runner.test?.id ?? null);
      return;
    }
    if (this.signals.active) return this.signals.key(e);
    if (this.utility.id) return this.utility.onKey(e);
    if (this.el.stage.hidden) return;
    if (e.target?.matches?.('input[type="range"]')
      && ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(e.key)) return;
    const g = 'key';
    const actions = {
      ArrowDown: () => this.next(g),
      PageDown: () => this.next(g),
      ArrowUp: () => this.prev(g),
      PageUp: () => this.prev(g),
      ArrowRight: () => this.pos && this.go(this.flow.nextTest(this.pos), g),
      ArrowLeft: () => this.pos && this.go(this.flow.prevTest(this.pos), g),
      Enter: () => this.togglePlay(),
      Escape: () => this.quit(),
    };
    const isDemo = this.runner.test?.category === 'demo';
    if (isDemo && e.key === ' ') {
      e.preventDefault();
      document.activeElement?.blur?.();
      this.cycleDemoLook(e.shiftKey ? -1 : 1);
      return;
    }
    const extra = {
      ' ': () => this.toggleExplain(),
      i: () => this.toggleExplain(),
      I: () => this.toggleExplain(),
      '.': () => this.runner.stepFrame(),
      r: () => this.runner.reset(),
      R: () => this.runner.reset(),
    };
    const fn = actions[e.key] ?? extra[e.key];
    if (!fn) return;
    e.preventDefault(); // also keeps a focused <select> or button from consuming the key
    document.activeElement?.blur?.();
    fn();
  }

  bindGestures() {
    const stage = this.el.stage;
    const inPanel = (t) => t?.closest?.('#hud');
    const recognizer = new GestureRecognizer();
    this.gestureRecognizer = recognizer;
    let timer = null;
    const dispatch = (events) => {
      if (this.signals.active) return; // a long measurement must not change by accident
      for (const event of events) {
        if (event === 'tap') {
          if (this.runner.test?.category === 'audio') continue;
          if (this.runner.test?.category === 'demo') this.cycleDemoLook(1);
          else this.next('pointer');
        } else if (event === 'doubletap' || event === 'longpress') this.toggleExplain();
        else if (event === 'flickdown') this.next('pointer');
        else if (event === 'flickup') this.prev('pointer');
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      const deadline = recognizer.nextDeadline();
      if (deadline === null) return;
      timer = setTimeout(() => {
        dispatch(recognizer.advance(performance.now()));
        schedule();
      }, Math.max(0, deadline - performance.now()));
    };
    this.resetGestureTimer = () => {
      clearTimeout(timer);
      recognizer.reset();
    };
    const point = (e) => ({ x: e.clientX, y: e.clientY });
    stage.addEventListener('pointerdown', (e) => {
      if (inPanel(e.target) || !e.isPrimary) return;
      dispatch(recognizer.pointerDown(point(e), performance.now()));
      schedule();
    });
    stage.addEventListener('pointermove', (e) => {
      if (!e.isPrimary) return;
      dispatch(recognizer.pointerMove(point(e), performance.now()));
      schedule();
    });
    stage.addEventListener('pointercancel', () => { recognizer.pointerCancel(); schedule(); });
    stage.addEventListener('pointerup', (e) => {
      if (!e.isPrimary) return;
      if (inPanel(e.target)) {
        recognizer.pointerCancel();
        schedule();
        return;
      }
      dispatch(recognizer.pointerUp(point(e), performance.now()));
      schedule();
    });
    stage.addEventListener('contextmenu', (e) => {
      if (!inPanel(e.target)) e.preventDefault();
    });
    let acc = 0, lastStep = 0, lastWheel = 0;
    stage.addEventListener('wheel', (e) => {
      if (inPanel(e.target)) return; // let the panel scroll
      e.preventDefault();
      const now = performance.now();
      if (now - lastWheel > 200) acc = 0;
      lastWheel = now;
      acc += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      if (Math.abs(acc) < WHEEL_STEP || now - lastStep < WHEEL_COOLDOWN_MS) return;
      lastStep = now;
      if (acc > 0) this.next('wheel');
      else this.prev('wheel');
      acc = 0;
    }, { passive: false });
  }

  // ------------------------------------------------------------ HUD

  paramNames(test) {
    return Object.keys(test.constraints ?? {});
  }

  buildHud() {
    const r = this.runner;
    const test = r.test;
    if (!test || !this.pos) return;
    const { stepCount, index, total } = this.flow.at(this.pos);
    const text = this.i18n.tests[test.id];
    const params = r.params ?? test.defaults ?? {};
    const isCrtSettings = test.id === 'M02' && this.crtPage === 'crt';
    const crtSettings = r.handler?.crt ?? CRT_DEFAULTS;
    const hasMeters = test.renderer === 'pcm';
    const isLook = test.category === 'audio' && this.lookPage;
    if (isLook && this.el.hud.querySelector('#look-color')) {
      // Auto-run may open the next test while the user is choosing: leave every control as it is.
      this.updateStatus();
      return;
    }
    const paramRows = (isCrtSettings ? [] : this.paramNames(test)).flatMap((name) => {
      if (name === 'ballSize') return this.buildBallSizeRow(test, params.ballSize);
      const opts = paramOptions(test, name);
      const sel = h('select', {
        id: `p-${name}`,
        onchange: async (e) => {
          e.target.blur();
          if (name === 'material' || name === 'background') this.demoAuto.restart();
          await r.setParam(name, opts[Number(e.target.value)]);
          this.buildHud();
        },
      }, opts.map((o, k) => h('option', { value: k, selected: JSON.stringify(o) === JSON.stringify(params[name]) }, fmtValue(this.i18n, name, o))));
      return [h('label', { for: `p-${name}` }, (test.category === 'demo' && this.i18n.demoParams[name]) || (this.i18n.params[name] ?? name)), sel];
    });
    if (test.id === 'M02' && !isCrtSettings) {
      paramRows.push(
        h('label', { for: 'crt-enabled' }, 'CRT効果'),
        h('select', {
          id: 'crt-enabled',
          onchange: (e) => this.changeCrtSetting('enabled', e.currentTarget.value === 'true', true),
        }, [
          h('option', { value: 'false', selected: !crtSettings.enabled }, 'オフ'),
          h('option', { value: 'true', selected: crtSettings.enabled }, 'オン'),
        ]),
      );
    }
    const crtRows = isCrtSettings ? this.buildCrtRows(crtSettings) : [];
    if (test.category === 'audio' && test.assets.length > 1 && r.handler?.selectAsset) {
      const handler = r.handler;
      const sel = h('select', {
        id: 'p-asset',
        onchange: async (e) => { e.target.blur(); await handler.selectAsset(Number(e.target.value)); this.buildHud(); },
      }, test.assets.map((a, k) => h('option', { value: k, selected: k === handler.assetIndex }, this.i18n.assetLabels?.[a] ?? a.replace(/^audio\//, ''))));
      paramRows.push(h('label', { for: 'p-asset' }, this.i18n.params.asset), sel);
    }
    const playRow = isPlayback(test) || test.category === 'demo'
      ? h('div', { class: 'row' },
        h('button', { type: 'button', class: 'primary', id: 'play', onclick: (e) => { e.currentTarget.blur(); this.togglePlay(); } }, '再生'),
        test.id === 'M02' ? h('button', {
          type: 'button',
          onclick: () => { this.crtPage = isCrtSettings ? 'demo' : 'crt'; this.buildHud(); },
        }, isCrtSettings ? 'デモの設定' : 'CRT効果の設定') : null,
        test.category === 'audio' ? checkbox('auto-run', '自動実行', this.audioAuto.enabled, (on) => { this.audioAuto.enabled = on; }) : null,
        hasMeters || isLook ? h('button', {
          type: 'button', id: 'look',
          onclick: () => { this.lookPage = !isLook; this.buildHud(); },
        }, isLook ? '操作画面に戻る' : '外観') : null,
        test.category === 'demo' ? checkbox('demo-auto', '自動進行', this.demoAuto.enabled, (on) => { this.demoAuto.enabled = on; }) : null,
        test.category === 'demo' && fullscreenSupported()
          ? checkbox('demo-fullscreen', '全画面', !!fullscreenElement(), (on) => this.setDemoFullscreen(on)) : null)
      : null;
    const progress = h('div', { class: 'progress' },
      stepCount > 1 ? h('span', {}, `${this.pos.si + 1} / ${stepCount}`) : null,
      h('span', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(index + 1) },
        h('span', { style: `width:${(((index + 1) / total) * 100).toFixed(2)}%` })));
    const content = isLook ? [
      h('h2', {}, '外観'),
      h('div', { class: 'params' }, this.buildLookRows()),
    ] : isCrtSettings ? [
      h('h2', {}, 'CRT効果'),
      progress,
      h('div', { class: 'params crt-params' }, ...crtRows),
      h('div', { class: 'crt-info' },
        h('span', {}, '実際の走査線'),
        h('output', { id: 'crt-scanline-info' }, formatScanlineInfo(
          r.handler?.canvasInfo?.height ?? this.pixelCanvas.info.height,
          crtSettings.monitor,
        ))),
      h('div', { class: 'crt-info' },
        h('span', {}, '実際の組数'),
        h('output', { id: 'crt-mask-info' }, formatMaskInfo(crtSettings, r.handler?.canvasInfo?.width ?? this.pixelCanvas.info.width))),
      h('button', {
        type: 'button',
        onclick: () => this.changeCrtSetting('reset', null, true),
      }, '初期設定に戻す'),
    ] : [
      h('h2', {}, h('span', { class: 'id' }, test.id), text.name),
      progress,
      test.category === 'audio' ? h('p', { class: 'warn audio-safety' }, '音量を下げてから再生してください') : null,
      test.category === 'audio' ? h('p', {}, text.guide) : null,
      test.category === 'audio' ? h('h3', { class: 'watch-label' }, '気になる聞こえ方') : null,
      test.category === 'audio' ? h('p', {}, text.watch) : null,
      paramRows.length ? h('div', { class: 'params' }, paramRows) : null,
      test.category === 'audio'
        ? test.id === 'A11' ? h('div', { class: 'now', id: 'now' }) : null
        : h('div', { class: 'now', id: 'now' }),
      test.category === 'audio' ? null : h('div', { class: 'meta', id: 'meta' }),
    ].filter(Boolean);
    const actions = [playRow, h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => this.prev('pointer') }, '戻る'),
        h('button', { type: 'button', class: 'primary', onclick: () => this.next('pointer') }, '次へ'),
        h('button', { type: 'button', onclick: () => this.showHelp(this.runner.test?.id) }, 'ヘルプ'),
        test.category === 'audio' ? null : h('button', { type: 'button', onclick: () => this.toggleExplain(false) }, '閉じる'),
        h('button', { type: 'button', onclick: () => this.quit() }, '終了'))].filter(Boolean);
    this.el.hud.replaceChildren(
      h('div', { class: 'hud-content' }, ...content),
      h('section', { class: 'hud-actions' }, ...actions),
    );
    this.showUsedParams();
    this.updateStatus();
  }

  /** Each change shows at once, while the sound goes on. */
  buildLookRows() {
    const look = loadVfdLook();
    const row = (name, label, options) => [
      h('label', { for: `look-${name}` }, label),
      h('select', {
        id: `look-${name}`,
        onchange: (e) => {
          const select = e.currentTarget;
          select.blur();
          saveVfdLook({ ...loadVfdLook(), [name]: options[select.selectedIndex][0] });
          this.audioView.setLook(loadVfdLook());
        },
      }, options.map(([value, text]) => h('option', { value: String(value), selected: value === look[name] }, text))),
    ];
    return [
      ...row('color', '色', Object.entries(VFD_PALETTE).map(([value, { label }]) => [value, label])),
      ...row('texture', 'テクスチャ', [[false, 'オフ'], [true, 'オン']]),
      ...row('panel', 'フロントパネル', [[false, 'なし'], [true, 'あり']]),
      ...row('light', '描画', [[false, '標準'], [true, '軽量']]),
    ];
  }

  /** A double click anywhere in the row brings the normal size back. */
  buildBallSizeRow(test, value) {
    const { min, max, step } = test.constraints.ballSize;
    const shown = h('output', {}, fmtValue(this.i18n, 'ballSize', value));
    const change = (size) => {
      shown.textContent = fmtValue(this.i18n, 'ballSize', size);
      this.runner.setParam('ballSize', size);
    };
    const slider = h('input', {
      id: 'p-ballSize', type: 'range', min, max, step, value,
      oninput: (e) => change(Number(e.currentTarget.value)),
    });
    const ondblclick = () => {
      slider.value = test.defaults.ballSize;
      change(test.defaults.ballSize);
    };
    return [
      h('label', { for: 'p-ballSize', ondblclick }, this.i18n.params.ballSize),
      h('div', { class: 'crt-control', ondblclick }, slider, shown),
    ];
  }

  buildCrtRows(settings) {
    const selectRow = (id, label, selected, options) => [
      h('label', { for: id }, label),
      h('select', {
        id,
        disabled: id === 'crt-damperWires' && settings.mask !== 'aperture',
        onchange: (e) => this.changeCrtSetting(id.replace('crt-', ''), e.currentTarget.value, true),
      }, options.map(([value, text]) => h('option', { value, selected: value === selected }, text))),
    ];
    const sliderRow = (name, label, min, max, step, value, format = (number) => Number(number).toFixed(2)) => [
      h('label', { for: `crt-${name}` }, label),
      h('div', { class: 'crt-control' },
        h('input', {
          id: `crt-${name}`, type: 'range', min, max, step, value,
          oninput: (e) => this.changeCrtSetting(name, Number(e.currentTarget.value)),
        }),
        h('output', { id: `crt-value-${name}` }, format(value))),
    ];
    return [
      ...selectRow('crt-monitor', 'モニタ', settings.monitor, CRT_MONITORS),
      ...sliderRow('scanlineStrength', '走査線', 0, 1, 0.05, settings.scanlineStrength),
      ...sliderRow('beamWidth', 'ビームの太さ', 0.5, 2, 0.05, settings.beamWidth),
      ...selectRow('crt-mask', 'マスク', settings.mask, CRT_MASKS),
      ...sliderRow('maskStrength', 'マスクの強さ', 0, 1, 0.05, settings.maskStrength),
      ...selectRow('crt-damperWires', 'ダンパー線', settings.damperWires, CRT_DAMPER_WIRES),
      ...sliderRow('maskGroups', 'マスクの組数', 160, 1280, 10, settings.maskGroups, (number) => String(Math.round(number))),
      ...sliderRow('horizontalBleed', '横のにじみ', 0, 1, 0.05, settings.horizontalBleed),
      ...sliderRow('horizontalBleedWidth', 'にじみの幅', 0.5, 8, 0.5, settings.horizontalBleedWidth),
      ...sliderRow('colorBleed', '色のにじみ', 0, 1, 0.05, settings.colorBleed, formatColorBleed),
    ];
  }

  changeCrtSetting(name, value, rebuild = false) {
    const handler = this.runner.handler;
    if (!handler?.setCrtSettings) return;
    const settings = name === 'reset'
      ? { ...CRT_DEFAULTS, enabled: handler.crt.enabled }
      : { ...handler.crt, [name]: value };
    const saved = handler.setCrtSettings(settings);
    if (rebuild) {
      this.buildHud();
      return;
    }
    const output = this.el.hud.querySelector(`#crt-value-${name}`);
    if (output) output.textContent = name === 'colorBleed'
      ? formatColorBleed(saved[name])
      : name === 'maskGroups' ? String(saved[name]) : saved[name].toFixed(2);
    const maskInfo = this.el.hud.querySelector('#crt-mask-info');
    if (maskInfo) maskInfo.textContent = formatMaskInfo(saved, handler.canvasInfo?.width ?? this.pixelCanvas.info.width);
  }

  updateStatus() {
    const r = this.runner;
    const st = r.status() ?? {};
    const hud = this.el.hud;
    if (hud.hidden) return;
    const now = hud.querySelector('#now');
    const meta = hud.querySelector('#meta');
    const play = hud.querySelector('#play');
    const lines = [];
    let headline = '';
    if (r.state === 'Error') {
      headline = 'エラー';
      lines.push(h('div', { class: 'err' }, r.error));
    }
    if (st.unsupported) {
      headline = '非対応';
      lines.push(h('div', { class: 'warn' }, `この出力サイズでは表示できません: ${st.unsupported}`));
    }
    if ('cycle' in st) {
      headline = r.state === 'Running' ? `${st.cycle} / ${st.cycles}` : '停止中';
    }
    if (st.frame && (r.test?.id === 'D11' || r.test?.id === 'M02')) {
      const f = st.frame;
      lines.push(`${f.fps.toFixed(1)} fps ・ コマ落ち ${f.drops}`);
    }
    if ('material' in st) {
      if (st.contextError) lines.push(h('div', { class: 'err' }, st.contextError));
    }
    if (now) now.textContent = headline;
    if (meta) meta.replaceChildren(...lines.map((l) => (typeof l === 'string' ? h('div', {}, l) : l)));
    if (play) {
      const running = r.state === 'Running';
      play.textContent = r.test?.category === 'demo' || r.test?.renderer === 'motion'
        ? (running ? '一時停止' : '再開') : running ? '停止' : '再生';
      play.disabled = r.state === 'Error' || r.state === 'Stopping';
    }
  }



}
