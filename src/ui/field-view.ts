import type {ContinentalAtlas} from '../core/continental.ts'
import {FIELD_CELL,fieldNames,fieldWorld,woodlandReach} from '../core/field-world.ts'
import {fieldCoordinate,fieldStrips} from '../core/field-camera.ts'
import {observationWorld,type FieldStage} from '../core/field-observation.ts'
import {fieldLandmark} from '../core/field-landmarks.ts'
import {fieldAddress,seasonSampler,observedLight,type FieldObservation} from '../core/field-weather.ts'
import {DAYS_PER_YEAR} from '../core/balance.ts'
import {potentialFlora,floraGuilds} from '../core/potential-flora.ts'
import {groundWindowCache} from './field-ground-cache.ts'
import {makeFieldPlants} from './field-plants.ts'
import {fieldRenderer,fieldSun,type FieldFrame} from './field-light.ts'
import {h} from './pixels.ts'
import css from './field-view.css?inline'

// 수면에서 굴절된 시선과 강바닥에서 수관까지 거슬러 간 광선의 화면 밖 표본을 포함한다.
const W=320,H=232,bleed=15,stride=48
const bw=W+stride+bleed*2,bh=H+stride+bleed*2
type Scene=ReturnType<typeof fieldRenderer>
export function fieldView(stage?:FieldStage){
  if(!document.getElementById('field-style')){
    const style=h('style');style.id='field-style';style.textContent=css;document.head.append(style)
  }
  const root=h('section','field-view'),heading=h('div','field-heading'),title=h('h2','','생태 근경'),position=h('output')
  heading.append(title,position)
  const panel=h('div','field-layout'),canvas=h('canvas','field-scene'),side=h('div','field-controls')
  canvas.width=W;canvas.height=H;canvas.tabIndex=0;canvas.setAttribute('aria-label','근경 지도. 드래그하거나 방향키로 이동합니다.')
  const ctx=canvas.getContext('2d')!;ctx.imageSmoothingEnabled=false
  const select=h('select'),selectLabel=h('label','','관측 지점');selectLabel.append(select)
  const inset=h('canvas','field-mini');inset.tabIndex=0;inset.setAttribute('aria-label','행성 전도. 클릭하면 해당 좌표로 이동합니다. 방향키로 근경을 이동할 수 있습니다.')
  const leg=h('p','field-note')
  const hint=h('p','field-note','장면을 끌거나 방향키로 이동합니다. 전도를 누르면 먼 지역으로 이동합니다.')
  const sliders=h('div','field-sliders')
  function slider(label:string,initial:number,max:number,unit:string){
    const box=h('label'),head=h('span'),val=h('output'),input=h('input')
    input.type='range';input.min='0';input.max=String(max);input.value=String(initial);input.setAttribute('aria-label',label)
    val.value=initial+unit;head.append(label,val);box.append(head,input);sliders.append(box)
    return {input,val,unit}
  }
  const angle=slider('빛 방향',20,360,'°'),power=slider('직사광',78,120,'%')
  const sky=slider('하늘 간접광',100,100,'%'),season=slider('계절 비교일',91,DAYS_PER_YEAR,'일')
  season.input.min='1'
  const mode=h('label'),follow=h('input'),reading=h('p','field-note')
  follow.type='checkbox';follow.checked=true;mode.append(follow,' 행성의 관측 시각 따르기');mode.hidden=true
  const motions=h('div','field-motions')
  function motion(label:string){
    const wrap=h('label'),input=h('input');input.type='checkbox';input.checked=true
    wrap.append(input,label);motions.append(wrap);return input
  }
  const waves=motion('물결 움직임'),wind=motion('잎바람')
  const pause=h('button','text-btn','움직임 멈춤');pause.type='button'
  const status=h('p','field-note');status.setAttribute('role','status')
  side.append(selectLabel,inset,leg,mode,reading,sliders,motions,pause,hint,status);panel.append(canvas,side);root.append(heading,panel)
  let atlas:ContinentalAtlas|undefined,world:ReturnType<typeof fieldWorld>|undefined,normal:typeof world,home:{x:number;y:number}|undefined
  let cx=0,cy=0,active=true,visible=true,playing=!matchMedia('(prefers-reduced-motion: reduce)').matches
  type Tile={scene:Scene;ox:number;oy:number;frame?:ReturnType<Scene['render']>;area?:FieldFrame}
  let waterTime=0,windTime=0,last=0,tick=0,request=0,epoch=0,pending='',currentKey='',mapBase:ImageData|undefined
  let current:Tile[]=[]
  let observation:FieldObservation|undefined
  const cache=new Map<string,Tile>()
  const groundWindow=groundWindowCache()
  function refreshPause(){pause.textContent=playing?'움직임 멈춤':'움직임 재생';pause.setAttribute('aria-pressed',String(!playing))}
  refreshPause()
  function live(){return follow.checked?observation:undefined}
  function lamp(){
    const at=live()
    if(at&&world&&atlas){
      const p=fieldCoordinate(cx,cy,world.width,world.height),geo=fieldAddress(p.x,p.y,world.width,world.height,atlas)
      return observedLight(at,geo.lon,geo.lat,geo.cell)
    }
    return {...fieldSun(+angle.input.value,+power.input.value/100),ambient:+sky.input.value/100}
  }
  function paint(advance=true){
    if(!current.length||!world)return
    const strips=fieldStrips(cx,cy,W,H,world.width,world.height)
    for(const strip of strips){
      const tile=current.find(v=>world!.wrapX(strip.x-v.ox)+W<=bw&&strip.y>=v.oy&&strip.y+strip.rows<=v.oy+bh)
      if(!tile)return
      const left=world.wrapX(strip.x-tile.ox),top=strip.y-tile.oy
      const area=tile.area
      if(advance||!tile.frame||!area||area.x!==left||area.y!==top||area.height!==strip.rows){
        tile.area={x:left,y:top,width:W,height:strip.rows}
        tile.frame=tile.scene.render(waterTime,windTime,tile.area)
      }
      ctx.save()
      if(strip.flip){ctx.translate(0,strip.dy+strip.rows);ctx.scale(1,-1)}else ctx.translate(0,strip.dy)
      ctx.drawImage(tile.frame,left,top,W,strip.rows,0,0,W,strip.rows);ctx.restore()
    }
    canvas.dataset.renderX=canvas.dataset.x;canvas.dataset.renderY=canvas.dataset.y
  }
  function animate(now:number){
    tick=0
    if(!active||!visible||document.hidden)return
    if(playing&&(!last||now-last>=37)){
      const dt=last?Math.min(.15,(now-last)/1000):0;last=now
      if(waves.checked)waterTime+=dt
      if(wind.checked)windTime+=dt
      if(waves.checked||wind.checked)paint()
    }
    if(playing)tick=requestAnimationFrame(animate)
  }
  function clock(){cancelAnimationFrame(tick);tick=0;last=0;if(active&&visible&&!document.hidden&&playing)tick=requestAnimationFrame(animate)}
  const watcher=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;clock()})
  watcher.observe(canvas)
  document.addEventListener('visibilitychange',clock)
  function overlay(){
    if(!atlas||!world||!mapBase)return
    const p=fieldCoordinate(cx,cy,world.width,world.height)
    const g=inset.getContext('2d')!,x=Math.floor(p.x/world.width*inset.width),y=Math.floor(p.y/world.height*inset.height)
    g.putImageData(mapBase,0,0);g.strokeStyle='#25291f';g.strokeRect(x-3.5,y-3.5,7,7);g.strokeStyle='#f7dc94';g.strokeRect(x-2.5,y-2.5,5,5)
    const coord=(v:number,a:string,b:string)=>Math.abs(v).toFixed(3)+'°'+(v<0?b:a)
    position.value=coord(90-p.y/world.height*180,'N','S')+' · '+coord(p.x/world.width*360-180,'E','W')
    const point=world.sample(p.x,p.y)
    leg.textContent=[...point.biomeBlend.filter(v=>v.weight>.12).slice(0,2).map(v=>fieldNames[v.env]),
      point.water==='dry'?'해발 '+Math.round(point.elevation)+' m':point.water==='stream'?'하천':point.water==='sea'?'바다':'호수'].join(' · ')
    canvas.dataset.x=String(p.x);canvas.dataset.y=String(p.y)
    const at=live()
    if(at){
      const light=lamp(),minutes=Math.floor(at.hour*60+.00001)
      reading.textContent=at.frame.day+'일 '+Math.floor(minutes/60)+'시 '+String(minutes%60).padStart(2,'0')+'분 · 태양 고도 '+
        Math.round(Math.asin(Math.max(-1,Math.min(1,light.y)))*180/Math.PI)+'° · 직사광 '+Math.round(100*light.power)+'%'+
        (point.water==='dry'?'':' · 수심 '+point.site.depthM.toFixed(2)+' m · 염분 '+(point.salinity??0).toFixed(2)+' g/kg · 일 마감 부유토사 '+Math.round(100*(point.turbidity??0))+'%')
    }else reading.textContent='수동 비교 · 북반구 춘분을 1일로 한 계절'
  }
  function settle(){
    if(!atlas||!world||!active)return
    const worldNow=world,reference=normal!
    const targets=fieldStrips(cx,cy,W,H,world.width,world.height).map(s=>worldNow.windowAt(Math.floor(s.x/stride)*stride-bleed+Math.floor(bw/2),
      Math.floor(s.y/stride)*stride-bleed+Math.floor(bh/2),bw,bh))
    const keys=targets.map(t=>t.originX+','+t.originY),key=keys.join('|')
    if(key===currentKey){pending='';epoch++;canvas.dataset.ready='true';status.textContent=''
      if(live()){for(const tile of current)tile.scene.relight(lamp());paint()}else paint(false)
      return
    }
    if(key===pending)return
    const stamp=++epoch;pending=key;canvas.dataset.ready='false'
    const commit=(tiles:Tile[])=>{
      if(epoch!==stamp||!active)return
      pending='';current=tiles;currentKey=key
      for(const t of tiles)t.scene.relight(lamp())
      paint();canvas.dataset.ready='true';status.textContent='';clock()
    }
    if(keys.every(k=>cache.has(k))){commit(keys.map(k=>cache.get(k)!));return}
    status.textContent='주변 지형을 불러오는 중'
    void (async()=>{
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
      if(epoch!==stamp||!active)return
      const ready:Tile[]=[]
      for(const [i,target] of targets.entries()){
        let tile=cache.get(keys[i])
        if(!tile){
          const placement=reference===worldNow?target:{...target,sample:reference.sample}
          const at=live()
          target.seasonAt=seasonSampler(atlas!,placement,at?.frame.day??+season.input.value,at?.frame)
          placement.seasonAt=target.seasonAt
          const ground=groundWindow(target,bw,bh)
          const plants=await makeFieldPlants(target,ground,bw,bh,placement)
          if(epoch!==stamp||!active)return
          tile={scene:fieldRenderer(target,ground,plants,bw,bh),ox:target.originX,oy:target.originY}
          if(cache.size>=4)cache.delete(cache.keys().next().value!)
          cache.set(keys[i],tile)
        }
        ready.push(tile)
      }
      commit(ready)
    })().catch((error:unknown)=>{
      if(stamp===epoch){pending='';status.textContent='근경을 불러오지 못했습니다. 이동하면 다시 시도합니다.';console.error(error)}
    })
  }
  function go(x:number,y:number,manual=true){
    if(!world)return
    cx=world.wrapX(Math.round(x));cy=((Math.round(y)%(2*world.height))+2*world.height)%(2*world.height)
    if(manual)select.value='current'
    canvas.dataset.ready='false'
    overlay();paint(false);cancelAnimationFrame(request);request=requestAnimationFrame(settle)
  }
  function goCell(i:number){if(atlas)go((i%atlas.width+.5)*FIELD_CELL,(Math.floor(i/atlas.width)+.5)*FIELD_CELL,false)}
  select.onchange=()=>{
    if(!home||!atlas)return
    const value=select.value
    if(value==='home')go(home.x,home.y,false)
    else if(value!=='current'){
      const p=fieldLandmark(atlas,Number(value));go(p.x,p.y,false)
    }
  }
  let drag:{id:number;px:number;py:number;x:number;y:number}|undefined
  canvas.onpointerdown=e=>{if(e.button!==0)return;canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,px:e.clientX,py:e.clientY,x:cx,y:cy}}
  canvas.onpointermove=e=>{if(drag?.id===e.pointerId){const rect=canvas.getBoundingClientRect();go(drag.x-(e.clientX-drag.px)*W/rect.width,drag.y-(e.clientY-drag.py)*H/rect.height)}}
  canvas.onpointercancel=canvas.onpointerup=()=>{drag=undefined}
  function key(e:KeyboardEvent){
    const dirs:Record<string,number[]>={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}
    const dir=dirs[e.key];if(!dir)return;e.preventDefault();e.stopPropagation()
    go(cx+dir[0]*(e.shiftKey?96:16),cy+dir[1]*(e.shiftKey?96:16))
  }
  canvas.onkeydown=inset.onkeydown=key
  inset.onclick=e=>{if(world){const r=inset.getBoundingClientRect();go((e.clientX-r.left)/r.width*world.width,(e.clientY-r.top)/r.height*world.height)}}
  pause.onclick=()=>{playing=!playing;refreshPause();clock()}
  for(const s of [angle,power,sky])s.input.oninput=()=>{s.val.value=s.input.value+s.unit;for(const t of current)t.scene.relight(lamp());paint()}
  function resetTiles(){epoch++;pending=currentKey='';cache.clear();current=[];canvas.dataset.ready='false'}
  function resetWorld(){
    if(!atlas||!normal)return
    resetTiles()
    const at=live()
    world=at?fieldWorld(at.atlas,{observation:at}):stage?observationWorld(atlas,stage).observed:normal
    if(active)go(cx,cy,false)
  }
  function controls(){
    mode.hidden=!observation
    for(const s of [angle,power,sky,season])s.input.disabled=!!live()
  }
  function setObservation(at?:FieldObservation,activate=false){
    const toggled=activate&&!follow.checked
    if(activate)follow.checked=true
    if(!toggled&&observation?.frame===at?.frame&&observation?.hour===at?.hour&&observation?.atlas===at?.atlas)return
    observation=at;controls()
    if(follow.checked)resetWorld()
  }
  follow.onchange=()=>{controls();resetWorld()}
  season.input.oninput=()=>{season.val.value=season.input.value+season.unit;resetTiles();if(active)go(cx,cy,false)}
  function open(a:ContinentalAtlas,i?:number,point?:{x:number;y:number}){
    const changed=atlas!==a
    if(changed){
      resetTiles();atlas=a
      const initial=observationWorld(a,stage),at=live()
      normal=initial.normal;world=at?fieldWorld(at.atlas,{observation:at}):initial.observed
      home=woodlandReach(a);const flora=potentialFlora(a)
      select.replaceChildren(new Option('현재 위치','current'),new Option('숲과 여울','home'))
      for(const [index,g] of floraGuilds.entries())if(flora.bestSites[index]>=0)select.add(new Option(g.name,String(index)))
      inset.width=a.width;inset.height=a.height;const g=inset.getContext('2d')!
      mapBase=g.createImageData(a.width,a.height)
      for(let n=0;n<a.water.length;n++){
        for(let k=0;k<3;k++)mapBase.data[n*4+k]=a.marine[n]?[59,99,105][k]:flora.colors[n*3+k]
        mapBase.data[n*4+3]=255
      }
    }
    active=true
    if(point){select.value='current';go(point.x,point.y,false)}
    else if(i!==undefined){select.value='current';goCell(i)}
    else if(changed||!current.length){select.value='home';go(home!.x,home!.y,false)}
    else{settle();clock()}
  }
  function close(){active=false;epoch++;pending='';cancelAnimationFrame(request);clock()}
  return {root,open,close,setObservation,followsClock:()=>!!live(),loading:()=>canvas.dataset.ready==='false'}
}
