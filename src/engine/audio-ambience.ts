import {ambientGains,ambientTracks,type AmbientGains,type AmbientScene} from './audio-mix.ts'
import {ambientTerrain} from './audio-terrain.ts'
import type {Camera} from './grid.ts'
import type {WeatherSample} from './weather.ts'

const preference='pixel-biosphere:explore-sound'
const sampleInterval=180
const toggleFade=.42

function fader(context:AudioContext){
  const node=context.createGain(),gain=node.gain
  gain.value=0
  let from=0,to=0,start=0,end=0
  return {node,move(target:number,seconds:number){
    if(target===to)return
    const now=context.currentTime
    from=now>=end?to:from+(to-from)*(now-start)/(end-start)
    to=target;start=now;end=now+seconds
    gain.cancelScheduledValues(now)
    gain.setValueAtTime(from,now)
    gain.linearRampToValueAtTime(to,end)
  }}
}

type Frame={local:number;sample:WeatherSample}
type Mixer={context:AudioContext;master:ReturnType<typeof fader>}
type Track=ReturnType<typeof fader>&{source:AudioBufferSourceNode}

export function exploreAmbience(measure?:(detail:{scene:AmbientScene;gains:AmbientGains})=>void){
  if(!globalThis.AudioContext)return
  const button=document.querySelector<HTMLButtonElement>('#sound')!
  const label=button.querySelector('span')!
  const terrain=ambientTerrain(),events=new AbortController(),options={signal:events.signal}
  let remembered=false
  try{remembered=localStorage.getItem(preference)==='on'}catch{/* 저장소가 막혀도 조작할 수 있다. */}

  let enabled=false,disposed=false,activation=0,lastSample=-Infinity
  let mixer:Mixer|undefined,tracks:Track[]|undefined,loading:Promise<Track[]>|undefined
  let suspendAt:ReturnType<typeof setTimeout>|undefined
  let gains:AmbientGains|undefined

  function updateButton(busy=false,error=false){
    button.setAttribute('aria-pressed',String(enabled))
    button.setAttribute('aria-busy',String(busy))
    label.textContent=error?'failed':busy?'loading…':enabled?'on':'off'
    button.title=enabled?'Turn sound off (M)':'Turn sound on (M)'
  }

  function remember(on:boolean){
    try{localStorage.setItem(preference,on?'on':'off')}catch{/* 이번 페이지의 선택만 유지한다. */}
  }

  async function load({context,master}:Mixer){
    const buffers=await Promise.all(ambientTracks.map(async name=>{
      const response=await fetch(`${import.meta.env.BASE_URL}audio/${name}.ogg`,options)
      if(!response.ok)throw Error(`소리 파일을 읽지 못했습니다 · ${name} (${response.status})`)
      return context.decodeAudioData(await response.arrayBuffer())
    }))
    if(disposed)return []
    const start=context.currentTime+.02
    tracks=buffers.map(buffer=>{
      const track=fader(context),source=context.createBufferSource()
      source.buffer=buffer;source.loop=true
      source.connect(track.node);track.node.connect(master.node)
      source.start(start)
      return {...track,source}
    })
    return tracks
  }

  async function enable(){
    const current=++activation
    remembered=false;enabled=true
    clearTimeout(suspendAt)
    remember(true);updateButton(!tracks)
    try{
      if(!mixer){
        const context=new AudioContext(),master=fader(context)
        master.node.connect(context.destination)
        mixer={context,master}
      }
      // resume은 파일을 기다리기 전에 사용자 제스처 안에서 호출한다.
      await Promise.all([mixer.context.resume(),loading??=load(mixer).finally(()=>{if(!tracks)loading=undefined})])
      if(disposed||activation!==current)return
      lastSample=-Infinity
      mixer.master.move(1,toggleFade)
      updateButton()
    }catch{
      if(disposed||activation!==current)return
      enabled=false;remember(false);updateButton(false,true)
      mute()
    }
  }

  function mute(){
    if(!mixer)return
    const {context,master}=mixer
    master.move(0,toggleFade)
    suspendAt=setTimeout(()=>{if(!enabled)void context.suspend().catch(()=>{})},(toggleFade+.06)*1000)
  }

  function toggle(){
    if(!enabled){void enable();return}
    activation++;enabled=false;remember(false);updateButton()
    mute()
  }

  button.addEventListener('click',event=>{if(event.isTrusted)toggle()},options)
  addEventListener('click',event=>{
    if(remembered&&event.isTrusted&&!event.composedPath().includes(button))void enable()
  },options)
  addEventListener('keydown',event=>{
    if(!event.isTrusted||event.defaultPrevented||event.repeat||event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return
    if(event.key.toLowerCase()==='m'){
      if(event.target instanceof HTMLElement&&(event.target.isContentEditable||event.target.matches('input,select,textarea')))return
      event.preventDefault();toggle()
    }else if(remembered&&!event.composedPath().includes(button)&&navigator.userActivation?.isActive)void enable()
  },options)
  button.hidden=false

  return {
    remember:terrain.remember,
    update(now:number,seed:string,camera:Camera,{local,sample:{rain,snow,fog}}:Frame,albedo?:ArrayBuffer){
      if(!enabled||!tracks||now-lastSample<sampleInterval)return
      lastSample=now
      const scene={level:camera.level,local,rain,snow,fog,...terrain.read(seed,camera,albedo)}
      const next=ambientGains(scene)
      for(const [i,track] of ambientTracks.entries()){
        const change=Math.abs(next[track]-(gains?.[track]??0))
        tracks[i].move(next[track],change>=.018?.95:.42)
      }
      gains=next
      measure?.({scene,gains})
    },
    dispose(){
      if(disposed)return
      disposed=true;events.abort();clearTimeout(suspendAt);button.hidden=true
      for(const track of tracks??[])track.source.stop()
      void mixer?.context.close().catch(()=>{})
    },
  }
}
