import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { cellAngles } from '../src/core/sphere.ts'
import { lithologies } from '../src/core/geologic-history.ts'
import { makeDunePatch, stepDunePatch } from '../src/core/aeolian.ts'

const destination = process.argv[2]
if (!destination) throw Error('사용법: node scripts/export-dune-study.mjs 출력.html [시드 ...]')
const seeds = process.argv.slice(3)
const days = 40
const encode = a => Buffer.from(Float32Array.from(a).buffer).toString('base64')
const bounds = { surface:[Infinity,-Infinity], thickness:[0,0], change:[0,0] }
function place(a) {
  let best = -1, score = -Infinity
  for (let i = 0; i < a.water.length; i++) {
    if (a.marine[i] || a.water[i] === 2 || a.rivers.active[i] || a.temperature[i] < 4) continue
    const rock = lithologies[a.geology.lithology[i]]
    const sand = Math.max(0, a.geology.coverDepthM[i] - .012) * (1 - rock.gravel - rock.fines)
    if (sand <= .02) continue
    const candidate = -a.rain[i] + .20 * Math.min(1, sand / .18)
    if (candidate > score) { score = candidate; best = i }
  }
  if (best < 0) throw Error(a.settings.seed + '에서 마른 육상 모래 공급지를 찾지 못했습니다.')
  return best
}
function summarize(patch) {
  let volume = 0, moment = 0
  for (let i = 0; i < patch.sandMm.length; i++) {
    const amount = patch.sandMm[i] / 1000 * patch.areaM2[i]
    volume += amount
    moment += amount * ((i % patch.width + .5) * patch.dx[i])
    const z = patch.bedM[i] + patch.sandMm[i] / 1000
    bounds.surface[0] = Math.min(bounds.surface[0],z); bounds.surface[1] = Math.max(bounds.surface[1],z)
    bounds.thickness[1] = Math.max(bounds.thickness[1],patch.sandMm[i] / 1000)
    bounds.change[1] = Math.max(bounds.change[1],Math.abs(patch.changeMm[i]) / 1000)
  }
  return {volume,center:(moment+patch.wrapMomentM4)/volume}
}
function makeCase(seed) {
  const a = continentalAtlas({...EARTH_PLANET,seed}), cell = place(a)
  const {lon,lat} = cellAngles(cell,a.width,a.height)
  const first = makeDunePatch(a,cell), start = summarize(first)
  const frames = [-9,9].map(east => {
    const p = makeDunePatch(a,cell), result=[]
    for (let day = 0; day <= days; day++) {
      if (day) stepDunePatch(p,east,0,6)
      result.push({...summarize(p), pixels: encode(p.sandMm)})
    }
    return result
  })
  return { seed, cell, lon:lon*180/Math.PI, lat:lat*180/Math.PI,
    rock:lithologies[a.geology.lithology[cell]].name, cover:a.geology.coverDepthM[cell],
    width:first.width, height:first.height, spacing:first.dy, start, bed:encode(first.bedM), frames }
}
const cases = Object.fromEntries((seeds.length ? seeds : ['솔바람','은모래']).map(s => [s,makeCase(s)]))
for (const range of Object.values(bounds)) {
  range[0] = Math.floor(range[0]*10)/10
  range[1] = Math.max(.1, Math.ceil(range[1]*10)/10)
}
bounds.change[0] = -bounds.change[1]
const data = JSON.stringify({cases,bounds,days}).replaceAll('<','\\u003c')
const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>바람이 옮긴 모래</title><style>
:root{color-scheme:dark;--page:#151e1c;--panel:#1b2723;--ink:#e3e8d9;--muted:#b3c0b5;--rule:#3c4c44;--gold:#ecd398}*{box-sizing:border-box}body{margin:0 auto;max-width:1120px;padding:30px 22px 45px;background:var(--page);color:var(--ink);font:15px/1.55 system-ui,"Malgun Gothic",sans-serif}h1,h2,p,figure{margin:0}h1{font-size:clamp(27px,4vw,42px);letter-spacing:-.05em}h2{font-size:19px;margin:20px 0 5px}p{color:var(--muted);max-width:90ch}header{border-bottom:1px solid var(--rule);padding-bottom:15px}a{color:var(--gold)}.tools{display:flex;flex-wrap:wrap;align-items:end;gap:8px 15px;margin:15px 0 9px}.tools label{display:grid;gap:3px;color:var(--muted);font-size:13px}.range{min-width:190px;flex:1;max-width:330px}select,button{font:inherit;border-radius:3px;background:#25362d;color:var(--ink);border:1px solid #5a7361;padding:5px 8px}button{cursor:pointer}button:focus-visible,select:focus-visible,input:focus-visible,canvas:focus-visible{outline:2px solid var(--gold);outline-offset:2px}input{accent-color:#dbbb7a}.leg{font-size:13px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;color:var(--muted);margin:8px 0}.bar{width:110px;height:8px;display:inline-block}.scene{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.scene figure{padding:8px;background:var(--panel);border:1px solid var(--rule)}.scene canvas{width:100%;display:block;aspect-ratio:1.6;image-rendering:pixelated;cursor:crosshair}.head{display:flex;gap:5px;align-items:baseline;flex-wrap:wrap;margin-bottom:4px}.head b{font-size:16px}.head small,.reading,summary{color:var(--gold)}.reading{font-variant-numeric:tabular-nums;font-size:13px;margin-top:3px}.site{margin-top:5px;font-size:13px}.slice{width:100%;height:180px;display:block;margin:7px 0;border:1px solid var(--rule);background:var(--panel)}.axis{color:var(--muted);font-size:13px}.key{display:flex;flex-wrap:wrap;gap:12px;font-size:13px}.key b{font-weight:500}.row{display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap}.row label{font-size:13px;color:var(--muted)}.row input{max-width:52%}details{margin-top:17px;border-top:1px solid var(--rule);padding-top:10px}summary{cursor:pointer}details p{font-size:14px;margin:6px 0}
@media(max-width:600px){body{padding:16px 10px 34px}.scene{gap:3px}.scene figure{padding:3px}.head{display:grid;align-content:start;gap:1px;min-height:39px}.head b,.head small{display:block;white-space:nowrap}.head b{font-size:13px}.head small,.reading{font-size:11px}.tools{gap:6px}.range{min-width:115px}.scene canvas{min-width:0}.bar{width:70px}.slice{height:155px}}
</style>
<header><h1>바람이 옮긴 모래</h1><p>같은 암반과 모래 피복에서 바람의 방향만 바꿨습니다. 40일 동안 바뀐 표면과 모래의 이동을 비교합니다.</p></header>
<div class="tools"><label>행성<select id="seed"></select></label><label>지도<select id="mode"><option value="surface">표면 높이</option><option value="thickness">모래 두께</option><option value="change">침식·퇴적</option></select></label><label class="range"><span>경과 <b id="dayLabel"></b></span><input type="range" id="day" min="0" max="40" step="1" value="40"></label><button type="button" id="play">재생</button></div>
<p class="site" id="site"></p><div class="leg"><span id="lo"></span><i class="bar" id="bar"></i><span id="hi"></span><span id="legend"></span></div>
<section class="scene" aria-label="같은 범례로 본 세 표면"><figure><figcaption class="head"><b>← 서쪽으로</b><small>동풍 9 m/s</small></figcaption><canvas id="west" aria-label="동풍 실험"></canvas><div class="reading" id="mw"></div></figure><figure><figcaption class="head"><b>시작 지형</b><small>0일</small></figcaption><canvas id="zero" aria-label="동일한 시작 지형"></canvas><div class="reading" id="mi"></div></figure><figure><figcaption class="head"><b>동쪽으로 →</b><small>서풍 9 m/s</small></figcaption><canvas id="east" aria-label="서풍 실험"></canvas><div class="reading" id="me"></div></figure></section>
<h2>같은 줄의 지표 단면</h2><div class="row"><label for="row">북쪽에서의 거리</label><input type="range" id="row" min="0" max="39" step="1" value="20"><span id="rowLabel"></span></div><p class="axis">지도에서 위치를 누르거나 위 슬라이더로 단면을 옮길 수 있습니다. 가로축은 서쪽 가장자리에서의 거리입니다.</p>
<canvas class="slice" id="profile" aria-label="세 표면의 동서 방향 단면"></canvas><div class="key"><b style="color:#efcc83">━ 동풍</b><b style="color:#dcddcd">┄ 시작 지형</b><b style="color:#8ed4cd">━ 서풍</b></div>
<p class="site" id="mass"></p><details><summary>격자와 실험 조건</summary><p>각 행성에서 형성 당시 비가 적고 모래 공급 가능량이 있는 육지를 골랐습니다. 기반암과 피복은 그 격자의 속성을 사용하고 세부 기복은 좌표와 시드로 생성합니다. 2 m 격자가 표현하는 국지 지형은 행성 격자에서 직접 측량한 지형과 구분합니다.</p><p>128 × 80 m 실험 구역에서 토양 수분을 모형 저장 용량의 6%로 두고 비·눈·침수 없이 동풍과 서풍을 각각 적용합니다. 맞은편 가장자리가 이어져 모래가 한쪽에 벽처럼 쌓이지 않습니다. 질량중심 변위는 경계를 넘어간 거리를 합산합니다. 표면 높이의 기준은 국지 기반면입니다.</p><p>모래 공급량, 지형에 따른 전단 차와 이웃으로 넘긴 체적으로 침식·퇴적을 계산합니다. 전단의 문턱과 수지 개념을 적용했으며 난류·포화 거리·실제 사구 이동 속도는 별도 보정이 필요합니다. <a href="https://doi.org/10.1103/PhysRevLett.88.054301">Kroy 외, 2002</a></p></details>
<script type="application/json" id="model">${data}</script><script>
const {cases,bounds,days}=JSON.parse(document.getElementById('model').textContent);
const by=id=>document.getElementById(id), seed=by('seed'), mode=by('mode'), day=by('day'), row=by('row');
for(const name of Object.keys(cases))seed.add(new Option(name,name));
function typed(encoded){const raw=atob(encoded),arr=Uint8Array.from(raw,c=>c.charCodeAt(0));return new Float32Array(arr.buffer)}
const palettes={surface:['#45483c','#75745b','#9e8863','#c7a376','#dbc397','#ebd7b0'],thickness:['#3b4841','#656953','#97805c','#c19766','#dbb67e','#edd4a2'],change:['#884d34','#c69260','#b3b190','#759d94','#316673']};
const rgb=Object.fromEntries(Object.entries(palettes).map(([k,colors])=>[k,colors.map(h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)))]));
let state,timer;
function setCase(){state=cases[seed.value];if(!state.decoded){state.decoded=typed(state.bed);for(const frames of state.frames)for(const frame of frames)frame.decoded=typed(frame.pixels)}const peak=state.frames[0][0].decoded;let best=-1,y=0;for(let k=3;k<state.height-3;k++){let total=0;for(let x=0;x<state.width;x++)total+=peak[k*state.width+x];if(total>best){best=total;y=k}}row.value=y;render()}
function field(p,i,kind){if(kind==='surface')return state.decoded[i]+p[i]*.001;if(kind==='change')return (p[i]-state.frames[0][0].decoded[i])*.001;return p[i]*.001}
function map(canvas,p,kind){const w=state.width,h=state.height;canvas.width=w;canvas.height=h;const g=canvas.getContext('2d'),image=g.createImageData(w,h),colors=rgb[kind],[lo,hi]=bounds[kind];
for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x,k=4*i,t=Math.max(0,Math.min(colors.length-1,(field(p,i,kind)-lo)/(hi-lo)*(colors.length-1))),a=Math.floor(t),b=Math.min(a+1,colors.length-1);
let shade=1;if(kind==='surface'){const left=y*w+Math.max(0,x-1),right=y*w+Math.min(w-1,x+1),up=Math.max(0,y-1)*w+x,down=Math.min(h-1,y+1)*w+x;const sx=(field(p,right,kind)-field(p,left,kind))/(state.spacing*2),sy=(field(p,down,kind)-field(p,up,kind))/(state.spacing*2);shade=Math.max(.72,Math.min(1.16,1+.60*sx+.42*sy))}
for(let c=0;c<3;c++)image.data[k+c]=Math.min(255,(colors[a][c]*(1-(t-a))+colors[b][c]*(t-a))*shade);image.data[k+3]=255}
g.putImageData(image,0,0);g.fillStyle='#f3d58a';g.fillRect(0,+row.value,2,1);g.fillRect(w-2,+row.value,2,1)}
function chart(readings){const c=by('profile'),w=Math.max(240,Math.round(c.clientWidth)),h=Math.max(120,Math.round(c.clientHeight));c.width=w;c.height=h;const g=c.getContext('2d'),[lo,hi]=bounds.surface,l=43,r=w-12,top=10,bottom=h-23;
const py=v=>bottom-(v-lo)/(hi-lo)*(bottom-top);g.font='11px system-ui';g.fillStyle='#becabe';
for(let k=0;k<=2;k++){const v=lo+k*(hi-lo)/2,y=py(v);g.fillText(v.toFixed(1)+' m',2,y+4);g.strokeStyle='#425248';g.beginPath();g.moveTo(l,y);g.lineTo(r,y);g.stroke()}
for(const frac of [0,.25,.5,.75,1]){const x=l+(r-l)*frac;g.textAlign=frac===0?'left':frac===1?'right':'center';g.fillText(Math.round(frac*state.width*state.spacing)+' m',x,h-5)}g.textAlign='left';
for(const [idx,stroke] of [[0,'#efcc83'],[2,'#8ed4cd'],[1,'#dcddcd']]){g.strokeStyle=stroke;g.lineWidth=idx===1?1.5:2;g.setLineDash(idx===1?[5,4]:[]);g.beginPath();const p=readings[idx].decoded;for(let x=0;x<state.width;x++){const i=(+row.value)*state.width+x,px=l+(r-l)*(x+.5)/state.width,y=py(field(p,i,'surface'));if(x)g.lineTo(px,y);else g.moveTo(px,y)}g.stroke()}g.setLineDash([])}
function render(){const t=+day.value,kind=mode.value,readings=[state.frames[0][t],state.frames[0][0],state.frames[1][t]],c=state;
const coord=(n,pos,neg)=>Math.abs(n).toFixed(2)+'°'+(n<0?neg:pos);
by('site').textContent=c.seed+' · '+coord(c.lat,'N','S')+' '+coord(c.lon,'E','W')+' · '+c.rock+' · 모래 공급지의 피복 두께 '+c.cover.toFixed(2)+' m';
by('dayLabel').textContent=t+'일';by('rowLabel').textContent=((+row.value+.5)*c.spacing)+' m';
by('lo').textContent=bounds[kind][0].toFixed(1)+' m';by('hi').textContent=bounds[kind][1].toFixed(1)+' m';by('bar').style.background='linear-gradient(90deg,'+palettes[kind].join(',')+')';by('legend').textContent={surface:'국지 기반면 기준 지표 높이 · 같은 방향의 사광',thickness:'단위 면적당 현재 모래 두께',change:'황갈색은 침식 · 연회갈색은 변화 없음 · 청록색은 퇴적'}[kind];
['west','zero','east'].forEach((id,i)=>map(by(id),readings[i].decoded,kind));['mw','mi','me'].forEach((id,i)=>{const shift=readings[i].center-state.start.center;by(id).textContent=i===1?'중심 '+state.start.center.toFixed(2)+' m':'중심 '+(shift<0?'서쪽 ':'동쪽 ')+Math.abs(shift).toFixed(2)+' m'});
by('mass').textContent='모래 체적 · 시작 '+state.start.volume.toFixed(3)+' m³ · 동풍 '+readings[0].volume.toFixed(3)+' m³ · 서풍 '+readings[2].volume.toFixed(3)+' m³';chart(readings);document.documentElement.dataset.ready='true'}
function stop(){clearInterval(timer);timer=null;by('play').textContent='재생'}
by('play').onclick=()=>{if(timer){stop();return}if(+day.value>=days)day.value=0;render();by('play').textContent='정지';timer=setInterval(()=>{day.value=+day.value+1;render();if(+day.value>=days)stop()},150)};
for(const id of ['west','zero','east'])by(id).onclick=e=>{const box=e.currentTarget.getBoundingClientRect();row.value=Math.max(0,Math.min(state.height-1,Math.floor((e.clientY-box.top)/box.height*state.height)));render()};
seed.onchange=()=>{stop();setCase()};mode.onchange=render;day.oninput=()=>{stop();render()};row.oninput=render;window.addEventListener('resize',render);setCase()
</script></html>`
writeFileSync(resolve(destination),html,'utf8')
console.log('바람 대조 ' + Object.keys(cases).length + '개 시드 · 방향마다 ' + (days+1) + '장')
