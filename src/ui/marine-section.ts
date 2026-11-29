import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { coordinate } from '../core/catchment-sites.ts'
import { coastlineAt,marineSection,type MarineSection } from '../core/marine-section.ts'
import { reachesShore } from '../core/coastal-profile.ts'
import { h } from './pixels.ts'

type View={a:ContinentalAtlas;f:EnvironmentFrame;hour:number}

function profile(canvas:HTMLCanvasElement,points:MarineSection,from:number,to:number,low:(i:number)=>number,high:(i:number)=>number,tidal:boolean){
  const g=canvas.getContext('2d')!,w=canvas.width,height=canvas.height
  const near=points.filter(p=>p.distance>=from&&p.distance<=to)
  g.fillStyle='#172b30';g.fillRect(0,0,w,height)
  if(!near.length)return
  const lo=tidal?Math.min(-2,Math.floor(Math.min(...near.filter(p=>p.connected).map(p=>low(p.source))))):Math.floor(Math.min(...near.map(p=>p.meters),0)/100)*100
  const hi=tidal?Math.max(2,Math.ceil(Math.max(...near.filter(p=>p.connected).map(p=>high(p.source))))):Math.max(lo+10,Math.ceil(Math.max(...near.map(p=>p.meters),0)/100)*100)
  const x=(km:number)=>48+(w-58)*(km-from)/Math.max(.01,to-from),y=(m:number)=>height-23-(height-39)*(m-lo)/(hi-lo)
  g.font='12px sans-serif'
  const ticks=[...new Set([hi,0,lo])]
  const labels=ticks.map(y)
  for(let i=1;i<labels.length;i++)labels[i]=Math.max(labels[i],labels[i-1]+15)
  labels[labels.length-1]=Math.min(labels[labels.length-1],y(lo))
  for(let i=labels.length-2;i>=0;i--)labels[i]=Math.min(labels[i],labels[i+1]-15)
  for(const [i,m] of ticks.entries()){
    const at=y(m),label=labels[i]
    g.fillStyle='#476066';g.fillRect(45,y(m),w-55,1)
    if(Math.abs(label-at)>1){
      g.beginPath();g.moveTo(36,label);g.lineTo(44,at);g.strokeStyle='#9aada8';g.stroke()
    }
    g.fillStyle='#e5e4cd';g.fillText(m.toFixed(0),3,label+3)
  }
  g.save();g.beginPath();g.rect(47,14,w-55,height-36);g.clip()
  g.beginPath();g.moveTo(x(near[0].distance),y(lo));for(const p of near)g.lineTo(x(p.distance),y(p.meters))
  g.lineTo(x(near.at(-1)!.distance),y(lo));g.closePath();g.fillStyle='#697260';g.fill()
  g.beginPath();for(const [i,p] of near.entries()){if(i)g.lineTo(x(p.distance),y(p.meters));else g.moveTo(x(p.distance),y(p.meters))}
  g.strokeStyle='#f0cea1';g.lineWidth=1.4;g.stroke()
  for(const [level,color] of [[low,'#6eacc6'],[high,'#a7e4cb']] as const){
    g.beginPath();let active=false
    for(let i=1;i<near.length;i++){
      const a=near[i-1],b=near[i]
      if(!b.connected){active=false;continue}
      const l=level(a.connected?a.source:b.source),r=level(b.source)
      const d0=l-a.meters,d1=r-b.meters
      if(d0<0&&d1<0){active=false;continue}
      const t=d0===d1?0:d0/(d0-d1),cross=x(a.distance+t*(b.distance-a.distance)),crossY=y(l+t*(r-l))
      if(!active)g.moveTo(d0<0?cross:x(a.distance),d0<0?crossY:y(l))
      g.lineTo(d1<0?cross:x(b.distance),d1<0?crossY:y(r));active=d1>=0
    }
    g.strokeStyle=color;g.stroke()
  }
  g.restore();g.fillStyle='#e6e2c9';g.fillText(from.toFixed(0)+' km',45,height-5);g.textAlign='right';g.fillText(to.toFixed(0)+' km',w-10,height-5);g.textAlign='left'
}

export function marineSectionPanel(view:()=>View|null){
  const root=h('details','sediment-panel marine-section'),select=h('select'),notes=h('p','formation-meta'),level=h('p','study-note'),gallery=h('div','bank-gallery')
  root.hidden=true;root.append(h('summary','','해안에서 대륙사면까지'),select,notes,gallery,level)
  select.setAttribute('aria-label','해안·해저 단면 관측점')
  function figure(caption:string){
    const f=h('figure'),c=h('canvas');c.width=420;c.height=184;c.setAttribute('aria-label',caption)
    f.append(c,h('figcaption','',caption));gallery.append(f);return c
  }
  const whole=figure('해안에서 바깥 바다까지 · 바닥 고도(m)'),shore=figure('물가 확대 · 저조는 파랑, 고조는 연두')
  let previous:ContinentalAtlas|undefined,station=-1,section:MarineSection=[]
  function draw(){
    const v=view(),m=v?.a.margin
    root.hidden=!m
    if(!root.open||!m||!v||!v.f.planet)return
    if(previous!==v.a){
      previous=v.a;station=-1;select.replaceChildren()
      for(const name of Object.keys(m.sites))select.add(new Option(name,name))
    }
    if(!select.options.length)return
    const i=m.sites[select.value]
    if(i!==station){station=i;section=marineSection(v.a,i)}
    if(!section.length)return
    const c=m.origin[i],hours=v.f.planet.hours
    let lo=0,hi=0
    for(let k=1;k<hours.length;k++){if(hours[k].tide[c]<hours[lo].tide[c])lo=k;if(hours[k].tide[c]>hours[hi].tide[c])hi=k}
    const low=(j:number)=>hours[lo].tide[j],high=(j:number)=>hours[hi].tide[j]
    const tidal=v.f.planet.grains?.tidalConnected
    const points=tidal?section.map(p=>p.connected&&!p.marine&&!reachesShore(v.a,tidal,p.cell,p.source,p.meters)?{...p,connected:false}:p):section
    const first=coastlineAt(points,high),last=coastlineAt(points,low),end=points.at(-1)!.distance
    const mid=first===undefined||last===undefined?coastlineAt(points,()=>0)??end/2:(first+last)/2
    const span=Math.max(12,20015/v.a.height*.09,Math.abs((last??mid)-(first??mid))*.8)
    profile(whole,points,0,end,low,high,false)
    profile(shore,points,Math.max(0,mid-span),Math.min(end,mid+span),low,high,true)
    notes.textContent=v.a.settings.seed+' · '+coordinate(i,v.a)+' · '+v.f.day+'일 · 대륙붕 폭 지표 '+m.shelfKm[i].toFixed(0)+' km · 관측점 수심 '+(-5500*v.a.elevation[i]).toFixed(0)+' m'+(m.canyonM[i]>=1?' · 해저 골 절개 '+m.canyonM[i].toFixed(0)+' m':'')
    level.textContent='조위 3시간 관측 · 저조 '+(lo*3)+'시 '+low(c).toFixed(2)+' m · 고조 '+(hi*3)+'시 '+high(c).toFixed(2)+' m'+(first===undefined||last===undefined?' · 이 단면의 관측 범위에서 두 물선을 모두 찾지 못했습니다.':' · 기준 바닥을 따라 보간한 물선 이동 '+Math.abs(last-first).toFixed(2)+' km')
  }
  select.onchange=root.ontoggle=draw
  return {root,draw}
}

