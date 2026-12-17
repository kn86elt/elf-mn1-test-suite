import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shared } from './helpers.mjs';
import { Cell, Pattern, Noise, Offset, Color, Run } from '../src/core/burnin.js';
import { testsForTarget } from '../src/core/catalog.js';
import { Flow } from '../src/core/flow.js';

const f = shared('fixtures/burnin.json');

test('burn-in utilities stay outside Display flow', () => {
  const flow = new Flow(testsForTarget(shared('tests/catalog.json'), 'web'));
  assert.equal(flow.count('display'), 52);
  for (const id of ['U01', 'U02']) assert.equal(flow.find(id), null);
});

test('burn-in pattern edges and clipped corners', () => {
  for (const [w,h] of [[1080,2160],[1920,1080]]) {
    const cell = Cell(w,h,false);
    assert.equal(cell,135);
    assert.equal(Cell(w,h,true),16);
    for (const [x,y,c,s] of f.pixels) {
      if (x >= w || y >= h) continue;
      assert.equal(Pattern(x,y,cell,'checker'),c);
      assert.equal(Pattern(x,y,cell,'stripes'),s);
    }
  }
});

test('burn-in paired noise balances every subpixel', () => {
  f.pairs.forEach((k,i) => {
    const count = 68*135*3;
    const a = Noise(k,count), b = Noise(k,count,true);
    assert.equal(a.slice(0,24).map(x => x/255).join(''),f.bits[i]);
    assert.ok(a.every((v,j) => v+b[j] === 255));
    assert.deepEqual(Offset(k,16),f.offsets[i]);
  });
});

test('burn-in noise moves the borders of its cells', () => {
  for (const cell of [8,16,33]) {
    const uses = [new Map(),new Map()];
    for (let k = 0; k < 1800; k++) { // 30 minutes
      Offset(k,cell).forEach((v,axis) => {
        assert.ok(v >= 0 && v < cell);
        uses[axis].set(v,(uses[axis].get(v) ?? 0)+1);
      });
    }
    for (const u of uses) {
      assert.equal(u.size,cell);
      assert.ok(Math.max(...u.values()) < 2*1800/cell);
    }
  }
});

test('burn-in sweep and full color cycles', () => {
  assert.deepEqual(f.times.map(t => Color('sweep',t,30)[0]),f.sweep);
  for (const m of ['rgb','blackWhite']) {
    f[m].forEach((expected,i) => {
      for (const t of [i*5,(i+1)*5-0.001,(i+f[m].length)*5]) {
        const [r,g,b] = Color(m,t,5);
        assert.equal((r<<16)+(g<<8)+b, expected);
      }
    });
  }
});

test('burn-in pause, timeout, restart and confirmation levels', () => {
  for (const id of ['U01','U02']) {
    const r = new Run(id,10);
    r.advance(7);
    r.shift(1);
    assert.equal(r.grayIndex,1);
    r.toggle();
    r.advance(100);
    assert.equal(r.elapsed,7);
    for (const d of [1,-1]) {
      for (let j=0;j<3;j++) r.shift(d);
      assert.equal(r.grayIndex,1-d);
    }
    r.toggle();
    r.advance(3);
    assert.equal(r.done,true);
    assert.equal(r.checking,id === 'U01');
    assert.equal(r.grayIndex,1);
    if (id === 'U02') r.toggle();
    r.toggle();
    assert.equal(r.done,id === 'U02');
    assert.equal(r.elapsed,id === 'U02' ? 10 : 0);
  }
});
