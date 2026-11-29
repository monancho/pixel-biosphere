import {createRenderer,type DrawTile} from './renderer.ts'
import {createPointerTrail} from './field-frame.ts'
import {bakePool,type Arrival,type Demand} from './bake-pool.ts'
import {cameraFlight,cameraVelocity,zoomAtCursor} from './camera-motion.ts'
import {exploreDrag} from './explore-drag.ts'
import {DAY_SECONDS,loadWeather,weatherControls} from './weather-controls.ts'
import {exploreAmbience} from './audio-ambience.ts'
import {planetHour} from './field-frame.ts'
import type {WeatherWorld} from './weather.ts'
import {demoAtlas,validDemoAtlas} from './demo-data.ts'
import {demoCodeVersion,demoSeed,demoSites} from './demo-format.ts'
import {tileStore} from './tile-store.ts'
import {ATLAS_FALLBACK_LEVEL,MORPH_END,longitudeScale,sourceMix} from './globe-frame.ts'
import {CAPTURE_TILE_CAPACITY,CAPTURE_VIEW,TILE_CAPACITY,fitsFieldMips,terrainEdges,terrainLookahead,terrainViewTiles,viewTiles} from './explore-view.ts'
import {seedHash} from '../core/random.ts'
import {
  ARRIVAL_MS,BAKED_REGION,GLOBAL_REGION,GLOBE_LEVEL,LAST_REGION,REGION_COLUMNS,REGION_COUNT,TILE,WORLD_LAYOUT,
  VIEW_WIDTH,VIEW_HEIGHT,WORLD_WIDTH,WORLD_HEIGHT,density,regionCovered,regionSide,
  jobId,mod,sites,surfacePoint,tileKey,type BakeJob,type Camera,type Rect,
} from './grid.ts'
import './explore.css'
import zoomPreview from './demo-zoom.gif?url'

const canvas=document.querySelector<HTMLCanvasElement>('#scene')!
const viewport=document.querySelector<HTMLElement>('#viewport')!
const place=document.querySelector<HTMLSelectElement>('#place')!
const position=document.querySelector<HTMLOutputElement>('#position')!
const loading=document.querySelector<HTMLElement>('#loading')!
const startPreview=document.querySelector<HTMLImageElement>('#start-preview')!
const root=document.querySelector<HTMLElement>('main')!
const params=new URLSearchParams(location.search)
const capture=params.get('capture')==='1'
const view=capture?CAPTURE_VIEW:{width:VIEW_WIDTH,height:VIEW_HEIGHT}
const keys=new Set<string>()
const moves={
  left:['a','ArrowLeft'],right:['d','ArrowRight'],up:['w','ArrowUp'],down:['s','ArrowDown'],
}
const controls=new Set([...Object.values(moves).flat(),'Shift','e','q'])
const clamp=(x:number,min:number,max:number)=>Math.min(max,Math.max(min,x))
const initialFieldBakeMs=5900
const mipNeighborOffsets=[[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]]
const pressed=(list:string[])=>list.some(key=>keys.has(key))
const formatNumber=new Intl.NumberFormat('en-US').format
const numberParam=(key:string,fallback:number)=>{
  const s=params.get(key),n=Number(s)
  return s?.trim()&&Number.isFinite(n)?n:fallback
}
const worldPlaces=[
  demoSites[0],
  {...sites[1],name:'Southern ford'},
  {...sites[2],name:'Tundra'},
  {...sites[3],name:'Polar coast'},
]
const initialIndex=Math.max(0,worldPlaces.findIndex(site=>site.seed===params.get('seed')))
const initial=worldPlaces[initialIndex]
const camera:Camera={x:mod(numberParam('x',initial.x),WORLD_WIDTH),y:mod(numberParam('y',initial.y),2*WORLD_HEIGHT),
  level:clamp(numberParam('level',GLOBE_LEVEL),0,GLOBE_LEVEL)}

canvas.width=view.width;canvas.height=view.height
if(capture)canvas.tabIndex=-1
new ResizeObserver(([entry])=>{
  const scale=Math.max(1,Math.floor(Math.min(entry.contentRect.width/view.width,entry.contentRect.height/view.height)))
  canvas.style.width=view.width*scale+'px'
  canvas.style.height=view.height*scale+'px'
  startPreview.style.width=canvas.style.width
}).observe(viewport)
const places=demoCodeVersion?[...worldPlaces,...demoSites.slice(1)]:worldPlaces
for(const [index,site] of places.entries())place.add(new Option(site.name,String(index)))
place.selectedIndex=initialIndex

function status(message:string){
  if(loading.textContent!==message)loading.textContent=message
  loading.hidden=!message
}

function metric(type:string,detail:object){
  dispatchEvent(new CustomEvent('explore:'+type,{detail}))
}

type ShotKey=Camera&{at:number;solar?:number;timeSpeed:number;curve?:'linear'|'smoothstep'|'flight'}
type ShotOptions={keyframes?:ShotKey[];sunFollowsCamera?:boolean;freezeClouds?:boolean}
type ShotFrame=Camera&{time:number;hour:number;local:number}
type CaptureAPI={setPath(path:unknown):void;step(dt:number):number;ready():Promise<ShotFrame>;
  status():{time:number;camera:Camera;terrainReady:boolean;weatherReady:boolean;submitted:boolean}}
declare global {interface Window {__capture?:CaptureAPI}}

function readPath(path:unknown,defaultSolar:number){
  const {keyframes:keys,sunFollowsCamera,freezeClouds}=(path as ShotOptions|null)??{}
  if(!Array.isArray(keys)||keys.length<2)throw Error('경로에는 키프레임이 두 개 이상 필요합니다.')
  if([sunFollowsCamera,freezeClouds].some(option=>option!==undefined&&typeof option!=='boolean')){
    throw Error('sunFollowsCamera와 freezeClouds는 참 또는 거짓이어야 합니다.')
  }
  let previous:(ShotKey&{hour:number})|undefined
  const flights:ReturnType<typeof cameraFlight>[]=[]
  const stops=keys.map((key,index)=>{
    if(!key||![key.at,key.x,key.y,key.level,key.timeSpeed].every(Number.isFinite)||
      (previous?key.at<=previous.at:key.at!==0)||key.level<0||key.level>GLOBE_LEVEL||key.timeSpeed<0||
      (key.solar!==undefined&&(!Number.isFinite(key.solar)||key.solar<0||key.solar>=24))||
      (key.curve!==undefined&&!['linear','smoothstep','flight'].includes(key.curve))){
      throw Error('경로 키프레임 '+(index+1)+'의 좌표, 시각, 배율, 속도 또는 곡선이 올바르지 않습니다.')
    }
    let point={x:mod(key.x,WORLD_WIDTH),y:mod(key.y,2*WORLD_HEIGHT),level:key.level}
    if(previous?.curve==='flight'){
      const flight=cameraFlight(previous,point)
      flights[index-1]=flight
      point=flight.sample(1)
    }
    const solar=key.solar
    const hour=solar===undefined&&previous?previous.hour+(key.at-previous.at)*previous.timeSpeed*24/DAY_SECONDS:
      sunFollowsCamera?solar??defaultSolar:planetHour(solar??defaultSolar,surfacePoint(point.x,point.y).x)
    if(!Number.isFinite(hour))throw Error('촬영 시각의 범위를 초과했습니다.')
    previous={...key,...point,hour}
    return previous
  })
  const wrap=(delta:number,period:number)=>mod(delta+period/2,period)-period/2
  function sample(time:number){
    const next=stops.findIndex(stop=>stop.at>time)
    const index=next<0?stops.length-1:next-1
    const from=stops[index],to=stops[index+1]
    const hour=from.hour+(time-from.at)*from.timeSpeed*24/DAY_SECONDS
    let point:Camera=from
    if(to){
      const t=(time-from.at)/(to.at-from.at),eased=from.curve==='linear'?t:t*t*(3-2*t)
      const flight=flights[index]
      point=flight?flight.sample(eased):{
        x:mod(from.x+eased*wrap(to.x-from.x,WORLD_WIDTH),WORLD_WIDTH),
        y:mod(from.y+eased*wrap(to.y-from.y,2*WORLD_HEIGHT),2*WORLD_HEIGHT),
        level:from.level+eased*(to.level-from.level),
      }
    }
    return {...point,hour:sunFollowsCamera?planetHour(hour,surfacePoint(point.x,point.y).x):hour}
  }
  return {sample,cloudHour:freezeClouds?sample(0).hour:undefined}
}

async function start(){
  let failed=false,dirty=true
  let failCapture:((error:Error)=>void)|undefined
  function gpuError(message:string){
    failed=true;root.dataset.state='error';status('WebGPU stopped rendering. Reload the page to try again.')
    console.error(message)
    failCapture?.(Error(message))
  }
  const gpu=await createRenderer(canvas,gpuError,{capture,
    onTiming:params.get('measure')==='1'?ms=>metric('gpu-time',{ms}):undefined})
  if(!gpu){
    root.dataset.state='unsupported'
    startPreview.hidden=true
    status('')
    const fallback=document.querySelector<HTMLElement>('#gpu-fallback')!
    fallback.querySelector('img')!.src=zoomPreview
    fallback.hidden=false
    return
  }

  let seed=initial.seed as string
  let seedPhase=seedHash('지역/'+seed)
  let waterTime=0,windTime=0
  const useMips=params.get('mips')!=='0'
  const field=weatherControls(params,surfacePoint(camera.x,camera.y).x,()=>{dirty=true})
  const ambience=capture?undefined:exploreAmbience(params.get('measure')==='1'?detail=>metric('audio',detail):undefined)
  const initialCamera={...camera}
  const captureSolar=mod(numberParam('solar',12),24)
  let captureAt=0,revision=0,submitted=-1,captured:ShotFrame|undefined,captureFailure:Error|undefined
  let shot:ReturnType<typeof readPath>|undefined
  const waiters:{resolve:(result:ShotFrame)=>void;reject:(error:Error)=>void}[]=[]
  let clockX=surfacePoint(camera.x,camera.y).x
  let clockHour=planetHour(captureSolar,clockX)
  const solarInput=document.querySelector<HTMLInputElement>('#solar-hour')!
  let captureTilesReady=false,globeReady=false
  if(capture){
    // 촬영용 시계에는 자정을 지난 행성 시각도 그대로 넘긴다.
    for(const name of ['min','max'])solarInput.removeAttribute(name)
    solarInput.step='any'
    function seek(time:number){
      const point=shot?.sample(time)??{...initialCamera,hour:planetHour(captureSolar,surfacePoint(initialCamera.x,initialCamera.y).x)
        +time*(params.get('paused')==='1'?0:24/DAY_SECONDS)}
      if(!Number.isFinite(point.hour))throw Error('촬영 시각의 범위를 초과했습니다.')
      const {x,y,level,hour}=point
      Object.assign(camera,{x,y,level})
      clockHour=hour;captureAt=time;captured=undefined;revision++;dirty=true
      captureTilesReady=false
      root.dataset.captureState='loading'
    }
    failCapture=error=>{
      captureFailure=error
      root.dataset.captureState='error'
      for(const waiter of waiters.splice(0))waiter.reject(error)
    }
    seek(0)
    window.__capture={
      setPath(path){shot=readPath(path,captureSolar);seek(0)},
      step(dt){
        if(!Number.isFinite(dt)||dt<0||!Number.isFinite(captureAt+dt))throw Error('촬영 간격은 0 이상의 유한한 초여야 합니다.')
        seek(captureAt+dt)
        return captureAt
      },
      ready(){
        if(captureFailure)return Promise.reject(captureFailure)
        if(captured)return Promise.resolve({...captured})
        return new Promise((resolve,reject)=>waiters.push({resolve,reject}))
      },
      status:()=>({time:captureAt,camera:{...camera},terrainReady:captureTilesReady,
        weatherReady:globeReady,submitted:submitted===revision}),
    }
  }
  const worlds=new Map<string,WeatherWorld>()
  let stopWeather:(()=>void)|undefined
  root.dataset.timestampQuery=String(gpu.timestampQuery)
  let atmosphere:ReturnType<typeof field.frame>|undefined,weatherAt=0
  let atlasSince:number|undefined,atlasMix=0
  const mipSince=new Map<number,number>()
  let target:number|undefined,wheelGoal:number|undefined
  let cursor={x:0,y:0},velocity={x:0,y:0}
  let flight:{start:number;destination:Camera;path:ReturnType<typeof cameraFlight>}|undefined
  let worldChange:{seed:string;destination:Camera;phase:'prepare'|'captured'|'descent';at:number;cancel?:()=>void;error?:string}|undefined
  let worldMix=1
  let screenReady=false,fallbackLevel:number|undefined,arrivalAt:number|undefined
  let localBaseLevel:number|undefined
  const localArrivals=new Map<string,number>()
  let fieldBakeMs=initialFieldBakeMs
  let zoomAt=performance.now(),last=zoomAt
  const progress=document.createElement('output')
  progress.id='region-progress'
  progress.setAttribute('aria-live','off')
  position.after(progress)
  const regions=new Uint8Array(REGION_COUNT)
  let regionReady=0,regionStored=0,regionBytes=0,surveyAt=last
  let prebakedAtlas=false,surveyEpoch=0
  let atlasMemory:ArrayBuffer[]|undefined
  const storage=demoCodeVersion?tileStore():undefined
  const regionIndex=(x:number,y:number)=>x+y*REGION_COLUMNS
  const queued=new Map<string,Arrival>()
  const pool=bakePool(arrival=>{
    if(arrival.job.key.seed===seed){
      queued.set(arrival.id,arrival)
      dirty=true
      if(!capture&&arrival.source==='worker'&&arrival.job.key.level===0){
        fieldBakeMs+=(arrival.result.setupMs+arrival.result.bakeMs-fieldBakeMs)*.25
      }
    }
    const {result}=arrival
    metric('arrival',{id:arrival.id,kind:arrival.job.kind,source:arrival.source,
      bakeMs:result.bakeMs,setupMs:result.setupMs,mipMs:result.region?.mipMs,bytes:result.region?.bytes})
  },id=>metric('stored',{id}),message=>{
    root.dataset.bakeError=message
    dirty=true
    setTimeout(()=>{dirty=true},3050)
    metric('error',{message})
  })
  root.dataset.workers=String(pool.count)
  function startSurvey(focus:Camera){
    regions.fill(0)
    regionReady=regionStored=regionBytes=atlasMix=0
    prebakedAtlas=false
    atlasSince=undefined;mipSince.clear()
    fallbackLevel=arrivalAt=undefined
    localBaseLevel=undefined;localArrivals.clear()
    fieldBakeMs=initialFieldBakeMs
    surveyAt=performance.now()
    const epoch=++surveyEpoch
    const useDemo=Boolean(storage&&seed===demoSeed)
    pool.survey(seed,focus,useDemo)
    if(useDemo)void restoreAtlas(epoch)
  }
  async function restoreAtlas(epoch:number){
    const key=JSON.stringify([seed,demoCodeVersion,WORLD_LAYOUT,'atlas'])
    const memory=atlasMemory
    const disk=memory??await storage!.readAtlas(key)
    const diskReady=validDemoAtlas(disk)
    const levels=diskReady?disk:await demoAtlas(demoSeed)
    if(epoch!==surveyEpoch||failed)return
    if(!levels){pool.resumeSurvey();return}
    if(!diskReady)void storage!.writeAtlas(key,levels)
    atlasMemory=levels
    prebakedAtlas=true
    regionReady=REGION_COUNT
    for(let i=0;i<regions.length;i++)if(!regions[i])regions[i]=1
    gpu!.uploadAtlas(levels)
    dirty=true
    metric('demo-atlas',{source:memory?'memory':diskReady?'disk':'demo',ms:performance.now()-surveyAt})
  }
  function activateWeather(world?:WeatherWorld){
    field.activate(seed,world)
    if(world){gpu!.uploadGlobe(world.albedo);globeReady=true}
    atmosphere=undefined;dirty=true
  }
  function startWorld(focus=camera){
    const activeSeed=seed,world=worlds.get(seed)
    seedPhase=seedHash('지역/'+seed)
    globeReady=false;queued.clear();delete root.dataset.bakeError
    activateWeather(world)
    startSurvey(focus)
    stopWeather?.()
    if(!world){
      stopWeather=loadWeather(seed,result=>{
        if('error' in result){
          metric('weather-error',{message:result.error})
          if(capture)failCapture?.(Error(result.error))
          return
        }
        worlds.set(activeSeed,result.world)
        if(seed===activeSeed)activateWeather(result.world)
      })
    }
  }
  startWorld()

  function cancelFlight(){
    if(!flight&&!worldChange)return
    worldChange?.cancel?.()
    flight=worldChange=undefined;worldMix=1;place.selectedIndex=worldPlaces.findIndex(site=>site.seed===seed);dirty=true
  }
  const commandZoom=(to:number)=>{cancelFlight();drag?.stop();target=to;wheelGoal=undefined;zoomAt=performance.now();dirty=true}
  document.querySelector('#globe')!.addEventListener('click',()=>commandZoom(GLOBE_LEVEL))
  document.querySelector('#ground')!.addEventListener('click',()=>commandZoom(0))
  place.addEventListener('change',()=>{
    const choice=place.selectedIndex,site=places[choice]
    const destination={x:site.x,y:site.y,level:worldChange?.destination.level??Math.round(camera.level)}
    cancelFlight()
    drag?.stop()
    place.selectedIndex=choice
    if(site.seed===seed){
      const path=cameraFlight({...camera},destination)
      flight={start:performance.now(),path,destination:path.sample(1)}
    }else{
      const change:NonNullable<typeof worldChange>={seed:site.seed,destination,phase:'prepare',at:performance.now()}
      worldChange=change
      if(!worlds.has(site.seed))change.cancel=loadWeather(site.seed,result=>{
        if('error' in result)change.error=result.error
        else worlds.set(site.seed,result.world)
      })
    }
    target=wheelGoal=undefined;velocity={x:0,y:0};dirty=true
  })
  addEventListener('keydown',event=>{
    if(capture)return
    const key=event.key.length===1?event.key.toLowerCase():event.key
    if(!controls.has(key)||(event.target instanceof HTMLElement&&event.target.matches('select,input')))return
    event.preventDefault();keys.add(key)
    cancelFlight()
    if(key!=='Shift')drag?.stop()
    if(key==='e'||key==='q'){target=wheelGoal=undefined}
  })
  addEventListener('keyup',event=>keys.delete(event.key.length===1?event.key.toLowerCase():event.key))
  addEventListener('blur',()=>{keys.clear();drag?.stop()})
  function dispose(){pool.dispose();stopWeather?.();worldChange?.cancel?.();ambience?.dispose()}
  addEventListener('pagehide',event=>{if(!event.persisted)dispose()})
  canvas.addEventListener('wheel',event=>{
    event.preventDefault()
    if(capture)return
    const unit=event.deltaMode===1?16:event.deltaMode===2?232:1
    const delta=clamp(event.deltaY*unit,-120,120)
    if(delta){
      cancelFlight()
      drag?.stop()
      const rect=canvas.getBoundingClientRect()
      cursor={x:(event.clientX-rect.left)*VIEW_WIDTH/rect.width-VIEW_WIDTH/2,
        y:(event.clientY-rect.top)*VIEW_HEIGHT/rect.height-VIEW_HEIGHT/2}
      wheelGoal=clamp((wheelGoal??camera.level)+delta/240,0,GLOBE_LEVEL)
    }
    target=undefined;zoomAt=performance.now();dirty=true
  },{passive:false})

  const pointerTrail=createPointerTrail()
  let pointerWasActive=false
  canvas.style.touchAction='none'
  const drag=capture?undefined:exploreDrag(canvas,camera,()=>{
    cancelFlight()
    target=wheelGoal=undefined
    velocity={x:0,y:0}
    zoomAt=performance.now();dirty=true
  },()=>pointerTrail.up())
  const pointerPos=(event:PointerEvent)=>{
    const rect=canvas.getBoundingClientRect()
    return {x:(event.clientX-rect.left)*VIEW_WIDTH/rect.width,y:(event.clientY-rect.top)*VIEW_HEIGHT/rect.height}
  }
  canvas.addEventListener('pointerdown',event=>{
    if(camera.level>=1||drag?.dragging())return
    const pos=pointerPos(event)
    pointerTrail.down(event.pointerId,pos.x,pos.y)
  },{passive:true})
  canvas.addEventListener('pointermove',event=>{
    if(camera.level>=1||drag?.dragging())return
    const pos=pointerPos(event)
    pointerTrail.move(event.pointerId,pos.x,pos.y)
  },{passive:true})
  canvas.addEventListener('pointerup',event=>pointerTrail.up(event.pointerId),{passive:true})
  canvas.addEventListener('pointercancel',event=>pointerTrail.up(event.pointerId),{passive:true})
  canvas.addEventListener('pointerleave',()=>pointerTrail.up(),{passive:true})

  function frame(now:number){
    if(failed){dispose();return}
    if(capture){
      if(!captureFailure&&submitted!==revision){
        if(dirty)draw(0,0,captureAt*1000)
        if(captureTilesReady&&globeReady)renderCapture()
      }
      requestAnimationFrame(frame)
      return
    }
    const elapsed=(now-last)/1000,dt=Math.min(.06,elapsed)
    const ticking=field.advance(elapsed)
    last=now
    const x=Number(pressed(moves.right))-Number(pressed(moves.left))
    const y=Number(pressed(moves.down))-Number(pressed(moves.up))
    const speed=96*(keys.has('Shift')?4:1)/Math.max(1,Math.hypot(x,y))
    const keyX=x*speed,keyY=y*speed
    velocity.x=cameraVelocity(velocity.x,keyX,dt)
    velocity.y=cameraVelocity(velocity.y,keyY,dt)
    const moving=velocity.x!==0||velocity.y!==0
    const zoom=Number(keys.has('q'))-Number(keys.has('e'))
    let captureWorld=false
    if(worldChange){
      const change=worldChange
      if(change.phase==='prepare'){
        const error=change.error
        if(error){cancelFlight();metric('weather-error',{message:error});status('Could not load the selected place.')}
        else if(worlds.has(change.seed)&&screenReady){captureWorld=true;change.phase='captured';dirty=true}
      }else{
        if(change.phase==='captured'){
          seed=change.seed
          Object.assign(camera,change.destination,{level:GLOBE_LEVEL})
          change.phase='descent';change.at=now
          startWorld(change.destination)
        }
        const elapsed=now-change.at,fadeMs=280
        worldMix=clamp(elapsed/fadeMs,0,1)
        const distance=GLOBE_LEVEL-change.destination.level
        const ratio=clamp((elapsed-fadeMs)/(600+distance*165),0,1)
        camera.level=GLOBE_LEVEL-distance*ratio*ratio*(3-2*ratio)
        if(ratio===1||worldMix===1&&distance===0)worldChange=undefined
        dirty=true
      }
    }else if(flight){
      const ratio=clamp((now-flight.start)/flight.path.duration,0,1)
      Object.assign(camera,flight.path.sample(ratio*ratio*(3-2*ratio)))
      if(ratio===1)flight=undefined
      dirty=true
    }else if(!drag?.step(dt)&&!drag?.active()&&moving){
      const scale=2**camera.level*dt
      camera.x=mod(camera.x+velocity.x*scale,WORLD_WIDTH)
      camera.y=mod(camera.y+velocity.y*scale,2*WORLD_HEIGHT)
      dirty=true
    }
    if(zoom&&!flight&&!worldChange){
      camera.level=clamp(camera.level+zoom*2.5*dt,0,GLOBE_LEVEL)
      zoomAt=now;dirty=true
    }else if(!flight&&!worldChange&&wheelGoal!==undefined){
      // 휠 입력 뒤 남은 거리를 관성으로 좁히고 같은 커서 위치에 정배율을 맞춘다.
      const idle=now-zoomAt>=360,to=idle?Math.round(wheelGoal):wheelGoal
      const diff=to-camera.level
      const level=Math.abs(diff)<.003?to:camera.level+diff*(1-Math.exp(-13*dt))
      if(camera.level!==level){Object.assign(camera,zoomAtCursor(camera,level,cursor));dirty=true}
      if(idle&&level===to)wheelGoal=undefined
    }else if(!flight&&!worldChange&&(target!==undefined||(!moving&&!drag?.active()&&now-zoomAt>=220&&camera.level%1!==0))){
      const to=target??Math.round(camera.level),diff=to-camera.level
      const step=clamp(diff*(1-Math.exp(-9*dt)),-5*dt,5*dt)
      camera.level=Math.abs(diff)<.004?to:camera.level+step
      if(camera.level===to)target=undefined
      dirty=true
    }
    const near=camera.level<1
    const pointer=pointerTrail.step(dt,camera)
    const pointerNow=Boolean(pointer)
    const pointerRedraw=pointerNow||pointerWasActive
    pointerWasActive=pointerNow
    if(near&&field.wind())windTime+=dt
    const redraw=dirty
    if(redraw){
      const gesture=drag?.velocity(now)
      const panning=gesture&&(drag?.active()||gesture.x||gesture.y)
      const mx=panning?gesture.x*longitudeScale(camera):keyX||velocity.x
      const my=panning?gesture.y:keyY||velocity.y
      draw(mx,my,now)
    }
    const weatherDue=redraw||!atmosphere||ticking&&now-weatherAt>=33
    if(screenReady&&(weatherDue||near&&(field.waves()||field.wind()||pointerRedraw))){
      if(near&&field.waves())waterTime+=dt
      render(now,weatherDue,captureWorld,pointer)
      if(!startPreview.hidden)startPreview.hidden=true
    }
    if(atmosphere)ambience?.update(now,seed,camera,atmosphere,worlds.get(seed)?.albedo)
    requestAnimationFrame(frame)
  }

  function render(now:number,weatherDue:boolean,captureWorld:boolean,pointer?:ReturnType<typeof pointerTrail.step>){
    if(weatherDue){
      atmosphere=field.frame({...surfacePoint(camera.x,camera.y),level:camera.level},shot?.cloudHour)
      weatherAt=now
      if(atmosphere.cloudPixels)gpu!.uploadCloud(atmosphere.cloudPixels)
      atmosphere.cloudPixels=undefined
      if(params.get('measure')==='1'&&atmosphere.cloud)metric('weather',{
        seed,hour:atmosphere.hour,local:atmosphere.local,label:atmosphere.label,...atmosphere.sample,
      })
    }
    const {lighting,blend,cloud,sun,now:weatherTime}=atmosphere!
    gpu!.draw({...lighting,seedPhase,waterTime:field.waves()?waterTime:0,
      windTime,windOn:field.wind(),pointer},{camera,now:weatherTime,atlasMix,fallback:globeReady,cloud,blend,sun,power:1},
      worldMix,captureWorld,root.dataset.state==='ready')
  }

  function renderCapture(){
    submitted=revision
    const version=revision
    solarInput.value=String(clockHour+24*(clockX/WORLD_WIDTH-.5))
    solarInput.dispatchEvent(new Event('change'))
    clockX=surfacePoint(camera.x,camera.y).x
    waterTime=windTime=captureAt
    render(captureAt*1000,true,false)
    const result={...camera,time:captureAt,hour:atmosphere!.hour,local:atmosphere!.local}
    void gpu!.settled().then(()=>{
      if(version!==revision||captureFailure)return
      captured=result
      root.dataset.captureState='ready'
      for(const waiter of waiters.splice(0))waiter.resolve({...result})
    }).catch(error=>failCapture?.(Error(String(error))))
  }

  function draw(mx:number,my:number,now:number){
    let uploads=0,coarseUploads=0
    const lower=Math.floor(camera.level),upper=Math.ceil(camera.level),blend=camera.level-lower
    const local=!capture&&camera.level<3
    const sprint=local&&keys.has('Shift')&&Math.hypot(mx,my)>=250
    for(const [id,at] of localArrivals)if(now-at>=ARRIVAL_MS)localArrivals.delete(id)
    for(const [id,{job,result}] of queued){
      if(result.region){
        const {key}=job,{base,detail,bytes}=result.region
        const foreground=Boolean(base||detail)
        if(foreground?uploads>=2:coarseUploads>=12)continue
        const index=regionIndex(key.x,key.y),newChunk=!regions[index]
        gpu!.uploadRegion(id,key,result.region,newChunk)
        if(foreground)uploads++
        else coarseUploads++
        if(newChunk){regions[index]=1;regionReady++}
        if(regions[index]!==2&&(result.stored||result.source==='disk')){
          regions[index]=2
          regionStored++;regionBytes+=bytes
        }
        if(newChunk&&regionReady===REGION_COUNT){
          metric('survey',{seed,count:regionReady,stored:regionStored,bytes:regionBytes,ms:performance.now()-surveyAt})
        }
      }else if(result.pixels){
        if(uploads>=2)continue
        if(!capture&&job.key.level===0){
          if(!gpu!.hasMip(id))localArrivals.set(id+':mip',now)
          if('field' in result.pixels&&!gpu!.hasField(id))localArrivals.set(id,now)
        }
        gpu!.upload(id,result.pixels)
        uploads='field' in result.pixels?2:uploads+1
      }
      ambience?.remember(job.key,result)
      queued.delete(id)
    }
    const text=(prebakedAtlas?'Planet atlas ':'Planet regions ')+formatNumber(regionReady)+' / '+formatNumber(REGION_COUNT)
      +(!prebakedAtlas&&regionStored<regionReady?' · Saved '+formatNumber(regionStored):'')
    if(progress.value!==text)progress.value=text
    root.dataset.regionReady=String(regionReady)
    root.dataset.regionStored=String(regionStored)
    root.dataset.regionBytes=String(regionBytes)
    const regional=regionReady===REGION_COUNT
    const horizontal=longitudeScale(camera)
    const atlasView={...camera,level:Math.max(ATLAS_FALLBACK_LEVEL,camera.level)}
    let currentRegions:ReturnType<typeof terrainViewTiles>|undefined
    const regionView=(at:Camera)=>at===camera?
      currentRegions??=terrainViewTiles(seed,BAKED_REGION,camera,view):terrainViewTiles(seed,BAKED_REGION,at,view)
    const atlasVisible=regional||camera.level<=GLOBAL_REGION&&(!capture&&horizontal===1&&camera.level<=MORPH_END?
      regionCovered(atlasView,regions):(camera.level>MORPH_END?regionView(atlasView):
        viewTiles(seed,BAKED_REGION,atlasView,horizontal,view))
        .every(({key})=>regions[regionIndex(key.x,key.y)]))
    const atlas=capture?{since:undefined,mix:Number(atlasVisible)}:sourceMix(atlasVisible,globeReady,atlasSince,now)
    atlasSince=atlas.since;atlasMix=atlas.mix
    dirty=queued.size>0||(atlasVisible&&atlasMix<1)
    root.dataset.globeAtlas=atlasMix.toFixed(3)
    const demands:Demand[]=[]
    const centerDistance=(rect:Rect)=>Math.hypot(
      (rect.left+rect.width/2-view.width/2)/view.width,(rect.top+rect.height/2-view.height/2)/view.height,
    )
    const ready=(job:BakeJob,priority?:number)=>{
      const id=jobId(job)
      const has=job.key.level===0?gpu!.hasField(id):gpu!.has(id)
      if(priority!==undefined&&!has&&!queued.has(id))demands.push({job,priority})
      return {id,has}
    }
    const region=(level:number,at:Camera,priority?:number,cachedOnly=false)=>{
      let complete=true
      const drawTiles:DrawTile[]=[]
      for(const {key,rect,flip,rows} of terrainViewTiles(seed,level,at,view)){
        const distance=centerDistance(rect)
        const {id,has}=ready({kind:'tile',key,cachedOnly},priority===undefined?undefined:priority+distance)
        if(has)drawTiles.push({id,rect,width:TILE,rows,flip,cell:key,
          field:level===0?{left:key.x*TILE,top:key.y*TILE,level}:undefined})
        else complete=false
      }
      return {drawTiles,complete}
    }
    const detailLayer=(level:number,at:Camera,priority?:number,cachedOnly=false)=>{
      const drawTiles:DrawTile[]=[]
      let complete=true
      const width=regionSide(level)
      const placements=regionView(at)
      // 시야에 드는 조각이 GPU 캐시를 채우기 전에 같은 좌표의 전역 L7 축소본으로 전환한다.
      const footprint=placements.length
      const fade=clamp((76-footprint)/16,0,1)
      if(fade<1&&priority!==undefined)demandGlobal(at,priority)
      if(fade===0)return {complete:atlasVisible,drawTiles}
      for(const {key,rect,flip} of placements){
        const job={kind:'tile',key,region:'mips',cachedOnly} as const,id=jobId(job)
        if(gpu!.hasRegionMip(id))drawTiles.push({id,rect,flip,width,rows:width,region:{level},fade,cell:key})
        else{
          complete=false
          if(priority!==undefined&&!queued.has(id))demands.push({job,priority:priority+centerDistance(rect)})
        }
      }
      return {complete:complete&&(!capture||fade===1||atlasVisible),drawTiles}
    }
    function demandGlobal(at:Camera,priority:number){
      if(regional||at.level>GLOBAL_REGION)return
      const focus={...at,level:Math.min(at.level,GLOBAL_REGION)}
      const candidates:Demand[]=[]
      for(const {key,rect} of regionView(focus)){
        if(regions[regionIndex(key.x,key.y)])continue
        const job={kind:'tile',key,region:'coarse'} as const
        if(!queued.has(jobId(job)))candidates.push({job,priority:priority+centerDistance(rect)})
      }
      candidates.sort((a,b)=>a.priority-b.priority)
      demands.push(...candidates.slice(0,8))
    }
    const terrainLayer=(level:number,at:Camera,priority?:number,cachedOnly=false)=>{
      if(level<=BAKED_REGION)return region(level,at,priority,cachedOnly)
      if(level<GLOBAL_REGION)return detailLayer(level,at,priority,cachedOnly)
      if(priority!==undefined)demandGlobal(at,priority)
      return {drawTiles:[] as DrawTile[],complete:capture?regional:globeReady||regional}
    }
    let mipCount=0,mipMissing=0
    const mipSource:string[]=[]
    const fieldMips=(level:1|2,at:Camera,cachedOnly=false)=>{
      const mipSize=TILE/2**level,drawTiles:DrawTile[]=[],missing:Demand[]=[]
      let pending=0
      for(const {key,rect,flip} of viewTiles(seed,0,at,longitudeScale(at),view)){
        const job={kind:'tile',key,mipOnly:true,cachedOnly} as const,id=jobId(job)
        if(gpu!.hasMip(id))drawTiles.push({id,rect,flip,width:mipSize,rows:mipSize,
          cell:key,field:{left:key.x*TILE,top:key.y*TILE,level}})
        else{
          pending++
          if(!queued.has(id))missing.push({job,priority:centerDistance(rect)+60})
        }
      }
      return {drawTiles,missing,pending}
    }
    const tileCapacity=capture?CAPTURE_TILE_CAPACITY:TILE_CAPACITY
    const layer=(level:number,priority:number)=>{
      if(!useMips||(level!==1&&level!==2))return terrainLayer(level,camera,priority,sprint&&level===0)
      if(!fitsFieldMips(camera,view,tileCapacity)){
        mipSince.delete(level)
        mipSource.push(level+':region')
        return region(level,camera,priority)
      }
      const {drawTiles,missing,pending}=fieldMips(level,camera)
      mipCount+=drawTiles.length;mipMissing+=pending
      if(local){
        for(const tile of drawTiles){
          const {x,y}=tile.cell!
          tile.neighbors=mipNeighborOffsets.map(([dx,dy])=>jobId({kind:'tile',key:tileKey(seed,0,x+dx,y+dy)}))
        }
        missing.sort((a,b)=>a.priority-b.priority)
        demands.push(...missing.slice(0,4).map(d=>({priority:priority+d.priority-60,
          job:lower===0||sprint?{...d.job,cachedOnly:true}:d.job})))
        mipSource.push(level+':'+(pending?(drawTiles.length?'partial':'loading'):'mip'))
        return {drawTiles,complete:pending===0}
      }
      if(capture){
        missing.sort((a,b)=>a.priority-b.priority)
        demands.push(...missing.slice(0,4))
        mipSource.push(level+':'+(pending?'loading':'mip'))
        return {drawTiles,complete:pending===0}
      }
      const previous=mipSince.get(level)
      if(!pending&&previous!==undefined&&sourceMix(true,true,previous,now).mix===1){
        mipSource.push(level+':mip')
        return {drawTiles,complete:true}
      }
      const base=region(level,camera,priority)
      if(base.complete&&lower>=1){
        missing.sort((a,b)=>a.priority-b.priority)
        demands.push(...missing.slice(0,4))
      }
      const {since,mix}=sourceMix(pending===0,base.complete,previous,now)
      if(since===undefined)mipSince.delete(level)
      else mipSince.set(level,since)
      if(since!==undefined&&mix<1)dirty=true
      mipSource.push(level+':'+(since===undefined?'region':mix<1?'dither':'mip'))
      if(mix===1)return {drawTiles,complete:true}
      if(since===undefined)return base
      return {drawTiles:[...base.drawTiles,
        ...drawTiles.map(tile=>({...tile,fade:mix}))],complete:base.complete}
    }
    const fine=layer(lower,blend>.5?10:0)
    const coarse=upper===lower?fine:layer(upper,blend>.5?0:10)
    const complete=fine.complete&&coarse.complete
    const coarser=(level:number,priority?:number,cachedOnly=false)=>{
      // 한 화면에 서로 다른 출처를 채우지 않는다. 지나치게 확대된 대체 지형도 범위를 넓혀 읽는다.
      const at={...camera,level:Math.max(camera.level,level-4)}
      if(useMips&&(level===1||level===2)&&fitsFieldMips(at,view,tileCapacity)){
        const mip=fieldMips(level,at,true)
        if(!mip.pending)return {drawTiles:mip.drawTiles,complete:true}
        if(cachedOnly)demands.push(...mip.missing.slice(0,4))
      }
      return terrainLayer(level,at,priority,cachedOnly)
    }
    let fallback:DrawTile[]=[],arrival=1
    if(local){
      fallbackLevel=arrivalAt=undefined
      const prepare=(tiles:DrawTile[])=>{
        for(const tile of tiles){
          const id=tile.id+(tile.field?.level?':mip':'')
          const at=localArrivals.get(id)
          const t=at===undefined?1:clamp((now-at)/ARRIVAL_MS,0,1)
          tile.opacity=t*t*(3-2*t)
          arrival=Math.min(arrival,tile.opacity)
        }
        for(const tile of tiles)tile.edges=terrainEdges(tile,tiles,view)
      }
      prepare(fine.drawTiles)
      if(upper!==lower)prepare(coarse.drawTiles)
      const base=Math.max(1,lower),candidates=new Map<number,ReturnType<typeof region>>()
      // 앞쪽 근경이 워커를 쓰는 동안에도 가까운 지역 지형을 같은 좌표에 확보한다.
      for(const level of [base,base+1,BAKED_REGION]){
        candidates.set(level,region(level,camera,level===base?1:level===base+1?3:6))
      }
      if(!complete||arrival<1){
        const previous=localBaseLevel===undefined?undefined:candidates.get(localBaseLevel)
        if(previous?.complete)fallback=previous.drawTiles
        else{
          localBaseLevel=undefined
          for(const [level,candidate] of candidates){
            if(!candidate.complete)continue
            fallback=candidate.drawTiles;localBaseLevel=level;break
          }
        }
      }else localBaseLevel=undefined
      if(arrival<1)dirty=true
      if(!complete)arrival=0
      // 달리는 동안 이미 지나갈 조각은 저장본만 찾고, 비싼 굽기는 도착할 시야에 쓴다.
      const lead=sprint?clamp((fieldBakeMs+300)/1000,.65,6.4):0
      const forecasts=terrainLookahead(camera,mx,my,Math.max(3.2,lead+1.45))
      for(const ahead of forecasts){
        const priority=8+ahead.seconds*4
        if(lower===0)region(0,ahead.camera,priority,ahead.seconds<lead)
        else if(useMips&&(lower===1||lower===2)&&fitsFieldMips(ahead.camera,view,tileCapacity)){
          const mip=fieldMips(lower,ahead.camera,ahead.seconds<lead)
          demands.push(...mip.missing.map(d=>({...d,priority:priority+d.priority-60})))
        }
        if(ahead.seconds<=3.25){
          region(base,ahead.camera,5+ahead.seconds*2)
          region(base+1,ahead.camera,4+ahead.seconds*2)
        }
        region(BAKED_REGION,ahead.camera,2+ahead.seconds*.4)
      }
    }else if(!capture&&lower<GLOBAL_REGION){
      if(!complete){
        arrivalAt=undefined;arrival=0;fallbackLevel=GLOBAL_REGION
        for(let level=lower+1;level<GLOBAL_REGION;level++){
          const bake=level===Math.min(BAKED_REGION,lower+2)&&level!==upper
          const candidate=coarser(level,bake?18:22,!bake)
          if(candidate.complete){fallback=candidate.drawTiles;fallbackLevel=level;break}
        }
        if(fallbackLevel===GLOBAL_REGION)demandGlobal(atlasView,15)
      }else if(fallbackLevel!==undefined){
        arrivalAt??=now
        arrival=clamp((now-arrivalAt)/ARRIVAL_MS,0,1)
        if(arrival<1){
          if(fallbackLevel<GLOBAL_REGION){
            const candidate=coarser(fallbackLevel)
            if(candidate.complete)fallback=candidate.drawTiles
          }
          dirty=true
        }else fallbackLevel=arrivalAt=undefined
      }
    }else fallbackLevel=arrivalAt=undefined
    if(!local&&(mx||my)&&lower<=GLOBAL_REGION){
      const ahead=2**camera.level*190/Math.hypot(mx,my)
      terrainLayer(lower,{...camera,x:camera.x+mx*ahead,y:camera.y+my*ahead},30)
      if(upper!==lower&&upper<=GLOBAL_REGION)terrainLayer(upper,{...camera,x:camera.x+mx*ahead,y:camera.y+my*ahead},40)
    }
    const destination=flight?.destination??(worldChange?.phase==='descent'?worldChange.destination:
      target===undefined?undefined:{...camera,level:target})
    if(destination&&destination.level<GLOBAL_REGION&&destination.level!==camera.level){
      terrainLayer(destination.level,destination,12)
      if(destination.level<BAKED_REGION)terrainLayer(BAKED_REGION,destination,6)
    }
    if(!local&&upper===lower&&complete){
      if(lower>0&&!(useMips&&lower===1))terrainLayer(lower-1,camera,50)
      if(upper<LAST_REGION)terrainLayer(upper+1,camera,55)
    }
    screenReady=globeReady||regional||fallback.length>0||complete||local&&fine.drawTiles.length>0
    captureTilesReady=complete
    const composite=local&&(camera.level!==0||arrival<1)
    if(local&&!composite)for(const tile of fine.drawTiles)tile.opacity=undefined
    gpu!.setTiles(complete||local?fine.drawTiles:[],(complete||local)&&upper!==lower?coarse.drawTiles:[],fallback,blend,arrival,camera.level,composite)
    pool.update(demands)

    const surface=surfacePoint(camera.x,camera.y)
    const name=(level:number)=>level===0?'Ground':level===GLOBE_LEVEL?'Globe':'Region d'+formatNumber(density(level))
    const label=upper===lower?name(lower):name(lower)+' ↔ '+name(upper)
    const caption=label+' · x '+formatNumber(surface.x)+' · y '+formatNumber(surface.y)
    if(position.value!==caption)position.value=caption
    const state=complete?'ready':'loading'
    const source=arrival===1?'target':local?(arrival>0?'blend':localBaseLevel===undefined?'planet':'L'+localBaseLevel):arrival>0?'dither':fallbackLevel===GLOBAL_REGION?
      atlasMix===1?'planet':'albedo':'L'+fallbackLevel
    if(complete)delete root.dataset.bakeError
    status(complete?'':root.dataset.bakeError?'Could not load terrain tiles. Retrying…':
      local&&fallback.length?'':'Loading nearby terrain…')
    if(root.dataset.state!==state||root.dataset.level!==camera.level.toFixed(3)||root.dataset.terrainSource!==source||
      root.dataset.seed!==seed||worldMix<1){
      metric('frame',{state,level:camera.level,seed,x:surface.x,y:surface.y,source,worldMix,screenReady})
      root.dataset.state=state
      root.dataset.level=camera.level.toFixed(3)
    }
    root.dataset.x=String(surface.x);root.dataset.y=String(surface.y)
    root.dataset.seed=seed
    root.dataset.terrainSource=source
    if(params.get('measure')==='1'){root.dataset.cameraX=String(camera.x);root.dataset.cameraY=String(camera.y);root.dataset.cameraLevel=String(camera.level)}
    root.dataset.mips=String(mipCount);root.dataset.mipMissing=String(mipMissing)
    root.dataset.mipSource=mipSource.join(' ')
  }
  requestAnimationFrame(frame)
}

void start().catch(error=>{
  root.dataset.state='error'
  startPreview.hidden=true
  status('Could not start exploration. Reload the page to try again.')
  console.error(error)
})
