import type { ContinentalAtlas } from '../core/continental.ts'
import { localFloraWindow } from '../core/flora-transect.ts'
import { floraGuilds } from '../core/potential-flora.ts'
import { FIELD_CELL } from '../core/field-world.ts'
import type { FieldObservation } from '../core/field-weather.ts'
import { fieldView } from './field-view.ts'
import { button,h } from './pixels.ts'
import './flora-transect.css'

const strokes=['#f6c87a','#85d5c7','#dfa4d4']
const scoreLabel=(score:number)=>(score*100).toFixed(0)
const geoLabel=(v:number,pos:string,neg:string)=>Math.abs(v).toFixed(3)+'°'+(v<0?neg:pos)
const xStart=27,xEnd=347,yStart=12,yEnd=117

export function floraTransect(){
  const root=h('details','flora-transect'),summary=h('summary','','격자 안의 식생 단면')
  const layout=h('div','flora-transect-grid'),mapFig=h('figure'),chartFig=h('figure')
  const map=h('canvas'),chart=h('canvas'),mapCaption=h('figcaption'),lines=h('figcaption','flora-transect-legend')
  map.tabIndex=0;map.setAttribute('aria-label','세부 식생 지도. 눌러서 선택하거나 방향키로 이동합니다.')
  chart.width=360;chart.height=143;chart.setAttribute('role','img')
  const axis=h('select'),axisLabel=h('label','','단면 방향 '),reset=button('가운데 지점','text-btn')
  axis.setAttribute('aria-label','식생 단면 방향')
  axis.add(new Option('서 → 동','ew'));axis.add(new Option('북 → 남','ns'));axisLabel.append(axis)
  const terrainToggle=h('input'),terrainLabel=h('label')
  terrainToggle.type='checkbox';terrainLabel.append(terrainToggle,' 지형 바탕 보기')
  const tools=h('div','formation-shortcuts'),location=h('p','flora-site-heading'),conditions=h('p'),candidates=h('p')
  tools.append(axisLabel,terrainLabel,reset)
  mapFig.append(map,mapCaption);chartFig.append(chart,lines);layout.append(mapFig,chartFig)
  const field=fieldView(),closeup=h('details','flora-closeup')
  closeup.append(h('summary','','선택한 위치에서 걷기'),field.root)
  root.append(summary,tools,layout,location,conditions,candidates,closeup)
  let atlas:ContinentalAtlas|null=null,cell=-1,selected=0
  let windowData:ReturnType<typeof localFloraWindow>|undefined
  let base:ImageData|undefined
  let fieldAddress=''
  let observation:FieldObservation|undefined
  function syncField(){
    if(root.hidden||!atlas||!windowData||!root.open||!closeup.open){field.close();fieldAddress='';return}
    field.setObservation(observation)
    const point=windowData.coordinateAt(selected),address=cell+'/'+selected
    if(address===fieldAddress)return
    fieldAddress=address
    field.open(atlas,undefined,{x:(point.lon+180)/360*atlas.width*FIELD_CELL,y:(90-point.lat)/180*atlas.height*FIELD_CELL})
  }
  closeup.ontoggle=syncField

  function draw(){
    if(!root.open||!atlas||cell<0){syncField();return}
    if(!windowData){
      windowData=localFloraWindow(atlas,cell)
      const {width,rows}=windowData
      selected=Math.floor(rows/2)*width+Math.floor(width/2)
      map.width=width;map.height=rows
      base=map.getContext('2d')!.createImageData(width,rows)
    }
    const {width,rows,scores}=windowData,eastWest=axis.value==='ew'
    const {indices,guilds,spacingKm}=windowData.section(selected,eastWest)
    const result=windowData.sample(selected),site=result.site,coord=windowData.coordinateAt(selected)
    const x=selected%width,y=Math.floor(selected/width),g=map.getContext('2d')!
    base!.data.set(terrainToggle.checked?windowData.terrainRgba:windowData.rgba)
    g.putImageData(base!,0,0)
    g.fillStyle='rgba(20,32,29,.68)'
    if(eastWest)g.fillRect(0,y,width,1)
    else g.fillRect(x,0,1,rows)
    g.strokeStyle='#283431';g.lineWidth=1;g.strokeRect(x-2.5,y-2.5,5,5)
    g.strokeStyle='#fff6cc';g.strokeRect(x-1.5,y-1.5,3,3)
    const span=spacingKm*(indices.length-1)
    mapCaption.textContent=(terrainToggle.checked?'생성된 지표·수면':'색은 식물군 적합도의 혼합')+' · 선택 선 길이 '+span.toFixed(1)+' km'
    location.textContent=geoLabel(coord.lat,'N','S')+' · '+geoLabel(coord.lon,'E','W')+' · '+result.terrain
    const wet=['육지','바다','호수','수로']
    const patchMedium=windowData.waterKind[selected]
    const substrate=patchMedium
      ?'수심 '+site.depthM.toFixed(1)+' m · 모래 기질 지수 '+scoreLabel(site.sand)+'/100'
      :site.rockName+' · 추정 토양 두께 '+site.coverM.toFixed(2)+' m · 수분 / 배수 지수 '+scoreLabel(site.moisture)+' / '+scoreLabel(site.drainage)+' (100점)'
    conditions.textContent=wet[patchMedium]+' · 지면 고도 '+Math.round(site.elevationM)+' m · '+substrate+' · 따뜻한 계절 '+site.warmC.toFixed(1)+' °C'
    const best=Array.from(result.scores.keys()).filter(k=>result.scores[k]>0).sort((u,v)=>result.scores[v]-result.scores[u]).slice(0,3)
    candidates.textContent='선택점 적합도(100점) · '+best.map(k=>floraGuilds[k].name+' '+scoreLabel(result.scores[k])).join(' · ')
    const ctx=chart.getContext('2d')!,toX=(n:number)=>xStart+(xEnd-xStart)*n/(indices.length-1)
    const toY=(v:number)=>yEnd-(yEnd-yStart)*v
    ctx.fillStyle='#213331';ctx.fillRect(0,0,chart.width,chart.height);ctx.font='10px sans-serif';ctx.textAlign='right'
    for(const v of [0,.5,1]){
      ctx.fillStyle='#49615a';ctx.fillRect(xStart,toY(v),xEnd-xStart,1)
      ctx.fillStyle='#d4dfd0';ctx.fillText(scoreLabel(v),xStart-4,toY(v)+3)
    }
    ctx.fillStyle='#80948a';ctx.fillRect(toX(eastWest?x:y),yStart,1,yEnd-yStart)
    lines.replaceChildren()
    for(let rank=0;rank<guilds.length;rank++){
      const k=guilds[rank];ctx.strokeStyle=strokes[rank];ctx.lineWidth=1.7;ctx.beginPath()
      indices.forEach((id,n)=>{
        const px=toX(n),py=toY(scores[id*floraGuilds.length+k])
        if(n)ctx.lineTo(px,py);else ctx.moveTo(px,py)
      })
      ctx.stroke()
      const label=h('span','',floraGuilds[k].name)
      label.style.color=strokes[rank];lines.append(label)
    }
    ctx.fillStyle='#d4dfd0';ctx.textAlign='left';ctx.fillText(eastWest?'서':'북',xStart,yEnd+16)
    ctx.textAlign='right';ctx.fillText(span.toFixed(1)+' km · '+(eastWest?'동':'남'),xEnd,yEnd+16)
    chart.setAttribute('aria-label','선택점을 지나는 '+(eastWest?'동서':'남북')+' 단면의 식물군 적합도. '+candidates.textContent)
    syncField()
  }
  map.onclick=e=>{
    if(!windowData)return
    const r=map.getBoundingClientRect(),{width,rows}=windowData
    const x=Math.min(width-1,Math.max(0,Math.floor((e.clientX-r.left)*width/r.width)))
    const y=Math.min(rows-1,Math.max(0,Math.floor((e.clientY-r.top)*rows/r.height)))
    selected=y*width+x;draw()
  }
  map.onkeydown=e=>{
    if(!windowData)return
    const {width,rows}=windowData,x=selected%width,y=Math.floor(selected/width)
    switch(e.key){
      case 'ArrowLeft':selected=y*width+Math.max(0,x-1);break
      case 'ArrowRight':selected=y*width+Math.min(width-1,x+1);break
      case 'ArrowUp':selected=Math.max(0,y-1)*width+x;break
      case 'ArrowDown':selected=Math.min(rows-1,y+1)*width+x;break
      default:return
    }
    e.preventDefault();e.stopPropagation();draw()
  }
  chart.onclick=e=>{
    if(!windowData)return
    const {width,rows}=windowData,rect=chart.getBoundingClientRect(),eastWest=axis.value==='ew'
    const t=Math.max(0,Math.min(1,((e.clientX-rect.left)*chart.width/rect.width-xStart)/(xEnd-xStart)))
    selected=eastWest?Math.floor(selected/width)*width+Math.round(t*(width-1)):Math.round(t*(rows-1))*width+selected%width
    draw()
  }
  reset.onclick=()=>{if(windowData){selected=Math.floor(windowData.rows/2)*windowData.width+Math.floor(windowData.width/2);draw()}}
  axis.onchange=draw;terrainToggle.onchange=draw;root.ontoggle=draw
  function followsClock(){return !root.hidden&&root.open&&closeup.open&&field.followsClock()}
  return {root,followsClock,loading:field.loading,suspend(){field.close();fieldAddress=''},walk(){root.open=true;closeup.open=true;draw();field.root.scrollIntoView({block:'start'})},show(a:ContinentalAtlas,i:number,at?:FieldObservation){
    observation=at
    if(a===atlas&&i===cell){syncField();return}
    atlas=a;cell=i;windowData=undefined;base=undefined;fieldAddress='';draw()
  }}
}
