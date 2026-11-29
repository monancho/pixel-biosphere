import type { Frame,ObservatoryAPI } from '../bridge.ts'
import { rockGroups,wrapX } from '../core/tectonics.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { button,h } from './pixels.ts'
import { climateAt,drawContinent,lithColors,mapNames,watershedAt,type MapMode } from './continent-map.ts'
import { cellAngles,mod,rowWeights,TAU } from '../core/sphere.ts'
import { drawGlobe,globeBufferWidth,initialGlobeCamera,pickGlobe,type GlobeCamera } from './globe.ts'
import { globeDetail,globeTexture } from './globe-surface.ts'
import { riverRegion } from './river-region.ts'
import { environmentView } from './environment.ts'
import { fieldView } from './field-view.ts'
import type { FieldObservation } from '../core/field-weather.ts'
import { atlasKey } from '../core/continental.ts'

const nfmt=(v:number,d=0)=>v.toLocaleString('ko-KR',{maximumFractionDigits:d})
const percentField=(ratio:number)=>String(Number((ratio*100).toFixed(8)))
function coord(i:number,a:ContinentalAtlas){
  const lat=90-(Math.floor(i/a.width)+.5)*180/a.height,lon=(i%a.width+.5)*360/a.width-180
  return Math.abs(lat).toFixed(1)+'°'+(lat>=0?'N':'S')+'  '+Math.abs(lon).toFixed(1)+'°'+(lon>=0?'E':'W')
}
const reasons=['오래 유지된 지각이 우세합니다.','낮은 고도와 침강 이력으로 퇴적층이 두꺼워졌습니다.','판의 수렴으로 융기 이력이 누적된 지대입니다.','판의 발산 또는 해양 지각의 수렴으로 화산 활동 이력이 누적됐습니다.']
export function formationViewer(root:HTMLElement,api:ObservatoryAPI,observeCell:(cell:number)=>void){
  const dialog=h('dialog','formation-dialog'),shell=h('div','formation-shell');dialog.setAttribute('aria-labelledby','formation-heading')
  const heading=h('h2','','대륙의 형성');heading.id='formation-heading'
  const head=h('header','formation-head'),seedInfo=h('p','formation-meta'),back=button('생태 관측 시작','primary-btn')
  const headingBlock=h('div');headingBlock.append(heading,seedInfo);head.append(headingBlock,back)
  const bar=h('div','formation-bar'),modeButtons=h('div','formation-tabs'),timeTab=button('행성 형성','text-btn'),mapsTab=button('완성된 대륙','text-btn')
  const regionTab=button('지역 지형','text-btn')
  const envTab=button('대기·물 순환','text-btn')
  modeButtons.append(timeTab,mapsTab,envTab,regionTab)
  const seedForm=h('form','formation-seed'),seed=h('input'),make=h('button','text-btn','행성 생성')
  const oceanInput=h('input'),oceanLabel=h('label')
  oceanInput.type='number';oceanInput.min='10';oceanInput.max='90';oceanInput.step='any';oceanInput.required=true
  oceanInput.setAttribute('aria-label','바다 비율 (%)');oceanLabel.append(document.createTextNode('바다 % '),oceanInput)
  seed.setAttribute('aria-label','새 행성 시드');seed.maxLength=128;seed.required=true;make.type='submit';seedForm.append(seed,oceanLabel,make);bar.append(modeButtons,seedForm)
  const tools=h('div','formation-tools'),maps=h('select'),season=h('select')
  for(const [v,t] of Object.entries(mapNames))maps.add(new Option(t,v))
  for(const [v,t] of [['year','연평균'],['north','북반구 여름'],['south','북반구 겨울']])season.add(new Option(t,v))
  maps.setAttribute('aria-label','대륙 관측층');season.setAttribute('aria-label','기후 계절')
  const borders=h('input');borders.type='checkbox';borders.checked=true
  const bLabel=h('label');bLabel.append(borders,document.createTextNode(' 판 경계·이동 방향'))
  const zoomBtn=button('지점 확대','text-btn')
  const globeButton=button('행성 구면','text-btn'),flatButton=button('평면 지도','text-btn')
  const projection=h('div','formation-tabs');projection.setAttribute('aria-label','지도 투영');projection.append(globeButton,flatButton)
  tools.append(projection,maps,season,bLabel,zoomBtn)
  const layout=h('div','formation-layout'),left=h('div','formation-main'),figure=h('figure','formation-scene')
  const map=h('canvas','formation-map');map.tabIndex=0;map.setAttribute('aria-label','대륙 지도. 클릭 또는 방향키로 지점을 선택합니다.')
  const label=h('figcaption');figure.append(map,label)
  const legend=h('p','formation-legend')
  const help=h('p','formation-legend globe-help','드래그로 회전 · 누르면 지점 관찰')
  const timeline=h('div','formation-time'),play=button('형성 재생','text-btn'),scrub=h('input'),timeLabel=h('output')
  scrub.type='range';scrub.min='0';scrub.max='8';scrub.step='1';scrub.setAttribute('aria-label','판 형성 시점');timeline.append(play,scrub,timeLabel)
  const previews=h('div','formation-previews')
  const mini=[0,4,8].map((s,k)=>{const b=button('','formation-preview'),c=h('canvas');b.append(c,h('span','',['초기 지각','중간 지형','최종 대륙'][k]));b.onclick=()=>{stop();step=s;draw()};previews.append(b);return c})
  left.append(figure,help,legend,timeline,previews)
  const side=h('aside','formation-side'),point=h('p','formation-meta'),stats=h('dl'),reason=h('p','formation-reason'),shortcuts=h('div','formation-shortcuts')
  const localView=button('이 지점 생태 보기','text-btn')
  side.append(h('h3','','지점 관찰'),point,stats,reason,shortcuts,localView)
  const walkDialog=h('dialog','formation-dialog'),walkPanel=h('div','formation-shell'),returnToRegion=button('지역 지도로 돌아가기','text-btn')
  walkDialog.setAttribute('aria-label','선택한 도트의 생태 근경')
  walkPanel.append(returnToRegion);walkDialog.append(walkPanel);dialog.append(walkDialog)
  let walk:ReturnType<typeof fieldView>|undefined
  function openWalk(point:{x:number;y:number},observation?:FieldObservation){
    if(!data)return
    if(!walk){walk=fieldView();walkPanel.append(walk.root)}
    walk.setObservation(observation,true)
    walkDialog.showModal();walk.open(data,undefined,point)
  }
  returnToRegion.onclick=()=>walkDialog.close()
  walkDialog.onclose=()=>walk?.close()
  const region=riverRegion(i=>{focus=i;basin=null},()=>{
    maps.value='rivers';if(globe)center(focus);changeTab(false)
  },()=>{dialog.close();observeCell(focus)},openWalk)
  layout.append(left,side);shell.append(head,bar,tools,layout,region.root);dialog.append(shell);root.append(dialog)
  const launcher=button('행성 형성·대륙 지도','text-btn');launcher.disabled=true
  // 상태에 맞춰 바뀌는 버튼은 보이는 텍스트를 접근성 이름으로 사용한다.
  for(const b of [back,play,zoomBtn]){b.removeAttribute('aria-label');b.removeAttribute('title')}
  let data:ContinentalAtlas|null=null,frame:Frame|null=null,step=8,focus=0,zoom=1,formation=true,resume=false,clock=0
  let geoView={left:0,top:0},basin:Uint8Array|null=null,places:Record<string,number>={}
  let globe=false,camera:GlobeCamera={lon:0,lat:0},texture:ImageData|null=null,textureKey=''
  let detail:ReturnType<typeof globeDetail>|null=null
  const textureCanvas=h('canvas'),miniTextures:ImageData[]=[]
  const env=environmentView(a=>{
    detail??=globeDetail(a)
    const normals=new Int8Array(detail.width*detail.height*2)
    const waterKind=new Uint8Array(detail.width*detail.height)
    const heightM=a.settings.terrainVersion===10?new Int16Array(waterKind.length):undefined
    return {color:globeTexture(a,detail,8,'relief','year',false,null,textureCanvas,normals,waterKind,heightM),normals,waterKind,heightM}
  },i=>{dialog.close();observeCell(i)},openWalk)
  envTab.onclick=()=>{stop();region.root.hidden=true;shell.append(env.root);env.open();draw()}
  const extract=()=>textureCanvas.getContext('2d')!.getImageData(0,0,textureCanvas.width,textureCanvas.height)
  function center(i:number){if(data)camera=cellAngles(i,data.width,data.height)}
  function paintGlobe(interactive=false){
    if(!globe||!data||!texture||!dialog.open||!region.root.hidden||!env.root.hidden)return
    const stepData=data.steps[formation?step:8]
    drawGlobe(map,texture,camera,zoom,focus,borders.checked?stepData.plates:[],false,data.width,data.height,interactive)
  }
  function paintMinis(){
    if(!data)return
    for(let j=0;j<3;j++){
      if(globe)drawGlobe(mini[j],miniTextures[j],camera,1,-1,[],true)
      else drawContinent(data,mini[j],j*4,'relief','year',false,-1,1,null)
    }
  }
  function selectProjection(spherical:boolean){
    globe=spherical;zoom=1;center(focus);draw();paintMinis()
  }
  globeButton.onclick=()=>selectProjection(true);flatButton.onclick=()=>selectProjection(false)
  function stop(){clearInterval(clock);clock=0;play.textContent='형성 재생'}
  function pick(i:number){focus=i;basin=null;draw()}
  function open(auto=false){
    if(!data||!frame)return
    resume=auto||!frame.paused;api.setPaused(true);back.textContent=resume?'생태 관측 시작':'관측소로 돌아가기'
    if(!dialog.open)dialog.showModal()
    draw()
  }
  function draw(){
    if(!dialog.open||!data||!frame)return
    const environment=!env.root.hidden
    envTab.setAttribute('aria-pressed',String(environment))
    if(environment){
      layout.hidden=tools.hidden=true
      for(const b of [timeTab,mapsTab,regionTab])b.setAttribute('aria-pressed','false')
      return
    }
    const local=!region.root.hidden
    regionTab.setAttribute('aria-pressed',String(local));layout.hidden=tools.hidden=local
    if(local){timeTab.setAttribute('aria-pressed','false');mapsTab.setAttribute('aria-pressed','false');return}
    const a=data,i=focus,k=formation?step:8,mode=formation?'relief':maps.value as MapMode,f=a.steps[k]
    const climate=climateAt(a,i,season.value),climateLayer=mode==='rain'||mode==='temperature'
    maps.hidden=formation;season.hidden=!climateLayer;timeline.hidden=previews.hidden=!formation
    timeTab.setAttribute('aria-pressed',String(formation));mapsTab.setAttribute('aria-pressed',String(!formation))
    if(mode==='rivers'&&!basin)basin=watershedAt(a,i)
    projection.hidden=(frame.world.settings.terrainVersion??0)<4
    globeButton.setAttribute('aria-pressed',String(globe));flatButton.setAttribute('aria-pressed',String(!globe))
    map.classList.toggle('is-globe',globe);help.hidden=!globe
    if(globe){
      const key=[k,mode,season.value,borders.checked,mode==='rivers'?focus:-1].join('/')
      if(key!==textureKey||!texture){
        detail??=globeDetail(a)
        texture=globeTexture(a,detail,k,mode,season.value,borders.checked,basin,textureCanvas);textureKey=key
      }
      paintGlobe()
    }else geoView=drawContinent(a,map,k,mode,season.value,borders.checked,i,zoom,basin)
    label.textContent=formation?'형성 '+(k+1)+' / 9':mapNames[mode];timeLabel.textContent=(k+1)+' / 9';scrub.value=String(step)
    zoomBtn.textContent=zoom===1?'지점 확대':'세계 전체'
    for(const [j,b] of Array.from(previews.children).entries())b.setAttribute('aria-pressed',String(j*4===step))
    legend.replaceChildren()
    if(mode==='geology'){
      for(let j=0;j<4;j++){const tag=h('span','formation-rock',rockGroups[j]);tag.style.setProperty('--sw',lithColors[j]);legend.append(tag)}
    }else legend.textContent=mode==='rivers'?'연두색은 선택 지점의 상류 유역, 노란색은 최종 출구까지의 경로입니다.':mode==='temperature'?'낮은 기온  파랑 → 연두 → 주황  높은 기온':''
    if(mode==='rain')legend.textContent='적은 강수  황토 → 연두 → 청록  많은 강수'
    if(mode==='relief')legend.textContent=k===a.steps.length-1&&a.spherical?'청록색 물길은 주요 하천입니다. 지역 지형을 열면 지류와 강둑을 확대해 볼 수 있습니다.':'깊은 바다 · 연안 · 저지 · 산지  /  밝은 사각형은 선택 지점입니다.'
    point.textContent=coord(i,a)
    const geo=(!formation||k===8),details: [string,string][]=[
      ['판',String(f.owner[i]+1)+'번'],['상대 고도',nfmt(f.elevation[i],3)],['초기 대비',nfmt(f.elevation[i]-a.steps[0].elevation[i],3)]]
    if(geo)details.push(['해안 거리',nfmt(a.coast[i])+'칸'],['대표 암석군',['화강암질','퇴적암','변성암','화산암'][a.province[i]]],
      ['퇴적층 / 화산층',nfmt(a.sediment[i],2)+' / '+nfmt(a.lava[i],2)],['기온',nfmt(climateLayer?climate.temperature:a.temperature[i],1)+' °C'],
      ['강수 지수',nfmt(climateLayer?climate.rain:a.rain[i],2)],['상류 유입량',nfmt(Math.max(0,a.runoff[i]-a.local[i]),2)],
      ['바로 아래 칸',a.downstream[i]<0?'종착점':coord(a.downstream[i],a)],['유역 출구',(a.closed[a.outlet[i]]?'닫힌 호수':'바다')+' · '+coord(a.outlet[i],a)])
    if(mode==='geology')details.push(['누적 융기 / 침강',nfmt(a.uplift[i],2)+' / '+nfmt(a.subsidence[i],2)],['화산 활동 이력',nfmt(a.volcanic[i],2)])
    if(mode==='rivers'&&a.rivers.active[i])details.push(['물줄기 / 하천 차수',(a.rivers.stem[i]+1)+'번 / '+a.rivers.rank[i]+'차'])
    stats.replaceChildren(...details.map(([key,value])=>{const r=h('div');r.append(h('dt','',key),h('dd','',value));return r}))
    reason.textContent=geo?rockGroups[a.province[i]]+' · '+reasons[a.province[i]]:'같은 좌표를 고정한 상태에서 판 경계와 상대 고도의 변화를 비교합니다.'
  }
  function changeTab(isTime:boolean){stop();env.hide();region.root.hidden=true;formation=isTime;borders.checked=isTime;draw()}
  function openRegion(){stop();env.hide();region.open(focus);draw()}
  regionTab.onclick=()=>{if(env.root.hidden)openRegion();else env.openRegion()}
  launcher.onclick=()=>open();back.onclick=()=>dialog.close()
  localView.onclick=()=>{dialog.close();observeCell(focus)}
  dialog.addEventListener('close',()=>{stop();env.hide();if(resume&&frame)api.setPaused(false);resume=false})
  timeTab.onclick=()=>changeTab(true);mapsTab.onclick=()=>changeTab(false);maps.onchange=season.onchange=borders.onchange=draw
  scrub.oninput=()=>{stop();step=Number(scrub.value);draw()}
  play.onclick=()=>{if(clock){stop();return}if(step===8)step=0;play.textContent='일시정지';draw();clock=window.setInterval(()=>{step++;draw();if(step===8)stop()},700)}
  zoomBtn.onclick=()=>{zoom=zoom===1?3:1;if(globe&&zoom>1)center(focus);draw();if(globe)paintMinis()}
  seedForm.onsubmit=e=>{e.preventDefault();if(!seed.value.trim()||!frame||!seedForm.reportValidity())return
    const savedRatio=frame.world.settings.seaRatio
    const ratio=oceanInput.value===percentField(savedRatio)?savedRatio:oceanInput.valueAsNumber/100
    stop();api.reset({...frame.world.settings,seed:seed.value.trim(),seaRatio:ratio,neighborRule:2,terrainVersion:frame.world.settings.terrainVersion??10});seedInfo.textContent='요청한 행성을 생성하고 있습니다…'}
  map.onclick=e=>{if(!data||globe)return;const r=map.getBoundingClientRect(),a=data
    const x=wrapX(geoView.left+Math.floor((e.clientX-r.left)/r.width*a.width/zoom),a.width)
    const y=Math.min(a.height-1,geoView.top+Math.floor((e.clientY-r.top)/r.height*a.height/zoom));pick(y*a.width+x)}
  let drag:{id:number;x:number;y:number;origin:GlobeCamera;moved:boolean}|null=null,paintRequest=0
  map.onpointerdown=e=>{
    if(!globe||drag||e.button!==0)return
    map.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,origin:{...camera},moved:false}
  }
  map.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y
    if(!drag.moved&&Math.hypot(dx,dy)<4)return
    drag.moved=true
    const rate=2.8/(map.getBoundingClientRect().height*(zoom===1?1:2.55))
    camera={lon:mod(drag.origin.lon-dx*rate+Math.PI,TAU)-Math.PI,lat:Math.max(-Math.PI/2,Math.min(Math.PI/2,drag.origin.lat+dy*rate))}
    if(!paintRequest)paintRequest=requestAnimationFrame(()=>{paintRequest=0;paintGlobe(!!drag?.moved)})
  }
  map.onpointercancel=()=>{drag=null;paintGlobe()}
  map.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId||!data)return
    const moved=drag.moved;drag=null;map.releasePointerCapture(e.pointerId)
    if(moved){paintGlobe();paintMinis();return}
    const box=map.getBoundingClientRect(),a=data
    const i=pickGlobe((e.clientX-box.left)*map.width/box.width,(e.clientY-box.top)*map.height/box.height,map.width,map.height,zoom,camera,a.width,a.height)
    if(i>=0)pick(i)
  }
  map.onkeydown=e=>{if(!data)return;const offsets:Record<string,number[]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}
    const d=offsets[e.key];if(!d)return;e.preventDefault();e.stopPropagation()
    const {width:w,height:h}=data,y=Math.floor(focus/w)+d[1]
    const polar=(frame?.world.settings.terrainVersion??0)>=4&&(y<0||y>=h)
    const next=Math.max(0,Math.min(h-1,y))*w+wrapX(focus%w+d[0]+(polar?Math.round(w/2):0),w)
    if(globe)center(next)
    pick(next);if(globe)paintMinis()}
  function resizeGlobe(){
    if(globe&&dialog.open&&region.root.hidden&&!drag&&map.clientWidth&&map.width!==globeBufferWidth(map.clientWidth,window.devicePixelRatio))paintGlobe()
  }
  new ResizeObserver(resizeGlobe).observe(figure)
  window.addEventListener('resize',resizeGlobe)
  function update(f:Frame){
    frame=f;const next=api.formation.atlas
    if(data===next)return
    if(walkDialog.open)walkDialog.close()
    stop();data=next;launcher.disabled=!data;basin=null;texture=null;textureKey='';detail=null;drag=null;region.root.hidden=true;region.setAtlas(next)
    env.setAtlas(next,atlasKey(f.world.settings),api.formation.observationDay,api.formation.observationRule);envTab.hidden=!next?.spherical
    if(!data){resume=false;dialog.close();return}
    const a=data;places={}
    let ridge=-Infinity,basinMax=-Infinity,longest=-1,riverLength=-1
    const depth=new Int32Array(a.water.length),feedsRiver=new Uint8Array(a.water.length)
    for(let j=a.order.length-1;j>=0;j--){
      const i=a.order[j],out=a.downstream[i];depth[i]=out<0?0:depth[out]+1
      feedsRiver[i]=a.water[i]===3?1:out<0?0:feedsRiver[out]
      if(a.water[i]===1)continue
      if(a.uplift[i]>ridge){ridge=a.uplift[i];places['충돌대']=i}
      if(a.sediment[i]>basinMax){basinMax=a.sediment[i];places['퇴적분지']=i}
      if(feedsRiver[i]&&depth[i]>riverLength){riverLength=depth[i];places['강 상류']=i}
      if(depth[i]>longest){longest=depth[i];places['물길 상류']=i}
      if(a.closed[i])places['닫힌 호수']=i
    }
    if(riverLength>=0)delete places['물길 상류']
    if(a.rivers.example>=0)places['합류점']=a.rivers.example
    shortcuts.replaceChildren(...Object.entries(places).map(([name,i])=>{const b=button(name,'text-btn');b.onclick=()=>{
      if(name==='강 상류'||name==='물길 상류'||name==='닫힌 호수'||name==='합류점'){formation=false;maps.value='rivers';borders.checked=false}
      if(name==='퇴적분지'){formation=false;maps.value='geology';borders.checked=false}
      if(name==='충돌대'){formation=true;borders.checked=true}
      stop();if(globe)center(i);pick(i);if(globe)paintMinis()
      if(name==='합류점')openRegion()
    };return b}))
    step=8;zoom=1;focus=places['충돌대']??0;formation=true;borders.checked=true;maps.value='relief';season.value='year'
    globe=(f.world.settings.terrainVersion??0)>=4;center(focus);seed.value=f.world.settings.seed
    oceanInput.value=percentField(f.world.settings.seaRatio)
    const weights=rowWeights(a.height);let area=0
    for(let i=0;i<a.marine.length;i++)if(a.marine[i])area+=globe?weights[Math.floor(i/a.width)]:1
    const seaPercent=100*area/a.marine.length
    if(globe)camera=initialGlobeCamera(a.marine,a.width,a.height,focus,seaPercent/100)
    seedInfo.textContent='시드 '+seed.value+' · '+a.width+' × '+a.height+'칸 · 바다 '+nfmt(seaPercent,1)+'% · 육지·내수면 '+nfmt(100-seaPercent,1)+'%'
    miniTextures.length=0
    if(globe)for(let j=0;j<3;j++){drawContinent(a,textureCanvas,j*4,'relief','year',false,-1,1,null);miniTextures.push(extract())}
    paintMinis()
    if(api.formation.open){open(true);if(a.orbital)envTab.click()}else if(dialog.open){resume=false;draw()}
  }
  function openRegionAt(i:number){if(!data||i<0||i>=data.water.length)return;focus=i;basin=null;open();openRegion()}
  return {launcher,update,openRegionAt,opened:()=>dialog.open}
}
