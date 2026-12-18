import { Cell, Pattern, Noise, Offset, Color, Run } from '../core/burnin.js';
import { PixelCanvas } from '../display/canvas.js';
import { h } from './dom.js';
import { enterFullscreen, exitFullscreen, fullscreenElement, onFullscreenChange } from './fullscreen.js';

const KEY = 'mn1ts.burnin';
const button = (label, onclick, attrs) => h('button', { type: 'button', onclick, ...attrs }, label);
const clock = sec => [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
  .map(n => String(n).padStart(2, '0')).join(':');

export class BurnInView {
  constructor(home, spec, text, help) {
    this.home = home;
    this.text = text;
    this.help = help;
    this.spec = { ...spec, methods: spec.methods.filter(m => m !== 'powerOff') };
    let saved;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* no storage */ }
    this.options = {};
    for (const [key, index] of Object.entries({
      patterns: 0, minutes1: 1, minutes2: 1, methods: 0, intervals: 2, periods: 1, grays: 2,
    })) {
      const values = this.spec[key];
      this.options[key] = values.includes(saved?.[key]) ? saved[key] : values[index];
    }
    this.setup = h('section', { id: 'utility', hidden: true });
    home.append(this.setup);
    this.awake = false;
    this.canvas = h('canvas', { oncontextmenu: e => e.preventDefault() });
    this.panel = h('aside', { onpointerenter: e => { this.hover = e.pointerType === 'mouse'; },
      onpointerleave: () => { this.hover = false; } });
    this.stage = h('div', { id: 'utility-run', hidden: true, onpointermove: e => {
      if (e.pointerType === 'mouse') this.reveal();
    } }, this.canvas, this.panel);
    home.after(this.stage);
    this.surface = new PixelCanvas(this.canvas, () => { this.frame = null; this.paint(); });
    this.bindTouch();
    document.addEventListener('visibilitychange', () => this.visibility(document.hidden));
    window.addEventListener('pagehide', () => this.visibility(true));
    window.addEventListener('pageshow', () => this.visibility(document.hidden));
    onFullscreenChange(() => {
      if (!this.run) return;
      if (fullscreenElement()) this.fullscreen = true;
      else if (this.fullscreen) this.stop();
    });
  }

  save(key, value) {
    this.options[key] = value;
    try { localStorage.setItem(KEY, JSON.stringify(this.options)); } catch { /* keep in memory */ }
  }

  /** Asked on every opening: the window may be on another panel than the last time. */
  open(id) {
    this.id = id;
    this.test = id === 'U01';
    const u = this.text;
    this.setup.replaceChildren(h('h2', {}, u[id]),
      h('strong', { class: 'warn-text' }, this.test ? u.warning1 : u.warning2),
      h('div', { class: 'utility-options' }, h('b', {}, u.consent),
        h('p', { class: 'terms' }, this.test ? u.help8 : u.help7)),
      h('div', { class: 'row' }, button(u.agree, () => this.showSetup(), { class: 'primary agree' }),
        button(u.back, () => { location.hash = '#'; })));
    this.home.classList.add('utility-mode');
    this.setup.hidden = false;
  }

  showSetup() {
    const u = this.text;
    const options = h('div', { class: 'utility-options' });
    const blink = h('strong', { class: 'warn-text', hidden: true }, u.blink);
    const select = (label, key, format) => h('label', { class: 'row' }, label,
      h('select', { onchange: e => this.save(key, this.spec[key][e.target.selectedIndex]) },
        this.spec[key].map((v, i) => h('option', { selected: v === this.options[key] }, format(v, i)))));
    const minutes = n => n + u.minute;
    const seconds = n => n + u.second;
    if (this.test) {
      options.append(select(u.pattern, 'patterns', v => u[v]), select(u.duration1, 'minutes1', minutes));
    } else {
      const extra = h('div');
      const methods = this.spec.methods.map(m => button([
        h('b', {}, u[m]), h('span', {}, u[m + 'Desc']),
      ], () => { this.save('methods', m); refresh(); }, { class: 'utility-method' }));
      const refresh = () => {
        const m = this.options.methods;
        methods.forEach((b, i) => b.setAttribute('aria-pressed', String(this.spec.methods[i] === m)));
        const cycle = m === 'rgb' || m === 'blackWhite';
        blink.hidden = !(cycle || m === 'noise');
        extra.replaceChildren();
        if (cycle) extra.append(select(u.interval, 'intervals', seconds));
        if (m === 'sweep') extra.append(select(u.period, 'periods', seconds));
        if (m === 'gray') extra.append(select(u.light, 'grays', (_, i) => u['gray' + i]));
      };
      options.append(h('b', {}, u.method), ...methods,
        select(u.duration2, 'minutes2', n => !n ? u.unlimited : n < 60 ? minutes(n) : n / 60 + u.hour), extra);
      refresh();
    }
    this.setup.replaceChildren(h('h2', {}, u[this.id]),
      h('strong', { class: 'warn-text' }, this.test ? u.warning1 : u.warning2),
      !this.test && h('p', { class: 'unverified' }, u.unverified),
      h('strong', { class: 'warn-text', hidden: !this.test }, u.caution), options, blink,
      h('div', { class: 'row' }, button(u.start, () => this.start(), { class: 'primary start' }),
        button(u.back, () => { location.hash = '#'; })));
  }

  close() {
    if (!this.id) return;
    this.stop();
    this.setup.hidden = true;
    this.home.classList.remove('utility-mode');
    this.id = null;
  }

  onKey(e) {
    const key = e.key;
    if (key === 'Escape') {
      if (this.run) this.stop();
      else location.hash = '#';
    } else if (!this.run) {
      if (this.test || e.target.tagName === 'SELECT' || !['ArrowUp', 'ArrowDown'].includes(key)) return;
      const i = this.spec.methods.indexOf(this.options.methods) + (key === 'ArrowUp' ? -1 : 1);
      const b = this.setup.querySelectorAll('.utility-method')[i];
      if (b) { b.click(); b.focus(); }
    } else if (['ArrowUp', 'ArrowDown', ' '].includes(key)) {
      if (!e.repeat) this.toggle();
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      this.run.shift(key === 'ArrowLeft' ? -1 : 1);
    } else if (key.toLowerCase() === 'i') this.reveal();
    else return;
    e.preventDefault();
  }

  bindTouch() {
    const c = this.canvas;
    c.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      c.setPointerCapture(e.pointerId);
      this.press = e;
      this.timer = setTimeout(() => { this.press = null; this.reveal(); }, 500);
    };
    c.onpointermove = e => {
      if (this.press && Math.hypot(e.clientX - this.press.clientX, e.clientY - this.press.clientY) >= 10) this.cancel();
    };
    c.onpointerup = e => {
      if (this.press?.pointerId !== e.pointerId) return;
      this.cancel();
      this.toggle();
    };
    c.onpointercancel = () => this.cancel();
  }

  cancel() {
    clearTimeout(this.timer);
    this.press = null;
  }

  start() {
    const u = this.text;
    this.limit = 60 * (this.test ? this.options.minutes1 : this.options.minutes2);
    this.run = new Run(this.id, this.limit);
    this.time = h('div');
    this.switch = button(u.check, () => this.toggle());
    this.panel.replaceChildren(h('b', {}, u[this.id]), this.time,
      h('div', { class: 'row' }, this.switch, button(u.end, () => this.stop())));
    if (!this.test) this.time.before(h('div', {}, u[this.options.methods]));
    this.home.hidden = true;
    this.stage.hidden = false;
    this.frame = null;
    this.hover = false;
    this.reveal();
    this.visibility(false);
    enterFullscreen();
  }

  stop() {
    if (!this.run) return;
    this.visibility(true);
    this.run = null;
    this.fullscreen = false;
    this.help.close();
    this.stage.hidden = true;
    this.home.hidden = false;
    exitFullscreen();
  }

  visibility(hidden) {
    if (!this.run) return;
    this.cancel();
    cancelAnimationFrame(this.raf);
    if (hidden) {
      this.advance();
      this.last = null;
      this.keepAwake(false);
    } else {
      this.last = performance.now();
      this.tick();
    }
  }

  /** The screen may sleep once the time is up, also when the tab comes back later. */
  keepAwake(on) {
    if (this.awake === on) return;
    this.awake = on;
    if (on) this.acquire(this.run);
    else {
      this.lock?.release().catch(() => {});
      this.lock = null;
    }
  }

  async acquire(run) {
    if (!navigator.wakeLock || this.lock) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (this.run === run && this.awake && !this.lock) this.lock = lock;
      else await lock.release();
    } catch { /* optional on this device */ }
  }

  advance() {
    if (this.last === null) return;
    const now = performance.now();
    this.run.advance((now - this.last) / 1000);
    this.last = now;
  }

  toggle() {
    this.advance();
    this.run.toggle();
  }

  reveal() {
    this.until = performance.now() + this.spec.panelSeconds * 1000;
    this.panel.hidden = false;
    this.stage.classList.remove('hide-cursor');
  }

  tick() {
    this.advance();
    this.keepAwake(!this.run.done);
    this.paint();
    if (this.hover || this.help.isOpen) this.reveal();
    else if (!this.panel.hidden && this.last >= this.until) {
      this.panel.hidden = true;
      this.stage.classList.add('hide-cursor');
    }
    if (!this.panel.hidden) {
      const { elapsed, checking } = this.run;
      const u = this.text;
      const label = this.test ? u.elapsed + ' ' + clock(Math.floor(elapsed))
        : u.remaining + ' ' + (this.limit ? clock(Math.ceil(this.limit - elapsed)) : u.unlimited);
      const action = checking ? u.resume : u.check;
      if (this.time.textContent !== label) this.time.textContent = label;
      if (this.switch.textContent !== action) this.switch.textContent = action;
    }
    this.raf = requestAnimationFrame(() => this.tick());
  }

  paint() {
    if (!this.run) return;
    const { width: w, height: h, ctx } = this.surface;
    const { elapsed, checking, done, grayIndex } = this.run;
    const { patterns, methods, periods, intervals, grays } = this.options;
    const m = checking ? 'gray' : done ? 'black' : this.test ? patterns : methods;
    const pattern = this.test && !checking;
    const noise = m === 'noise';
    const n = Math.floor(elapsed / this.spec.noiseSeconds);
    const rgb = pattern || noise ? null : Color(m, elapsed, m === 'sweep' ? periods : intervals,
      checking ? this.spec.grays[grayIndex] : grays);
    const key = rgb ? String(rgb) : noise ? n : m;
    if (this.frame === key) return;
    this.frame = key;
    if (rgb) {
      ctx.fillStyle = 'rgb(' + rgb + ')';
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const cell = Cell(w, h, noise);
    const cols = Math.ceil(w / cell) + Number(noise), rows = Math.ceil(h / cell) + Number(noise);
    const k = Math.floor(n / 2);
    const [dx, dy] = noise ? Offset(k, cell) : [0, 0];
    const colors = noise && Noise(k, cols * rows * 3, n % 2 === 1);
    let i = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = col * cell, y = row * cell;
        ctx.fillStyle = noise ? 'rgb(' + [colors[i++], colors[i++], colors[i++]] + ')'
          : Pattern(x, y, cell, m) ? '#fff' : '#000';
        ctx.fillRect(x - dx, y - dy, cell, cell);
      }
    }
  }
}
