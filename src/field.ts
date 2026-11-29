import {ALPINE_PLANET} from './core/balance.ts'
import {continentalAtlas} from './core/continental.ts'
import {fieldView} from './ui/field-view.ts'
import EnvironmentWorker from './environment-worker.ts?worker&inline'
import type {EnvReply} from './environment-worker.ts'
import type {FieldObservation} from './core/field-weather.ts'

const params=new URLSearchParams(location.search)
const atlas=continentalAtlas({...ALPINE_PLANET,seed:params.get('seed')||ALPINE_PLANET.seed})
const water=params.get('water'),cm=Number(params.get('stageCm'))
const stage=(water==='river'||water==='tide')&&Number.isFinite(cm)&&cm!==0
  ?{kind:water,offsetM:Math.max(-2,Math.min(2,cm/100))} as const:undefined
const view=fieldView(stage)
document.getElementById('field')!.replaceChildren(view.root)
const form=document.createElement('form'),label=document.createElement('label'),seed=document.createElement('input'),submit=document.createElement('button')
label.textContent='행성 시드';seed.value=atlas.settings.seed;seed.required=true;seed.maxLength=100
submit.textContent='행성 열기';submit.className='text-btn';submit.type='submit'
label.append(seed);form.className='field-seed';form.append(label,submit)
form.onsubmit=e=>{e.preventDefault();const value=seed.value.trim();if(!value)return
  const url=new URL(location.href);url.searchParams.set('seed',value)
  if(value!==atlas.settings.seed){url.searchParams.delete('x');url.searchParams.delete('y')}
  location.assign(url.href)}
view.root.querySelector('.field-controls')!.append(form)
if(stage){
  const note=document.createElement('p');note.className='field-note'
  note.textContent=(stage.kind==='river'?'하천':'해안')+' 수위 비교 · 기준면 대비 '+(stage.offsetM>0?'+':'')+Math.round(stage.offsetM*100)+' cm'
  view.root.querySelector('.field-controls')!.append(note)
}
const rawX=params.get('x'),rawY=params.get('y'),x=Number(rawX),y=Number(rawY)
const point=rawX?.trim()&&rawY?.trim()&&Number.isSafeInteger(x)&&Number.isSafeInteger(y)?{x,y}:undefined
view.open(atlas,undefined,point)

// 독립판은 실제 관측을 열 때만 계산한다. 관측소 안의 근경은 상위 화면의 프레임을 공유한다.
const observation=document.createElement('details'),summary=document.createElement('summary'),dateForm=document.createElement('form')
summary.textContent='행성 날짜와 시각으로 보기';dateForm.className='field-seed'
function numberInput(label:string,min:number,max:number,step:number,value:number){
  const wrapper=document.createElement('label'),input=document.createElement('input')
  wrapper.textContent=label;input.type='number';input.required=true;input.min=String(min);input.max=String(max)
  input.step=String(step);input.value=String(value);wrapper.append(input);dateForm.append(wrapper)
  return input
}
const rawDay=Number(params.get('day')),rawHour=Number(params.get('hour')??12)
const date=numberInput('행성 관측일',1,Number.MAX_SAFE_INTEGER,1,Number.isSafeInteger(rawDay)&&rawDay>0?rawDay:1)
const time=numberInput('관측 시각 (시간)',0,23.99,.01,Number.isFinite(rawHour)?Math.max(0,Math.min(23.99,rawHour)):12)
const apply=document.createElement('button'),state=document.createElement('output')
apply.type='submit';apply.className='text-btn';apply.textContent='관측값 적용';state.setAttribute('role','status')
dateForm.append(apply);observation.append(summary,dateForm,state);view.root.querySelector('.field-controls')!.append(observation)
let worker:Worker|undefined,request=0,last:FieldObservation|undefined,requestedHour=12
function show(at:FieldObservation){
  last=at;view.setObservation(at,true)
  state.textContent='관측값 적용 · '+at.frame.day+'일 '+at.hour+'시'
}
function observe(){
  const day=date.valueAsNumber
  requestedHour=time.valueAsNumber
  if(!dateForm.reportValidity())return
  const id=++request
  if(last?.frame.day===day){worker?.postMessage({type:'cancel'});show({...last,hour:requestedHour});return}
  if(!worker){
    worker=new EnvironmentWorker()
    worker.onerror=e=>{state.textContent='환경 계산 오류 · '+e.message}
    worker.onmessage=({data}:MessageEvent<EnvReply>)=>{
      if(data.type==='terrain'||data.id!==undefined&&data.id!==request)return
      if(data.type==='error'){state.textContent=data.message;return}
      if(data.type==='progress'){state.textContent=data.simulated+'일 계산 완료';return}
      const frame=data.frame
      show({atlas:frame.planet?.routing?{...atlas,...frame.planet.routing}:atlas,frame,hour:requestedHour})
    }
    worker.postMessage({type:'init',atlas,rule:'floodplain-v1'})
  }
  state.textContent=day+'일 계산 중';worker.postMessage({type:'date',id,day})
}
dateForm.onsubmit=e=>{e.preventDefault();observe()}
if(Number.isSafeInteger(rawDay)&&rawDay>0){observation.open=true;observe()}
