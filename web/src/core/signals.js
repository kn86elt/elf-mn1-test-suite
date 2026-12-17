export const A = 10 ** (-18 / 20);
export const R = A / Math.sqrt(2);
export const Types = ['noise', 'sweep', 'sine', 'dual'];
export const Sines = [20,31.5,63,125,250,500,1000,2000,4000,8000,16000,20000];
export const Duals = [[60,7000,4],[250,8000,4],[19000,20000,1]];
export const Intervals = [0,10,30,60,300];
export const Sources = [
  ...['white','pink'].map(value => ({ type:'noise', value })),
  { type:'sweep', value:0 },
  ...Sines.map(value => ({ type:'sine', value })),
  ...Duals.map((_, value) => ({ type:'dual', value })),
];
export function Configure(spec) {
  Sines.splice(0,Sines.length,...spec.sines);
  Duals.splice(0,Duals.length,...spec.duals);
  Intervals.splice(0,Intervals.length,...spec.intervals);
  Types.splice(0,Types.length,...spec.types);
  Sources.splice(0,Sources.length,
    ...spec.noise.map(value=>({type:'noise',value})), {type:'sweep',value:0},
    ...Sines.map(value=>({type:'sine',value})), ...Duals.map((_,value)=>({type:'dual',value})));
}
export const Top = fs => Math.min(20000, fs / 2 - 1000);
export function Random(seed = 1) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// In-place radix-2 inverse transform, with the positive exponent.
export function Inverse(real, imag) {
  const n = real.length;
  for (let i=1,j=0;i<n;i++) {
    let bit=n>>1;
    for (;j&bit;bit>>=1) j^=bit;
    j^=bit;
    if (i<j) {
      [real[i],real[j]]=[real[j],real[i]];
      [imag[i],imag[j]]=[imag[j],imag[i]];
    }
  }
  for (let size=2;size<=n;size*=2) {
    const angle=2*Math.PI/size, wr0=Math.cos(angle), wi0=Math.sin(angle);
    for (let i=0;i<n;i+=size) {
      let wr=1,wi=0;
      for (let j=0;j<size/2;j++) {
        const p=i+j,q=p+size/2, tr=wr*real[q]-wi*imag[q], ti=wr*imag[q]+wi*real[q];
        real[q]=real[p]-tr; imag[q]=imag[p]-ti;
        real[p]+=tr; imag[p]+=ti;
        const w=wr*wr0-wi*wi0;
        wi=wr*wi0+wi*wr0; wr=w;
      }
    }
  }
  for (let i=0;i<n;i++) { real[i]/=n; imag[i]/=n; }
}
export function Playable(source, fs) {
  if (source.type==='sine') return source.value<=Top(fs);
  if (source.type==='dual') return Duals[source.value].slice(0,2).every(f=>f<=Top(fs));
  return Top(fs)>20;
}
export function Generate(source, fs) {
  if (!Playable(source,fs)) return null;
  if (source.type==='noise') {
    const n=2**(19+Math.max(0,Math.round(Math.log2(fs/48000))));
    const real=new Float64Array(n), imag=new Float64Array(n), random=Random();
    const lo=Math.ceil(20*n/fs), hi=Math.floor(Top(fs)*n/fs);
    let sum=0;
    for (let k=lo;k<=hi;k++) {
      const m=source.value==='pink'?1/Math.sqrt(k):1, phase=2*Math.PI*random();
      sum+=m*m;
      real[k]=real[n-k]=m*Math.cos(phase);
      imag[k]=m*Math.sin(phase); imag[n-k]=-imag[k];
    }
    Inverse(real,imag);
    const gain=n*R/Math.sqrt(sum/2)/2;
    return Float32Array.from(real,x=>x*gain);
  }
  const n=(source.type==='sweep'?10:2)*fs, out=new Float32Array(n);
  const k=Math.log(Top(fs)/20)/10, fade=Math.min(Math.round(.03*fs),Math.floor(n/2));
  for (let i=0;i<n;i++) {
    let x;
    if (source.type==='sine') x=A*Math.sin(2*Math.PI*source.value*i/fs);
    else if (source.type==='dual') {
      const [f,g,ratio]=Duals[source.value], b=A/Math.sqrt(ratio*ratio+1);
      x=ratio*b*Math.sin(2*Math.PI*f*i/fs)+b*Math.sin(2*Math.PI*g*i/fs);
    } else {
      x=A*Math.sin(2*Math.PI*20*Math.expm1(k*i/fs)/k);
      const d=Math.min(i,n-1-i);
      if (d<fade) x*=.5-.5*Math.cos(Math.PI*(d+.5)/fade);
    }
    out[i]=x;
  }
  return out;
}
export function Clock(seconds) {
  const s=Math.max(0,Math.floor(seconds));
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':');
}
export function Next(index, origin, now, interval, all, fs) {
  if (!interval) return { index, origin };
  const steps=Math.max(0,Math.floor((now-origin)/interval));
  if (!steps) return { index, origin };
  const indices=Sources.map((s,i)=>i).filter(i=>(all||Sources[i].type===Sources[index].type)&&Playable(Sources[i],fs));
  if (!indices.length) return { index, origin:origin+steps*interval };
  const pos=indices.indexOf(index);
  return { index:indices[((pos+steps)%indices.length+indices.length)%indices.length], origin:origin+steps*interval };
}
/** Runs from the first play until the output is lost; stopping the sound does not stop it. */
export class Elapsed {
  constructor() { this.start=null; this.value=0; }
  play(now) { if (this.start===null) { this.start=now; this.value=0; } }
  seconds(now) { return this.start===null?this.value:Math.max(0,now-this.start); }
  stop(now) { this.value=this.seconds(now); this.start=null; }
}
