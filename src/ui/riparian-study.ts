import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { adjacentDivide,maxSpreadStep,riparianSource,riparianSpread,riparianSuitability } from '../core/riparian-dispersal.ts'
import { coordinate } from '../core/catchment-sites.ts'
import { regionCell } from '../core/region.ts'
import { waterDomain } from '../core/connected-habitats.ts'
import { button,h } from './pixels.ts'

export function riparianStudy(onSelect:(i:number)=>void){
  const root=h('details','riparian-study'),summary=h('summary','','하천변 초본의 분산 실험')
  const note=h('p','','관측일의 수분·기온·적설·염분을 고정합니다. 종자는 흐르는 강을 타고 이동하며, 육로로는 정착한 곳에서 다시 퍼집니다. 단계는 모형의 상대 이동 시간입니다.')
  const canvas=h('canvas','riparian-map'),key=h('p','','남색 물 · 연두색 정착 가능 · 황토색 종자 도달 · 진녹색 정착 · 흰 십자 출발점 · 밝은 점은 선택 지점까지의 이동 경로')
  const label=h('label','','분산 단계 '),slider=h('input'),amount=h('output'),stats=h('p'),point=h('p')
  slider.type='range';slider.min='0';slider.max=String(maxSpreadStep);slider.value='8';label.append(slider,amount)
  canvas.width=300;canvas.height=150;canvas.setAttribute('role','img')
  const controls=h('div','formation-shortcuts'),restart=button('이 지점을 출발점으로','text-btn'),home=button('출발점','text-btn')
  const down=button('인접 하류','text-btn'),across=button('분수계 너머','text-btn')
  controls.append(restart,home,down,across);root.append(summary,note,label,canvas,key,stats,controls,point)
  let atlas:ContinentalAtlas|undefined,frame:EnvironmentFrame|undefined,focus=-1,source=-1
  let result:ReturnType<typeof riparianSpread>|undefined
  function draw(){
    if(!root.open||!atlas||!frame)return
    const a=atlas,f=frame
    if(!result){
      if(source<0||waterDomain(a,source)!==0||riparianSuitability(a,f,source)<.35)source=riparianSource(a,f)
      result=riparianSpread(a,f,source);source=result.source
    }
    const step=Number(slider.value)
    amount.value=step+' / '+maxSpreadStep
    canvas.hidden=key.hidden=source<0;slider.disabled=home.disabled=source<0
    restart.disabled=focus<0||!a.rivers.active[focus]||riparianSuitability(a,f,focus)<.35
    down.disabled=source<0||a.downstream[source]<0;across.disabled=source<0||adjacentDivide(a,source)<0
    if(source<0){stats.textContent='이 날짜에 실험을 시작할 수 있는 하천변이 없습니다.';point.textContent='';return}
    const {arrival,established}=result,ctx=canvas.getContext('2d')!
    let arrived=0,grown=0
    for(let i=0;i<arrival.length;i++){
      if(arrival[i]>=0&&arrival[i]<=step)arrived++
      if(established[i]>=0&&established[i]<=step)grown++
    }
    const path=new Set<number>()
    if(arrival[focus]>=0&&arrival[focus]<=step){
      for(let j=focus;j>=0;j=result.predecessor[j])path.add(j)
    }
    const cols=25,rows=15,cw=canvas.width/cols,ch=canvas.height/rows
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const i=regionCell(a,source%a.width+x-12,Math.floor(source/a.width)+y-7)
      ctx.fillStyle=waterDomain(a,i)!==0?'#375b6c':established[i]>=0&&established[i]<=step?'#32674d'
        :arrival[i]>=0&&arrival[i]<=step?'#d5a45e':riparianSuitability(a,f,i)>=.35?'#b2bf91':'#887f70'
      ctx.fillRect(x*cw,y*ch,cw,ch)
    }
    ctx.strokeStyle='#74a9b0';ctx.lineWidth=1.4;ctx.beginPath()
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const gx=source%a.width+x-12,gy=Math.floor(source/a.width)+y-7,i=regionCell(a,gx,gy)
      if(!a.rivers.active[i]||a.downstream[i]<0||waterDomain(a,i)!==0)continue
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        if(regionCell(a,gx+dx,gy+dy)!==a.downstream[i])continue
        ctx.moveTo((x+.5)*cw,(y+.5)*ch);ctx.lineTo((x+.5+dx)*cw,(y+.5+dy)*ch)
      }
    }
    ctx.stroke()
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const i=regionCell(a,source%a.width+x-12,Math.floor(source/a.width)+y-7)
      if(path.has(i)){ctx.fillStyle='#ffe9ac';ctx.fillRect(x*cw+5,y*ch+4,3,3)}
      if(i===focus){ctx.strokeStyle='#302d2a';ctx.lineWidth=1;ctx.strokeRect(x*cw+1,y*ch+1,cw-2,ch-2)}
    }
    ctx.fillStyle='#fff7db';ctx.fillRect(12*cw+2,7*ch+4,8,2);ctx.fillRect(12*cw+5,7*ch+1,2,8)
    canvas.setAttribute('aria-label','분산 '+step+'단계. 종자 도달 '+arrived+'칸, 정착 '+grown+'칸. 출발점 주변 25 × 15칸')
    stats.textContent='출발점 '+coordinate(source,a)+' · 행성 전체 종자 도달 '+arrived+'칸 · 정착 '+grown+'칸'
    const stage=(k:number)=>k<0||k>maxSpreadStep?'범위 밖':k+'단계'
    point.textContent='선택 지점 · '+coordinate(focus,a)+' · 정착 적합도 '+Math.round(100*riparianSuitability(a,f,focus))+'/100'
      +' · 첫 도달 '+stage(arrival[focus])+' · 첫 정착 '+stage(established[focus])
  }
  root.ontoggle=draw;slider.oninput=draw
  restart.onclick=()=>{source=focus;result=undefined;draw()}
  home.onclick=()=>{if(source>=0)onSelect(source)}
  down.onclick=()=>{if(atlas&&source>=0&&atlas.downstream[source]>=0)onSelect(atlas.downstream[source])}
  across.onclick=()=>{if(atlas&&source>=0){const i=adjacentDivide(atlas,source);if(i>=0)onSelect(i)}}
  canvas.onclick=e=>{
    if(!atlas||source<0)return
    const box=canvas.getBoundingClientRect()
    const x=Math.min(24,Math.max(0,Math.floor(25*(e.clientX-box.left)/box.width)))
    const y=Math.min(14,Math.max(0,Math.floor(15*(e.clientY-box.top)/box.height)))
    onSelect(regionCell(atlas,source%atlas.width+x-12,Math.floor(source/atlas.width)+y-7))
  }
  return {root,show(a:ContinentalAtlas,f:EnvironmentFrame,i:number){
    if(a!==atlas||f!==frame){
      if(!atlas||atlas.detailSeed!==a.detailSeed||atlas.width!==a.width||atlas.height!==a.height)source=-1
      result=undefined
    }
    atlas=a;frame=f;focus=i;draw()
  }}
}
