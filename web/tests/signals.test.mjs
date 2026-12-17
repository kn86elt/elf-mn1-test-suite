import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { A,R,Clock,Elapsed,Generate,Next,Playable,Random,Sources,Top } from '../src/core/signals.js';
const fixture=JSON.parse(readFileSync(new URL('../../shared/fixtures/signals.json',import.meta.url)));
const near=(a,b,t)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
test('signal random and clocks',()=>{
  const r=Random();fixture.random.forEach(v=>near(r(),v,1e-9));
  assert.deepEqual(fixture.seconds.map(Clock),fixture.clocks);
  const c=new Elapsed();c.play(10);near(c.seconds(20),10,0);c.play(15);near(c.seconds(20),10,0);c.stop(23);near(c.seconds(99),13,0);
  c.play(100);near(c.seconds(100),0,0);
});
test('spectral noise fixtures',()=>{
  for(const [j,value] of ['white','pink'].entries()){
    const a=Generate({type:'noise',value},48000);
    fixture.indices.forEach((i,k)=>near(a[i],fixture[value][k],2e-6));
    let peak=0;for(const x of a)peak=Math.max(peak,Math.abs(x));
    near(peak,fixture.peaks[j],2e-6);
  }
});
test('levels and supported frequencies',()=>{
  for(const fs of [44100,48000,96000])for(const source of Sources){
    const a=Generate(source,fs);assert.ok(a);
    let peak=0,sum=0;for(const x of a){peak=Math.max(peak,Math.abs(x));sum+=x*x;}
    assert.ok(peak<=10**(-6/20));
    if(source.type!=='sweep')near(20*Math.log10(Math.sqrt(sum/a.length)/R),0,.01);
    else {assert.ok(Math.abs(a[0])<1e-4);assert.ok(Math.abs(a.at(-1))<1e-4);}
  }
  assert.ok(Sources.every(s=>Playable(s,44100)));
  assert.deepEqual(Sources.filter(s=>!Playable(s,16000)).map(s=>[s.type,s.value]),
    [['sine',8000],['sine',16000],['sine',20000],['dual',1],['dual',2]]);
});
test('automatic switching keeps its origin',()=>{
  assert.deepEqual(Next(0,0,9.99,10,false,48000),{index:0,origin:0});
  assert.deepEqual(Next(0,0,10,10,false,48000),{index:1,origin:10});
  assert.deepEqual(Next(0,0,35,10,false,48000),{index:1,origin:30});
  assert.deepEqual(Next(Sources.length-1,0,10,10,true,48000),{index:0,origin:10});
});
test('periodic tones and sweep frequency',()=>{
  for(const source of Sources.filter(s=>s.type==='sine'||s.type==='dual')){
    const fs=48000, a=Generate(source,fs);
    assert.equal(a.length,2*fs);
    near(a[0],0,1e-6);
    near(a.at(-1),a[1]*-1,1e-6);
  }
  const fs=48000,a=Generate({type:'sweep',value:0},fs),i=5*fs;
  const f=Math.acos(Math.max(-1,Math.min(1,(a[i-1]+a[i+1])/(2*a[i]))))*fs/(2*Math.PI);
  near(f,Math.sqrt(20*Top(fs)),Math.sqrt(20*Top(fs))*.001);
});
