import { Clock, Duals, Elapsed, Generate, Intervals, Next, Playable, Sources, Types } from '../core/signals.js';
import { h } from './dom.js';

const KEY='mn1ts.signals';
const typeNames={noise:'ノイズ',sweep:'スイープ',sine:'サイン波',dual:'デュアルトーン'};
const hz=f=>f>=1000?f/1000+' kHz':f+' Hz';
export const SourceName=s=>s.type==='noise'?(s.value==='white'?'ホワイトノイズ':'ピンクノイズ')
  :s.type==='sweep'?'スイープ':s.type==='sine'?'サイン波 '+hz(s.value)
  :Duals[s.value].slice(0,2).map(hz).join(' + ');

export class SignalsView {
  constructor(app) {
    this.app=app; this.player=app.player; this.view=app.audioView;
    this.clock=new Elapsed(); this.cache=new Map(); this.last={noise:1,sweep:0,sine:6,dual:0};
    let saved; try { saved=JSON.parse(localStorage.getItem(KEY)); } catch {}
    for (const type of Types) {
      const count=Sources.filter(s=>s.type===type).length;
      if (Number.isInteger(saved?.last?.[type]) && saved.last[type]>=0 && saved.last[type]<count) this.last[type]=saved.last[type];
    }
    this.type=Types.includes(saved?.type)?saved.type:'noise';
    this.route=['L+R','L','R'].includes(saved?.route)?saved.route:'L+R';
    this.interval=Intervals.includes(saved?.interval)?saved.interval:0;
    this.all=saved?.all===true; this.awake=saved?.awake===true;
    this.running=false; this.message=''; this.active=false; this.token=0;
    document.addEventListener('visibilitychange',()=>{ if (!document.hidden && this.active && this.running && this.awake) this.lockScreen(); });
    window.addEventListener('pagehide',()=>{ if(this.active) this.stop(); });
  }
  save() { try { localStorage.setItem(KEY,JSON.stringify({last:this.last,type:this.type,route:this.route,interval:this.interval,all:this.all,awake:this.awake})); } catch {} }
  get indices() { return Sources.map((s,i)=>s.type===this.type?i:-1).filter(i=>i>=0); }
  get index() { return this.indices[this.last[this.type]]; }
  get source() { return Sources[this.index]; }
  get playing() { return this.running; }
  analysers() { return this.player.analysers(); }
  currentBuffer() { return this.cache.get(this.index); } // not the player's: the old sound may still be fading out
  open() {
    this.active=true; this.message=''; this.clock=new Elapsed(); this.view.scopeMode='wave';
    const {el}=this.app;
    el.home.hidden=true; el.stage.hidden=false; el.hud.hidden=false;
    el.stage.classList.add('split','audio-pcm');
    el.stage.classList.remove('hide-cursor'); // left by a display test without its panel
    this.view.signalDisplay=()=>this.display();
    this.view.signalSource=this;
    this.view.start({id:'U03'});
    this.render();
    this.timer=setInterval(()=>this.tick(),100);
  }
  display() {
    const d=new Date();
    const date=[d.getHours(),d.getMinutes(),d.getSeconds()].map(n=>String(n).padStart(2,'0')).join(':');
    let message=this.message;
    if (!message) {
      message=this.running?this.route:'停止中（無音）';
      if (this.running && this.interval) message+=' ・ 次まで '+Clock(Math.ceil(Math.max(0,this.origin+this.interval-performance.now()/1000))).slice(3);
    }
    const s=this.source;
    const freq=s.type==='sine'?s.value:s.type==='dual'?[60,250,1000][s.value]:0;
    return {asset:'U03/'+this.index,name:SourceName(s),message,elapsed:this.clock.seconds(performance.now()/1000),
      date,region:{type:freq?'tone':s.type,start:0,end:Infinity,freq}};
  }
  render() {
    const hud=this.app.el.hud;
    const select=(label,values,current,change,format=String,options)=>h('label',{class:'signal-row'},label,
      h('select',{onchange:e=>{change(values[e.target.selectedIndex]);this.changed(options);}},
        values.map(v=>h('option',{selected:v===current},format(v)))));
    const rows=[
      select('種類',Types,this.type,v=>{this.type=v;},v=>typeNames[v]),
    ];
    if (this.indices.length>1) rows.push(select('音源',this.indices,this.index,
      v=>{this.last[this.type]=this.indices.indexOf(v);},v=>SourceName(Sources[v])));
    rows.push(select('出力',['L+R','L','R'],this.route,v=>{this.route=v;},String,{resetOrigin:false}),
      select('自動切替',Intervals,this.interval,v=>{this.interval=v;},v=>v?v===60?'1 分':v===300?'5 分':v+' 秒':'しない',{restart:false}));
    if(this.interval) rows.push(select('切替の範囲',[false,true],this.all,v=>{this.all=v;},v=>v?'すべて':'この種類',{restart:false}));
    if(navigator.wakeLock) rows.push(h('label',{class:'check'},h('input',{type:'checkbox',checked:this.awake,onchange:e=>{
      this.awake=e.target.checked;this.save();if(this.running&&this.awake)this.lockScreen();else this.unlock();
    }}),'画面を消さない'));
    const button=(label,fn,cls)=>h('button',{type:'button',class:cls,onclick:fn},label);
    const look=this.app.lookPage;
    hud.replaceChildren(h('div',{class:'hud-content'},
      h('h2',{},look?'外観':'U03 測定用音源'),
      button(look?'操作画面に戻る':'外観',()=>{this.app.lookPage=!look;this.render();}),
      ...(look?[h('div',{class:'params'},...this.app.buildLookRows())]:[
        h('p',{class:'warn audio-safety'},'音量を下げてから再生してください'),
        h('div',{class:'signal-options'},rows)])),
      h('section',{class:'hud-actions'},h('div',{class:'row'},
        button(this.running?'停止':'再生',()=>this.toggle(),'primary'),
        button('ヘルプ',()=>this.app.showHelp('U03')),button('終了',()=>{location.hash='#';}))));
  }
  changed({restart=true,resetOrigin=true}={}) {
    this.save(); this.message=''; if(resetOrigin)this.origin=performance.now()/1000;
    if(this.running&&restart) this.startVoice(false);
    this.render();
  }
  shift(type,delta) {
    if(type) this.type=Types[(Types.indexOf(this.type)+delta+Types.length)%Types.length];
    else this.last[this.type]=(this.last[this.type]+delta+this.indices.length)%this.indices.length;
    this.changed();
  }
  async startVoice(fresh) {
    const token=++this.token;
    try {
      const ctx=await this.player.ensureContext();
      if(token!==this.token||!this.active)return;
      const fs=ctx.sampleRate;
      if(this.fs!==fs){this.cache.clear();this.fs=fs;}
      if(!Playable(this.source,fs)){
        await this.player.stop();if(token!==this.token)return;
        this.running=false;this.message='この出力では鳴らせません';
        this.unlock();this.render();return;
      }
      const key=this.index;
      if(!this.cache.has(key)){
        const samples=Generate(this.source,fs),buf=ctx.createBuffer(2,samples.length,fs);
        buf.copyToChannel(samples,0);buf.copyToChannel(samples,1);this.cache.set(key,buf);
      }
      await this.player.stop();
      if(token!==this.token||!this.active)return;
      this.player.loop(this.cache.get(key),this.route);
      const now=performance.now()/1000;
      if(fresh){this.clock.play(now);this.origin=now;}
      this.running=true;this.message='';this.render();
      if(this.awake)this.lockScreen();
    } catch(e) {
      if(token===this.token)this.stop('音声出力が止まりました');
    }
  }
  toggle() { if(this.running)this.stop();else this.startVoice(true); }
  /** reason: the output is lost, so the elapsed time ends too. */
  stop(reason='') {
    ++this.token;
    if(reason)this.clock.stop(performance.now()/1000);
    this.running=false;this.message=reason;
    this.player.stop();this.unlock();if(this.active)this.render();
  }
  tick() {
    if(!this.running)return;
    if(this.player.ctx?.state!=='running'){this.stop('音声出力が止まりました');return;}
    const now=performance.now()/1000;
    const next=Next(this.index,this.origin,now,this.interval,this.all,this.fs);
    if(next.origin!==this.origin){
      this.origin=next.origin;
      const s=Sources[next.index];this.type=s.type;this.last[this.type]=this.indices.indexOf(next.index);
      this.save();this.startVoice(false);
    }
  }
  async lockScreen() {
    if(!navigator.wakeLock||this.lock)return;
    try { const lock=await navigator.wakeLock.request('screen');
      if(this.active&&this.running&&this.awake&&!this.lock) {
        this.lock=lock;
        lock.addEventListener('release',()=>{if(this.lock===lock)this.lock=null;});
      } else await lock.release();
    } catch {}
  }
  unlock() { this.lock?.release().catch(()=>{});this.lock=null; }
  key(e) {
    if(e.key==='Escape'){location.hash='#';}
    else if(e.key==='Enter'&&e.target.tagName!=='SELECT'&&e.target.tagName!=='BUTTON'){this.toggle();}
    else if(e.target.matches('select,input'))return;
    else if(e.key==='ArrowDown'||e.key==='ArrowUp')this.shift(false,e.key==='ArrowDown'?1:-1);
    else if(e.key==='ArrowRight'||e.key==='ArrowLeft')this.shift(true,e.key==='ArrowRight'?1:-1);
    else return;
    e.preventDefault();
  }
  close() {
    if(!this.active)return;
    this.stop();this.active=false;clearInterval(this.timer);this.cache.clear();
    this.view.signalDisplay=null;this.view.signalSource=this.player;this.view.stop();this.app.lookPage=false;this.app.help.close();
  }
}
