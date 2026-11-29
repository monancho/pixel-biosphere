import type { Frame, ObservatoryAPI } from '../bridge.ts'
import type { Entry } from '../core/types.ts'
import { Atlas, densityBands, emptyWaterDensity, hex, plantCoverColors } from './atlas.ts'
import { dialogs } from './controls.ts'
import { formationViewer } from './formation.ts'
import { ChroniclePanel } from './chronicle.ts'
import { Director } from './director.ts'
import { Inspector, initialCell } from './inspector.ts'
import { Plot } from './plot.ts'
import { renderIcon } from './sprites.ts'
import { BIOMES, BIOME_COLORS, LAYERS, button, clamp, dateLabel, h, icon, planetMark, type Layer } from './pixels.ts'

const speeds=[1,2,4,8,16,32,64]
const legends: Record<Layer, [string,string][]> = {
  지형:[['심해','#234d62'],['연안','#396f7e'],['호수','#57949a'],['초지','#9da758'],['숲','#52774e'],['산지','#b1a99a']],
  기온:[['−25°C','#44668d'],['−9°C','#88acc2'],['8°C','#c6cfa9'],['24°C','#e7b574'],['41°C','#c46249']],
  강수:[['0%','#b59b74'],['25%','#c4c996'],['50%','#80b091'],['75%','#437f7b'],['100%','#214e61']],
  바이옴:BIOMES.map((n,i)=>[n,BIOME_COLORS[i]]),
  식생:plantCoverColors.map((color,i)=>[i*25+'%',hex(color)]),
  '개체 밀도':densityBands.map(({label,color})=>[label,hex(color)]),
  비옥도:[['0%','#74574a'],['25%','#aa8062'],['50%','#cdb184'],['75%','#bbc189'],['100%','#799e73']],
}
export function mountObservatory(root: HTMLElement, api: ObservatoryAPI): void {
  root.replaceChildren();root.classList.add('observatory')
  let frame: Frame | null = null, selected=-1, tracked:number|null=null, settingsKey='', layer:Layer='지형'
  const header=h('header','masthead'), bar=h('div','mast-inner'), identity=h('a','identity')
  identity.href='#map-panel';identity.append(planetMark(),h('span','','픽셀 생태계'))
  const nav=h('nav','top-nav');nav.setAttribute('aria-label','관측 메뉴')
  const links=[['관측소','#map-panel'],['생태 그래프','#graphs'],['연대기','#chronicle']] as const
  for(const [name,to] of links){const a=h('a','',name);a.href=to;if(name==='관측소')a.classList.add('current');nav.append(a)}
  const utilities=h('div','head-tools'),guide=button('관측 안내','header-btn'),settings=button('설정','header-btn')
  guide.prepend(icon('book'));settings.prepend(icon('gear'));utilities.append(guide,settings);bar.append(identity,nav,utilities);header.append(bar)
  const main=h('main','observatory-main'), top=h('div','world-heading'), left=h('div','world-title'), title=h('h1','','행성 관측소')
  const seed=h('span','seed-name');const subtitle=h('p','seed-line');subtitle.append(h('span','seed-label','행성 시드'),seed);left.append(title,subtitle)
  const clock=h('div','world-clock'),live=h('span','live-pill'),dot=h('i'),liveText=h('span','','관측 중');live.append(dot,liveText)
  const date=h('strong','world-date'),season=h('span','muted season')
  const dateWrap=h('div','date-stack');dateWrap.append(date,season);clock.append(live,dateWrap);top.append(left,clock)
  const grid=h('div','observation-grid'),panel=h('section','panel map-panel');panel.id='map-panel'
  const heading=h('div','panel-heading map-heading'),headText=h('div','map-heading-text'),layerIcon=icon('layers')
  headText.append(layerIcon,h('h2','','행성 지도'))
  const layerTools=h('div','map-tools'),select=h('select','compact-select layer-select');select.setAttribute('aria-label','지도 레이어')
  for(const name of LAYERS)select.add(new Option(name==='식생'?'식생 피복':name,name))
  const auto=button('자동 관측','auto-toggle'),full=button('지도 전체 화면','icon-btn','expand')
  auto.prepend(h('i'));layerTools.append(auto,select,full);heading.append(headText,layerTools)
  const stage=h('div','map-stage'),canvas=h('canvas','planet-map')
  canvas.tabIndex=0;canvas.setAttribute('role','application');canvas.setAttribute('aria-label','행성 지도. 방향키로 이동하고 더하기와 빼기로 확대하거나 축소합니다.')
  const compass=h('div','compass','N'),scale=h('div','map-scale'),scaleText=h('span','','16칸');scale.append(scaleText,h('i'))
  compass.setAttribute('aria-hidden','true');scale.setAttribute('aria-hidden','true')
  const zoom=h('div','zoom-bar'),zin=button('지도 확대','icon-btn','plus'),zout=button('지도 축소','icon-btn','minus'),home=button('전체 지도 보기','icon-btn','target'),factor=h('span','zoom-factor','1×')
  zoom.append(zout,factor,zin,home)
  const caption=h('div','scene-caption');caption.hidden=true
  stage.append(canvas,compass,scale,zoom,caption)
  const legend=h('div','map-legend')
  function legendItem(label:string,color:string){
    const item=h('span','legend-item'),swatch=h('i','swatch')
    swatch.style.backgroundColor=color;item.append(swatch,document.createTextNode(label))
    return item
  }
  function updateLegend(){
    renderIcon(layerIcon,'icon/'+['terrain','temp','rain','biome','flora','density','soil'][LAYERS.indexOf(layer)])
    const items=legends[layer].map(([label,color])=>legendItem(label,color))
    if(layer==='개체 밀도'){
      const [emptyLand,...positive]=items, counts=h('span','density-counts')
      counts.append(...positive)
      const emptyWater=legendItem(emptyWaterDensity.label,hex(emptyWaterDensity.color))
      legend.replaceChildren(h('span','legend-item','반경 2칸'),emptyWater,emptyLand,counts)
    }else legend.replaceChildren(...items)
  }
  updateLegend()
  const playbar=h('div','playbar'),pause=button('일시정지','play-toggle','pause'),speedLabel=h('label','speed-control'),speed=h('select','compact-select speed-select')
  speed.setAttribute('aria-label','재생 속도');for(const s of speeds)speed.add(new Option(s+'×',String(s)));speedLabel.append(h('span','','속도'),speed)
  const timeline=h('label','timeline'),range=h('input'),rangeVal=h('span','range-value')
  range.type='range';range.min='0';range.max='0';range.value='0';range.setAttribute('aria-label','관측 시점 되감기')
  timeline.append(h('span','time-label','관측 시점'),range,rangeVal);playbar.append(pause,speedLabel,timeline)
  const lapse=button('타임랩스','text-btn')
  lapse.title='최근 4년의 관측을 빠르게 다시 봅니다.'
  lapse.addEventListener('click',()=>{manual();api.toggleTimelapse()})
  playbar.append(lapse)
  panel.append(heading,stage,legend,playbar)
  const toast=h('div','toast');toast.setAttribute('role','status');toast.hidden=true;let timer=0
  function notify(s:string){
    const parent=document.querySelector('dialog[open]')??root;parent.append(toast);toast.hidden=false;toast.textContent=s
    window.clearTimeout(timer);timer=window.setTimeout(()=>{toast.hidden=true},3600)
  }
  function stopTracking(){
    if(tracked===null)return
    tracked=null
    if(frame)inspector.update(frame.world,selected,null)
  }
  let mapAction=0
  function manual(){mapAction++;stopTracking();director.manual()}
  function selectCell(i:number){manual();selected=i;atlas.select(i);if(frame)inspector.update(frame.world,i,tracked)}
  let captionCell:number|undefined, lowerCaption=new DOMRect()
  function placeCaption(){
    const above=captionCell!==undefined && atlas.cellIntersects(captionCell,lowerCaption)
    if(caption.classList.contains('above')!==above)caption.classList.toggle('above',above)
  }
  const atlas=new Atlas(canvas,{select:selectCell,manual,viewChanged:placeCaption,projected:(zoom,pixelsPerCell)=>{
    const label=(zoom<10?Number(zoom.toFixed(1)):Math.round(zoom))+'×'
    if(factor.textContent!==label)factor.textContent=label
    // 최대 80 CSS 픽셀 안에 들어가는 1·2·5 단위의 실제 거리를 고른다.
    const capacity=80/pixelsPerCell, decade=10**Math.floor(Math.log10(capacity))
    const cells=capacity>=5*decade?5*decade:capacity>=2*decade?2*decade:decade
    const distance=cells.toLocaleString('ko',{maximumFractionDigits:4})+'칸'
    if(scaleText.textContent!==distance)scaleText.textContent=distance
    scale.style.width=(cells*pixelsPerCell)+'px'
  }})
  // 자막이 줄바꿈되거나 지도가 리사이즈될 때만 기본 자리의 크기를 잰다.
  const captionSize=new ResizeObserver(()=>{
    const map=stage.getBoundingClientRect(), box=caption.getBoundingClientRect()
    if(!map.width || !map.height)return
    const style=getComputedStyle(caption), bottom=parseFloat(style.getPropertyValue('--caption-bottom'))
    const sx=canvas.clientWidth/map.width, sy=canvas.clientHeight/map.height
    lowerCaption=new DOMRect(parseFloat(style.left)*sx,(map.height-bottom-box.height)*sy,box.width*sx,box.height*sy)
    placeCaption()
  })
  captionSize.observe(stage);captionSize.observe(caption)
  const inspector=new Inspector(id=>{
    mapAction++;director.manual();tracked=id
    if(!frame)return
    const animal=frame.world.animals.find(a=>a.id===id)
    if(animal){selected=animal.cell;atlas.select(selected);atlas.focus(selected,Math.max(5,atlas.view.zoom))}
    inspector.update(frame.world,selected,tracked)
  },()=>{
    const cell=captionCell
    if(cell===undefined)return
    selectCell(cell)
    // 이동 중인 자동 카메라에서도 선택한 표식이 보이도록 현재 배율로 지점을 맞춘다.
    atlas.focus(cell,atlas.view.zoom,false)
  })
  const director=new Director(atlas,(text,cell)=>{
    if(caption.textContent!==text)caption.textContent=text
    if(caption.hidden!==!text)caption.hidden=!text
    captionCell=cell;placeCaption()
    inspector.showSceneButton(cell!==undefined)
  })
  auto.setAttribute('aria-pressed',String(director.enabled))
  auto.addEventListener('click',()=>{mapAction++;stopTracking();director.toggle();auto.setAttribute('aria-pressed',String(director.enabled))})
  grid.append(panel,inspector.element)
  const below=h('div','records-grid'),plot=new Plot(),chronicle=new ChroniclePanel(jump)
  below.append(plot.element,chronicle.element)
  main.append(top,grid,below)
  const status=h('div','loading-state','행성을 생성하고 있습니다…');status.setAttribute('role','status')
  root.append(header,main,status,toast)
  const modal=dialogs(root,api,notify);guide.addEventListener('click',modal.help);settings.addEventListener('click',modal.settings)
  const formation=formationViewer(root,api,cell=>{selectCell(cell);atlas.focus(cell,Math.max(5,atlas.view.zoom),false)})
  layerTools.prepend(formation.launcher)
  const inspectTerrain=button('이 지점 지역 지형','text-btn')
  inspectTerrain.onclick=()=>formation.openRegionAt(selected)
  inspector.element.querySelector('.panel-heading')!.append(inspectTerrain)
  inspectTerrain.hidden=true
  select.addEventListener('change',()=>{manual();layer=select.value as Layer;atlas.setLayer(layer);updateLegend()})
  zin.addEventListener('click',()=>{manual();atlas.zoomBy(1.6)});zout.addEventListener('click',()=>{manual();atlas.zoomBy(1/1.6)})
  home.addEventListener('click',()=>{manual();atlas.home(true)})
  full.addEventListener('click',async()=>{
    try{if(document.fullscreenElement===panel)await document.exitFullscreen();else if(panel.requestFullscreen)await panel.requestFullscreen();else panel.classList.toggle('expanded')}
    catch{panel.classList.toggle('expanded')}
  })
  pause.addEventListener('click',()=>{if(frame)api.setPaused(!frame.paused)});speed.addEventListener('change',()=>api.setSpeed(Number(speed.value)))
  let scrubbing=false
  range.addEventListener('input',()=>{scrubbing=true;rangeVal.textContent=dateLabel(Number(range.value))})
  range.addEventListener('change',()=>{manual();scrubbing=false;api.seek(Number(range.value))})
  function changeSpeed(step:number){if(frame)api.setSpeed(speeds[clamp(speeds.indexOf(frame.speed)+step,0,speeds.length-1)])}
  const keydown=(e:KeyboardEvent)=>{
    if(e.ctrlKey||e.metaKey||e.altKey||modal.open()||formation.opened()||e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement||e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLButtonElement||e.target instanceof HTMLAnchorElement)return
    if(!frame)return
    switch(e.key){
      case ' ':api.setPaused(!frame.paused);break
      case '[':changeSpeed(-1);break
      case ']':changeSpeed(1);break
      case '=':case '+':manual();atlas.zoomBy(1.6);break
      case '-':case '_':manual();atlas.zoomBy(1/1.6);break
      case '0':manual();atlas.home(true);break
      case 'ArrowLeft':manual();atlas.pan(-55,0);break
      case 'ArrowRight':manual();atlas.pan(55,0);break
      case 'ArrowUp':manual();atlas.pan(0,-55);break
      case 'ArrowDown':manual();atlas.pan(0,55);break
      case 'Escape':panel.classList.remove('expanded');break
      default:return
    }
    e.preventDefault()
  }
  document.addEventListener('keydown',keydown)
  let pendingJump:{id:number; action:number; cell:number}|undefined
  function jump(e:Entry){
    director.manual()
    const target=e.witnessTick ?? e.tick
    pendingJump={id:api.seek(target),action:++mapAction,cell:e.cell}
    panel.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'})
    if(frame&&target<frame.oldestTick)notify('기록된 시점을 복원합니다.')
  }
  function receive(f:Frame, arrived?:number) {
    const jump=arrived!==undefined && pendingJump?.id===arrived?pendingJump:undefined
    if(jump)pendingJump=undefined
    const moveToEvent=jump?.action===mapAction
    // 같은 복원을 기다리며 새로 고른 추적은 도착한 날의 살아 있는 개체를 따른다.
    const keepTracking=jump!==undefined && !moveToEvent
    if(frame && frame.world.land.water!==f.world.land.water && !keepTracking)tracked=null
    frame=f;status.hidden=true
    formation.update(f)
    inspectTerrain.hidden=formation.launcher.disabled
    const w=f.world,s=w.settings,key=JSON.stringify(s)
    if(settingsKey!==key){settingsKey=key;tracked=null;selected=initialCell(w);atlas.home();director.reset()}
    seed.textContent=s.seed
    date.textContent=dateLabel(w.tick);season.textContent=(['봄','여름','가을','겨울'][w.climate.season]??'')+' · '+(w.climate.night?'밤':'낮')+(w.climate.event?' · '+w.climate.event:'')
    lapse.setAttribute('aria-pressed',String(f.timelapse))
    lapse.disabled=f.latestTick<=f.oldestTick
    lapse.textContent=f.timelapse?'타임랩스 중지':'타임랩스'
    liveText.textContent=f.restoring?'복원 중':f.timelapse?'타임랩스':f.paused?'일시정지':'관측 중';live.classList.toggle('paused',f.paused)
    if(pause.dataset.paused!==String(f.paused)){
      pause.dataset.paused=String(f.paused);const name=f.paused?'재생':'일시정지';pause.title=name;pause.setAttribute('aria-label',name);pause.replaceChildren(icon(f.paused?'play':'pause'))
    }
    speed.value=String(f.speed)
    if(!scrubbing){range.min=String(f.oldestTick);range.max=String(Math.max(f.latestTick,w.tick));range.value=String(w.tick);rangeVal.textContent=dateLabel(w.tick)}
    atlas.setWorld(w,f.paused)
    director.observe(w,f.paused,tracked!==null||modal.open()||formation.opened())
    if(jump && moveToEvent && jump.cell>=0){selected=jump.cell;atlas.focus(selected,4)}
    if(tracked!==null){
      const a=w.animals.find(i=>i.id===tracked)
      if(a){selected=a.cell;atlas.focus(selected,Math.max(5,atlas.view.zoom))}
      else {tracked=null;notify('추적하던 개체의 관측이 끝났습니다.')}
    }
    if(selected<0||selected>=w.land.water.length)selected=initialCell(w)
    atlas.select(selected);inspector.update(w,selected,tracked,f.paused && !f.timelapse && !f.restoring);plot.update(w);chronicle.update(w)
  }
  const unsubscribe=api.subscribe(receive)
  if(api.frame)receive(api.frame)
  const anchors=Array.from(nav.querySelectorAll('a'))
  let preferredTab=location.hash
  function updateNav(){
    const y=panel.getBoundingClientRect().bottom
    const active=y>window.innerHeight*.48?'#map-panel':preferredTab==='#chronicle'?'#chronicle':'#graphs'
    for(const a of anchors){
      a.classList.toggle('current',a.hash===active)
      if(a.hash===active)a.setAttribute('aria-current','location')
      else a.removeAttribute('aria-current')
    }
  }
  for(const a of anchors)a.addEventListener('click',()=>{preferredTab=a.hash;updateNav()})
  window.addEventListener('scroll',updateNav,{passive:true})
  updateNav()
  window.addEventListener('pagehide',event=>{
    if(event.persisted)return
    unsubscribe();captionSize.disconnect();atlas.destroy();plot.destroy();window.removeEventListener('scroll',updateNav);document.removeEventListener('keydown',keydown)
  },{once:true})
}
