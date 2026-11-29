import {fieldLight,localSolarHour,planetHour,sunDirection} from './field-frame.ts'
import {mod,type Camera} from './grid.ts'
import {clearWeather,sampleWeather,weatherLabel,weatherPair,weatherPhase,type WeatherWorld} from './weather.ts'
import type {WeatherReply} from './weather.worker.ts'

const byId=<T extends HTMLElement>(id:string)=>document.querySelector<T>('#'+id)!
export const DAY_SECONDS=360

export function loadWeather(seed:string,receive:(result:WeatherReply)=>void){
  const worker=new Worker(new URL('./weather.worker.ts',import.meta.url),{type:'module'})
  const finish=(result:WeatherReply)=>{worker.terminate();receive(result)}
  worker.onmessage=({data}:MessageEvent<WeatherReply>)=>finish(data)
  worker.onerror=event=>{event.preventDefault();finish({error:event.message||'행성 날씨를 열 수 없습니다.'})}
  worker.onmessageerror=()=>finish({error:'행성 날씨를 읽을 수 없습니다.'})
  worker.postMessage(seed)
  return ()=>worker.terminate()
}

export function weatherControls(params:URLSearchParams,initialX:number,onChange:()=>void){
  const time=byId<HTMLInputElement>('solar-hour'),speed=byId<HTMLSelectElement>('time-speed')
  const pause=byId<HTMLButtonElement>('time-pause'),status=byId<HTMLOutputElement>('weather-state')
  const waves=byId<HTMLInputElement>('waves'),wind=byId<HTMLInputElement>('wind')
  const raw=params.has('solar')?Number(params.get('solar')):NaN
  let hour=planetHour(Number.isFinite(raw)?mod(raw,24):12,initialX),x=initialX
  let paused=params.get('paused')==='1'
  let pair:ReturnType<typeof weatherPair>|undefined
  let world:WeatherWorld|undefined,seed=''
  waves.checked=params.get('waves')!=='0';wind.checked=params.get('wind')!=='0'
  const updateButton=()=>{
    pause.textContent=paused?'Resume time':'Pause time'
    pause.setAttribute('aria-pressed',String(paused))
  }
  updateButton()
  pause.addEventListener('click',()=>{paused=!paused;updateButton();onChange()})
  speed.addEventListener('change',onChange)
  time.addEventListener('change',()=>{
    if(time.value&&time.validity.valid)hour=planetHour(time.valueAsNumber,x)
    onChange()
  })
  waves.addEventListener('change',onChange);wind.addEventListener('change',onChange)

  return {
    activate(next:string,data?:WeatherWorld){seed=next;world=data;pair=undefined},
    advance(dt:number){if(!paused)hour+=dt*24/DAY_SECONDS*Number(speed.value);return !paused},
    waves:()=>waves.checked,wind:()=>wind.checked,
    frame(camera:Camera,cloudHour=hour){
      x=camera.x
      const local=localSolarHour(hour,x)
      const value=String(Math.min(23.99,Math.round(local*100)/100))
      if(document.activeElement!==time&&time.value!==value)time.value=value
      const {slot,blend}=weatherPhase(cloudHour)
      let cloudPixels:ArrayBuffer|undefined
      if(world&&pair?.slot!==slot){
        pair=weatherPair(world.terrain,seed,slot)
        cloudPixels=pair.clouds
      }
      const sample=pair?sampleWeather(pair,x,camera.y,blend):clearWeather
      const label=pair?weatherLabel(sample):'Loading weather map…'
      if(label!==status.value)status.value=label
      return {lighting:fieldLight(hour,x,camera.y,sample),cloud:Boolean(pair),cloudPixels,blend,
        now:cloudHour*(DAY_SECONDS/24)*1000,sun:sunDirection(hour),local,hour,sample,label}
    },
  }
}
