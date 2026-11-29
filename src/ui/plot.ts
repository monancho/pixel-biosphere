import type { Sample, World } from '../core/types.ts'
import { BIOMES, BIOME_COLORS, SPECIES, SPECIES_COLORS, button, dateLabel, h } from './pixels.ts'

const modes = ['종별 개체 수', '바이옴 면적', '평균 기온', '평균 강수', '육지 식생'] as const
type Mode = typeof modes[number]
type Mark = 'circle' | 'square' | 'triangle'
const plotLeft = 44, plotRight = 8
const solid: number[] = [], dashed = [7,4], dotted = [2,4]
const styles: {dash: number[], mark: Mark}[] = [
  {dash:solid,mark:'circle'}, {dash:dashed,mark:'square'}, {dash:dotted,mark:'triangle'},
  {dash:solid,mark:'square'}, {dash:dashed,mark:'triangle'}, {dash:dotted,mark:'circle'},
  {dash:solid,mark:'triangle'}, {dash:dashed,mark:'circle'}, {dash:dotted,mark:'square'},
]
// 작은 그래프에서 어두운 지형색도 바탕과 구별되도록 같은 색상의 밝은 잉크를 쓴다.
const biomeInks = [...BIOME_COLORS]
biomeInks[0]='#629bb0'
biomeInks[2]='#7e9e86'
biomeInks[6]='#72a184'

function drawMark(ctx: CanvasRenderingContext2D, mark: Mark, x: number, y: number) {
  ctx.beginPath()
  if(mark==='circle')ctx.arc(x,y,3.3,0,2*Math.PI)
  else if(mark==='square')ctx.rect(x-3,y-3,6,6)
  else {ctx.moveTo(x,y-4);ctx.lineTo(x+4,y+3);ctx.lineTo(x-4,y+3);ctx.closePath()}
  ctx.fill()
}

function swatch(ink: string, index: number) {
  const key=h('canvas','series-key')
  key.width=68;key.height=28;key.setAttribute('aria-hidden','true')
  const ctx=key.getContext('2d')!
  ctx.scale(2,2);ctx.strokeStyle=ctx.fillStyle=ink;ctx.lineWidth=2
  ctx.setLineDash(styles[index].dash)
  ctx.beginPath();ctx.moveTo(1,7);ctx.lineTo(29,7);ctx.stroke()
  drawMark(ctx,styles[index].mark,29,7)
  return key
}

export class Plot {
  readonly element = h('section','panel plot-panel')
  private readonly canvas = h('canvas','history-plot')
  private readonly legend = h('div','series-list')
  private readonly span = h('span','muted plot-span')
  private readonly summary = h('span','sr-only')
  private readonly controls = h('div','plot-controls')
  private readonly readout = h('span','plot-readout')
  private readonly previous = button('이전 표본','plot-step')
  private readonly next = button('다음 표본','plot-step')
  private readonly latest = button('최신으로','plot-latest')
  private selected: number | null = null
  private drag: {id:number; x:number; y:number; previewX:number|null; index:number|null} | null = null
  private expired = false
  private readonly select = h('select','compact-select')
  private world: World | null=null
  private mode: Mode='종별 개체 수'
  private hidden = new Set<number>()
  private focused = -1
  private values: HTMLElement[] = []
  private readonly observer: ResizeObserver
  constructor() {
    this.element.id='graphs';this.element.setAttribute('aria-label','생태 그래프')
    const head=h('div','panel-heading')
    head.append(h('h2','','생태 그래프'))
    this.select.setAttribute('aria-label','그래프 지표')
    for(const m of modes) this.select.add(new Option(m==='바이옴 면적'?'바이옴 면적 (칸)':m,m))
    this.select.addEventListener('change',()=>{this.mode=this.select.value as Mode;this.hidden.clear();this.buildLegend();this.draw()})
    head.append(this.select)
    this.canvas.setAttribute('role','slider');this.canvas.setAttribute('aria-describedby','plot-description')
    this.canvas.setAttribute('aria-orientation','horizontal')
    this.summary.id='plot-description'
    this.summary.setAttribute('aria-atomic','true')
    this.previous.textContent='‹';this.next.textContent='›'
    this.previous.addEventListener('click',()=>this.step(-1))
    this.next.addEventListener('click',()=>this.step(1))
    this.latest.addEventListener('click',()=>{if(this.selected!==null || this.drag?.previewX!=null)this.choose(null)})
    this.controls.append(this.readout,this.previous,this.next,this.latest)
    this.element.append(head,this.legend,this.canvas,this.span,this.controls,this.summary)
    this.canvas.addEventListener('keydown',e=>{
      e.stopPropagation()
      if(e.ctrlKey || e.altKey || e.metaKey)return
      switch(e.key){
        case 'ArrowLeft':case 'ArrowDown':this.step(-1);break
        case 'ArrowRight':case 'ArrowUp':this.step(1);break
        case 'Home':this.choose(0);break
        case 'End':this.choose(null);break
        default:return
      }
      e.preventDefault()
    })
    const canvas=this.canvas
    canvas.addEventListener('pointerdown',e=>{
      if(!e.isPrimary || e.button!==0 || this.drag)return
      this.drag={id:e.pointerId,x:e.clientX,y:e.clientY,previewX:null,index:null}
      canvas.setPointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointermove',e=>{
      const drag=this.drag
      if(drag?.id!==e.pointerId || Math.abs(e.clientX-drag.x)<=Math.max(4,Math.abs(e.clientY-drag.y)))return
      // 세로 스크롤로 넘어가면 브라우저가 터치를 취소한다. 드래그 중에는 미리보기만 바꾼다.
      const index=this.nearestAt(e.clientX)
      drag.previewX=e.clientX
      if(drag.index!==index){
        drag.index=index
        this.summary.setAttribute('aria-live','off')
        this.draw()
      }
    })
    const cancel=(e:PointerEvent)=>{
      if(this.drag?.id!==e.pointerId)return
      const previewed=this.drag.previewX!==null
      this.drag=null
      if(previewed){
        this.summary.setAttribute('aria-live',this.selected===null?'off':'polite')
        this.draw()
      }
    }
    canvas.addEventListener('pointercancel',cancel)
    canvas.addEventListener('lostpointercapture',cancel)
    canvas.addEventListener('pointerup',e=>{
      const drag=this.drag
      if(drag?.id!==e.pointerId)return
      const dx=Math.abs(e.clientX-drag.x),dy=Math.abs(e.clientY-drag.y)
      if(dy<=4 || dx>=dy)this.choose(this.nearestAt(e.clientX))
      else cancel(e)
    })
    this.observer=new ResizeObserver(()=>this.draw());this.observer.observe(this.canvas)
    this.buildLegend()
  }
  destroy(){this.observer.disconnect()}
  private step(direction: number) {
    const length=this.world?.history.length ?? 0
    const index=(this.selected ?? length-1)+direction
    if(index>=0 && index<length)this.choose(index)
  }
  private choose(index: number | null) {
    const previewed=this.drag?.previewX!=null
    this.drag=null
    if(!this.world?.history.length || (this.selected===index && !this.expired && !previewed))return
    this.selected=index
    this.expired=false
    this.summary.setAttribute('aria-live','polite')
    this.draw()
  }
  private nearestAt(clientX: number) {
    const hist=this.world?.history
    if(!hist?.length)return null
    const box=this.canvas.getBoundingClientRect()
    const ratio=(clientX-box.left-plotLeft)/(box.width-plotLeft-plotRight)
    const tick=hist[0].tick+Math.min(1,Math.max(0,ratio))*(hist[hist.length-1].tick-hist[0].tick)
    let nearest=0
    for(let i=1;i<hist.length;i++)if(Math.abs(hist[i].tick-tick)<Math.abs(hist[nearest].tick-tick))nearest=i
    return nearest
  }
  private series() {
    if(this.mode==='종별 개체 수') return SPECIES.map((name,i)=>({name,ink:SPECIES_COLORS[i],value:(s:Sample)=>s.pop[i]??0}))
    if(this.mode==='바이옴 면적') return BIOMES.map((name,i)=>({name,ink:biomeInks[i],value:(s:Sample)=>s.biomes[i]??0}))
    if(this.mode==='육지 식생') return [
      {name:'식생 피복',ink:'#b7c881',value:(s:Sample)=>s.green*100},
      {name:'수관 밀도',ink:'#76b6ad',value:(s:Sample)=>s.forest*100},
    ]
    const temp=this.mode==='평균 기온'
    return [{name:temp?'육지 기온':'육지 강수 지수',ink:temp?'#e7ad73':'#8dc4c5',value:(s:Sample)=>temp?s.temp:s.rain*100}]
  }
  private buildLegend() {
    this.focused=-1
    const chips=document.createDocumentFragment()
    this.values=[]
    for (const [i,s] of this.series().entries()) {
      const chip=h('button','series-chip');chip.type='button';chip.setAttribute('aria-pressed',String(!this.hidden.has(i)))
      const value=h('span','series-value')
      value.id='series-value-'+i
      chip.setAttribute('aria-label',s.name);chip.setAttribute('aria-describedby',value.id)
      chip.append(swatch(s.ink,i),h('span','series-name',s.name),value);this.values.push(value)
      chip.addEventListener('focus',()=>{this.focused=i;this.draw()})
      chip.addEventListener('blur',()=>{this.focused=-1;this.draw()})
      chip.addEventListener('click',()=>{if(this.hidden.has(i))this.hidden.delete(i);else this.hidden.add(i);chip.setAttribute('aria-pressed',String(!this.hidden.has(i)));this.draw()})
      chips.append(chip)
    }
    this.legend.replaceChildren(chips)
  }
  update(w: World) {
    const old=this.world,changed=old?.history!==w.history
    let justExpired=false
    if(!old || old.land.water!==w.land.water || w.tick<old.tick){
      this.selected=null;this.expired=false;this.drag=null
    }else if(changed && this.selected!==null){
      // 앞쪽 표본이 밀려도 같은 날의 여러 표본 중 골랐던 항목을 유지한다.
      const day=old.history[this.selected].tick
      const laterDuplicates=old.history.findLastIndex(s=>s.tick===day)-this.selected
      const index=w.history.findLastIndex(s=>s.tick===day)-laterDuplicates
      if(w.history[index]?.tick===day)this.selected=index
      else {this.selected=null;this.expired=true;justExpired=true}
    }
    this.world=w
    if(changed){
      if(this.drag?.previewX!=null)this.drag.index=this.nearestAt(this.drag.previewX)
      // 조사 중인 값이나 만료를 읽되, 최신 상태에서 고배속 표본마다 알리지 않는다.
      this.summary.setAttribute('aria-live',this.drag?.index==null && (this.selected!==null || justExpired)?'polite':'off')
      this.draw()
    }
  }
  private draw() {
    const w=this.world,canvas=this.canvas,cw=canvas.clientWidth,ch=canvas.clientHeight
    if(!w || !cw || !ch) return
    const dpr=Math.min(devicePixelRatio||1,2)
    const width=Math.round(cw*dpr),height=Math.round(ch*dpr)
    if (canvas.width !== width) canvas.width=width
    if (canvas.height !== height) canvas.height=height
    const ctx=canvas.getContext('2d')!
    ctx.resetTransform()
    ctx.clearRect(0,0,canvas.width,canvas.height)
    ctx.setTransform(dpr,0,0,dpr,0,0)
    ctx.font='11px system-ui';ctx.lineWidth=1
    const hist=w.history, all=this.series(), series=all.map((s,i)=>({...s,index:i})).filter(s=>!this.hidden.has(s.index))
    const position=this.drag?.index ?? this.selected
    const index=position ?? hist.length-1,sample=hist[index],day=sample?dateLabel(sample.tick):''
    const repeated=sample && (hist[index-1]?.tick===sample.tick || hist[index+1]?.tick===sample.tick)
    const label=day+(repeated?' · 표본 '+(index+1):'')
    this.canvas.setAttribute('aria-label',this.mode+' 그래프 표본')
    this.canvas.tabIndex=sample?0:-1
    this.canvas.setAttribute('aria-disabled',String(!sample))
    this.canvas.setAttribute('aria-valuemin',sample?'1':'0')
    this.canvas.setAttribute('aria-valuemax',String(hist.length))
    this.canvas.setAttribute('aria-valuenow',String(index+1))
    this.canvas.setAttribute('aria-valuetext',sample?label:'표본 없음')
    this.controls.hidden=!sample
    this.previous.setAttribute('aria-disabled',String(index<=0))
    this.next.setAttribute('aria-disabled',String(index>=hist.length-1))
    this.latest.setAttribute('aria-disabled',String(position===null))
    this.readout.textContent=(position===null?'최신 표본 · ':'선택 표본 · ')+label
    this.span.textContent=hist.length?dateLabel(hist[0].tick)+' – '+dateLabel(hist.at(-1)!.tick):'첫 표본을 기다리는 중'
    if(this.expired)this.span.textContent+=' · 선택한 표본의 보관 기간이 끝났습니다.'
    const area=this.mode==='바이옴 면적'
    const unit=this.mode==='평균 기온'?'°':this.mode==='평균 강수'||this.mode==='육지 식생'?'%':''
    for(const [i,s] of all.entries()){
      const v=sample?s.value(sample):null
      this.values[i].textContent=v===null?'—':unit?v.toFixed(1)+unit:v.toLocaleString('ko')+(area?'칸':'')
    }
    const summary=sample?(this.expired?'선택한 표본의 보관 기간이 끝났습니다. ':'')+this.readout.textContent+' 기준 '+
      series.map(s=>s.name+' '+(area?this.values[s.index].textContent:s.value(sample).toFixed(1)+unit)).join(', '):'기록된 표본이 없습니다.'
    if(this.summary.textContent!==summary)this.summary.textContent=summary
    if(!hist.length || !series.length) {
      ctx.fillStyle='#a5ae9c';ctx.textAlign='center';ctx.fillText(hist.length?'볼 항목을 선택하세요.':'첫 생태 표본을 기다리고 있습니다.',cw/2,ch/2);return
    }
    let lo=0, hi=1
    const domainSeries=this.mode==='육지 식생'?all:series
    for(const s of domainSeries) for(const sample of hist) {
      const v=s.value(sample)
      if(Number.isFinite(v)){lo=Math.min(lo,v);hi=Math.max(hi,v)}
    }
    const x0=plotLeft,y0=12,bottom=ch-13,pw=cw-x0-plotRight,ph=bottom-y0
    for(let i=0;i<=3;i++){
      const y=y0+i*ph/3
      ctx.strokeStyle='#374039';ctx.setLineDash([2,4]);ctx.beginPath();ctx.moveTo(x0,y);ctx.lineTo(cw-8,y);ctx.stroke()
      const tickValue=hi-(hi-lo)*i/3
      const tickLabel=this.mode==='육지 식생' && hi-lo<3?tickValue.toFixed(1):Math.round(tickValue).toLocaleString('ko')
      ctx.fillStyle='#a4ad9d';ctx.textAlign='right';ctx.fillText(tickLabel+unit,x0-7,y+3)
    }
    const first=hist[0].tick, span=Math.max(1,hist[hist.length-1].tick-first)
    if(position!==null){
      const x=x0+(sample.tick-first)/span*pw
      ctx.strokeStyle='#dce9c9';ctx.setLineDash([3,2]);ctx.beginPath()
      ctx.moveTo(x,y0);ctx.lineTo(x,bottom);ctx.stroke()
    }
    // 초점을 둔 선을 마지막에 그려 같은 값의 다른 선에 가리지 않게 한다.
    series.sort((a,b)=>Number(a.index===this.focused)-Number(b.index===this.focused))
    const emphasis=series.some(s=>s.index===this.focused)
    for(const s of series){
      const style=styles[s.index]
      ctx.globalAlpha = emphasis && s.index !== this.focused ? 0.42 : 1
      ctx.strokeStyle=s.ink;ctx.fillStyle=s.ink;ctx.lineWidth=s.index===this.focused?2.8:2
      ctx.setLineDash(style.dash);ctx.beginPath()
      // 끝점이 겹쳐도 각 선을 따라갈 수 있도록 서로 다른 실제 표본에도 같은 표식을 놓는다.
      const markAt=all.length>1 && hist.length>=all.length+2
        ? Math.round((s.index+1)*(hist.length-1)/(all.length+1)) : -1
      let middle: [number,number] | undefined
      let endX=x0,endY=bottom
      for(const [i,sample] of hist.entries()) {
        endX=x0+(sample.tick-first)/span*pw;endY=bottom-(s.value(sample)-lo)/(hi-lo)*ph
        if(i===0)ctx.moveTo(endX,endY);else ctx.lineTo(endX,endY)
        if(i===markAt)middle=[endX,endY]
      }
      ctx.stroke()
      if(middle)drawMark(ctx,style.mark,...middle)
      drawMark(ctx,style.mark,endX,endY)
    }
    ctx.globalAlpha=1
  }
}
