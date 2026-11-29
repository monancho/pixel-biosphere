import { lithologies } from '../core/geologic-history.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { nextRiverNode } from '../core/rivers.ts'
import { channelAnchor,DETAIL,nearestImage,regionCell,regionPatch } from '../core/region.ts'
import { cellAngles,mod } from '../core/sphere.ts'
import { FIELD_CELL } from '../core/field-world.ts'
import { fieldCoordinate } from '../core/field-camera.ts'
import { rockGroups } from '../core/tectonics.ts'
import { h,button } from './pixels.ts'
import { environmentAt,type EnvironmentFrame } from '../core/abiotic.ts'
import { elevationMeters,type SurfaceFields } from '../core/abiotic-terrain.ts'
import { riverWater } from '../core/river-surface.ts'
import { salinityReading } from '../core/water-reading.ts'
import { regionWeather } from './environment-material.ts'
import { paintRegionVegetation } from './region-vegetation.ts'
import { paintRegionWater } from './region-pixel-art.ts'
import { localDistanceView,polarWidth,polarHeight,polarSamples } from './polar-region.ts'

const CHUNK=DETAIL*2
type Point={x:number;y:number}
export function regionFieldPoint(a:Pick<ContinentalAtlas,'width'|'height'|'spherical'>,cursor:Point):Point{
  const width=a.width*FIELD_CELL,height=a.height*FIELD_CELL
  const row=Math.round(cursor.y*FIELD_CELL)
  const {x,y}=fieldCoordinate(Math.round(cursor.x*FIELD_CELL),a.spherical?row:Math.max(0,Math.min(height-1,row)),width,height)
  return {x,y}
}
export function riverRegion(onSelect:(i:number)=>void,onWorld:()=>void,onEcology:()=>void,onWalk:(point:Point)=>void){
  const root=h('section','river-region'),main=h('div','region-main'),side=h('aside','region-side')
  const tools=h('div','region-tools'),surface=button('지표','text-btn'),bedrock=button('지질','text-btn'),grid=h('input')
  grid.type='checkbox';const gridLabel=h('label');gridLabel.append(grid,document.createTextNode(' 지역 경계'))
  const zoom=button('지역 확대','text-btn');zoom.removeAttribute('aria-label');zoom.removeAttribute('title')
  const polarButton=button('극지 실제 거리로 보기','text-btn');polarButton.hidden=true
  tools.append(surface,bedrock,gridLabel,zoom,polarButton)
  const map=h('canvas','region-map');map.width=10*DETAIL;map.height=Math.round(6.125*DETAIL);map.tabIndex=0
  map.setAttribute('aria-label','지역 지형. 드래그로 이동하고 물길을 눌러 관찰합니다.')
  const caption=h('p','formation-legend','드래그로 이동 · 클릭이나 탭으로 지점 선택 · 방향키로 한 칸씩 이동')
  main.append(tools,map,caption)
  const title=h('h3'),coords=h('p','formation-meta'),stats=h('dl'),nav=h('div','region-nav'),upstream=h('div','region-upstream')
  const walk=button('선택한 도트에서 걷기','primary-btn')
  const world=button('행성 수계로','text-btn'),ecology=button('이 행성 칸의 생태 지도','text-btn')
  walk.onclick=()=>{if(atlas)onWalk(regionFieldPoint(atlas,cursor))}
  world.onclick=onWorld;ecology.onclick=onEcology
  const exit=h('div','region-exit');exit.append(walk,ecology,world)
  side.append(title,coords,stats,nav,upstream,exit);root.append(main,side)
  let atlas:ContinentalAtlas|null=null,focus=0,cx=0,cy=0,closer=false,geology=false
  let hour=12,clouds=true
  let cursor={x:0,y:0},selectedCell=-1
  let actualDistance=false,projection:ReturnType<typeof polarSamples>|null=null,projectionKey=''
  let weather:EnvironmentFrame|null=null,terrain:SurfaceFields|null=null
  type Tile=ReturnType<typeof regionPatch>&{canvas:HTMLCanvasElement;pixels:Uint32Array;day:number}
  const cache=new Map<string,Tile>()
  const polarCache=new Map<string,Tile>()
  const density=()=>closer?DETAIL*2:DETAIL
  function tile(x:number,y:number,d=density(),size=CHUNK):Tile{
    const a=atlas!,left=mod(x,a.width*d),top=a.spherical?mod(y,2*a.height*d):y,key=d+'/'+left+'/'+top
    const tiles=size===CHUNK?cache:polarCache,day=(weather?.day??0)+hour/24
    let entry=tiles.get(key)
    if(!entry){
      const patch=regionPatch(a,left,top,size,size,geology,d,!!terrain),canvas=h('canvas')
      if(!geology){paintRegionVegetation(a,patch);paintRegionWater(a,patch)}
      canvas.width=canvas.height=size
      entry={...patch,canvas,pixels:new Uint32Array(patch.rgba.buffer),day:NaN}
      tiles.set(key,entry)
      if(tiles.size>(size===CHUNK?48:176))tiles.delete(tiles.keys().next().value!)
    }
    if(entry.day!==day){
      const img=weather&&terrain&&!geology?regionWeather(a,terrain,weather,entry,left,top,size,d,hour,1,hour,undefined,clouds)
        :new ImageData(entry.rgba,size)
      entry.canvas.getContext('2d')!.putImageData(img,0,0)
      entry.pixels=new Uint32Array(img.data.buffer);entry.day=day
    }
    return entry
  }
  function clearTiles(){cache.clear();polarCache.clear()}
  function setAtlas(a:ContinentalAtlas|null){atlas=a;selectedCell=-1;weather=null;terrain=null;clearTiles();projection=null;actualDistance=false;drag=null;closer=geology=false;grid.checked=false}
  function setEnvironment(f:EnvironmentFrame,t:SurfaceFields,time=12,showClouds=true){
    if(clouds!==showClouds||weather!==f){
      for(const tiles of [cache,polarCache])for(const tile of tiles.values())tile.day=NaN
      clouds=showClouds
    }
    hour=time
    if(!terrain)clearTiles()
    weather=f;terrain=t
    if(!root.hidden&&atlas){draw();info()}
  }
  function bounds(){
    return {x:Math.floor(cx*density()-map.width/2),y:Math.floor(cy*density()-map.height/2)}
  }
  function draw(){
    if(!atlas||root.hidden)return
    const w=actualDistance?polarWidth:10*DETAIL,h=actualDistance?polarHeight:Math.round(6.125*DETAIL)
    if(map.width!==w||map.height!==h){map.width=w;map.height=h}
    const a=atlas,ctx=map.getContext('2d')!,b=bounds(),d=density()
    const lat=(.5-cy/a.height)*Math.PI,edgeKm=Math.PI*6371/(a.height*d)
    polarButton.hidden=!actualDistance&&((a.settings.terrainVersion??0)<9||!a.spherical||Math.abs(Math.sin(lat))<Math.sin(Math.PI/3))
    polarButton.setAttribute('aria-pressed',String(actualDistance))
    polarButton.textContent=actualDistance?'경위도 격자로 보기':'극지 실제 거리로 보기'
    polarButton.setAttribute('aria-label',polarButton.textContent);polarButton.title=polarButton.textContent
    ctx.fillStyle='#142825';ctx.fillRect(0,0,map.width,map.height);ctx.imageSmoothingEnabled=false
    if(actualDistance){
      const key=[cx,cy,d].join('/')
      if(!projection||key!==projectionKey){projection=polarSamples(a,{x:cx,y:cy},d);projectionKey=key}
      const plan=projection,stride=a.width*plan.sourceDensity,img=ctx.createImageData(w,h),dst=new Uint32Array(img.data.buffer)
      // 방위정거리 지도도 경위도 지도와 같은 식생·기상 재질 타일을 읽는다.
      const size=32
      let current:Tile|undefined
      for(let i=0;i<dst.length;i++){
        const addr=plan.address[i],px=addr%stride,py=Math.floor(addr/stride)
        const x=Math.floor(px/size)*size,y=Math.floor(py/size)*size
        if(!current||current.grid.left!==x||current.grid.top!==y)current=tile(x,y,plan.sourceDensity,size)
        dst[i]=current.pixels[(py-y)*size+px-x]
        if(grid.checked&&plan.grid[i])for(let c=0;c<3;c++)img.data[4*i+c]=(img.data[4*i+c]+225)*.5
      }
      ctx.putImageData(img,0,0)
    }
    else projection=null
    if(!actualDistance)for(let y=Math.floor(b.y/CHUNK)*CHUNK;y<b.y+map.height;y+=CHUNK){
      for(let x=Math.floor(b.x/CHUNK)*CHUNK;x<b.x+map.width;x+=CHUNK){
        const px=x-b.x,py=y-b.y
        ctx.drawImage(tile(x,y).canvas,px,py)
        if(grid.checked){
          ctx.fillStyle='#eae6ba99'
          if(y%(2*d)===0)ctx.fillRect(px,py,CHUNK,1)
          if(x%(2*d)===0)ctx.fillRect(px,py,1,CHUNK)
        }
      }
    }
    const p=nearestImage(a,cursor,{x:cx,y:cy})
    if(!actualDistance&&geology&&a.geology){
      const d=density(),cell=regionCell(a,cursor.x,cursor.y)
      const rock=lithologies[a.geology.lithology[cell]].name
      caption.textContent='점선 한 칸은 대륙 격자의 범위입니다. 이 칸의 대표 기반암은 '+rock+'입니다.'
      ctx.save();ctx.setLineDash([3,4]);ctx.strokeStyle='#f2e9c5';ctx.lineWidth=1
      ctx.strokeRect(Math.floor(p.x)*d-b.x+.5,Math.floor(p.y)*d-b.y+.5,d,d);ctx.restore()
    }else caption.textContent='드래그로 이동 · 클릭이나 탭으로 지점 선택 · 방향키로 한 칸씩 이동'
    if(actualDistance)caption.textContent='중심 기준 방위정거리 · 한 도트 '+edgeKm.toFixed(2)+' km · 드래그로 이동, 클릭이나 탭으로 지점 선택'
    else if(!polarButton.hidden)caption.textContent+=' · 중심 한 도트의 동서 거리 '+(edgeKm*Math.abs(Math.cos(lat))*2*a.height/a.width).toFixed(2)+' km, 남북 거리 '+edgeKm.toFixed(2)+' km'
    const at=projection?.view.screen(p)
    const x=Math.floor(at?map.width/2+at.x:p.x*d-b.x),y=Math.floor(at?map.height/2+at.y:p.y*d-b.y),r=actualDistance?2:4
    ctx.lineWidth=actualDistance?1:2;ctx.strokeStyle='#303d35';ctx.strokeRect(x-r,y-r,2*r,2*r)
    ctx.lineWidth=1;ctx.strokeStyle='#fff0b9';ctx.strokeRect(x-r-1,y-r-1,2*r+2,2*r+2)
    zoom.textContent=closer?'지역 축소':'지역 확대'
    surface.setAttribute('aria-pressed',String(!geology));bedrock.setAttribute('aria-pressed',String(geology))
  }
  function info(){
    const a=atlas!,i=focus,net=a.rivers,active=net.active[i],out=a.outlet[i],dest=a.downstream[i],parents:number[]=[]
    for(let j=net.first[i];j>=0;j=net.sibling[j])parents.push(j)
    parents.sort((x,y)=>a.runoff[y]-a.runoff[x]||x-y)
    const kind=a.water[i]===1?(active?'하구':'바다'):a.closed[i]?'닫힌 호수':a.water[i]===2?'호수':!active?'육지':!parents.length?'발원지':parents.length>1?'합류점':'하천'
    title.textContent='행성 수계 칸 · '+kind
    const point=regionFieldPoint(a,cursor)
    const coord=(degrees:number,p:string,m:string)=>Math.abs(degrees).toFixed(3)+'°'+(degrees>=0?p:m)
    coords.textContent='선택 도트 '+coord(90-point.y/(a.height*FIELD_CELL)*180,'N','S')+' · '+coord(point.x/(a.width*FIELD_CELL)*360-180,'E','W')
    const d=projection?.sourceDensity??density(),x=Math.floor(cursor.x*d),y=Math.floor(cursor.y*d),left=Math.floor(x/CHUNK)*CHUNK,top=Math.floor(y/CHUNK)*CHUNK
    const t=tile(left,top,d),n=(y-top)*CHUNK+x-left
    const rows=[['지역 기반암',a.geology?lithologies[a.geology.lithology[i]].name:['화강암질 기반암','퇴적암','변성암','화산암'][t.rock[n]]],['대륙 지질 구역',rockGroups[a.province[i]]],['지역 상대 고도',t.height[n].toFixed(3)]]
    if(weather?.planet?.sections&&t.bank){
      const cell=regionCell(a,cursor.x,cursor.y),v=riverWater(a,weather,hour).pixel(t,n,cell)
      const name=v.flood===2?'고립된 범람수':v.flood===1?'본류와 연결된 범람수':v.kind===0&&v.recentlyWet>0?'물이 빠진 젖은 바닥':['노출된 바닥','바다','호수','하천'][v.kind]
      rows.push(['선택 픽셀 바닥 고도',v.bed.toFixed(3)+' m'],['선택 픽셀 수심',v.depth.toFixed(3)+' m'],['선택 픽셀 표면',name])
      if(v.depth>0)rows.push(['선택 픽셀 수면 고도',v.level.toFixed(3)+' m'])
      if(!v.flood&&v.floodDepth>0)rows.push(['기존 수면에 더해진 범람수 두께',v.floodDepth.toFixed(4)+' m'])
    }
    if(weather&&terrain){
      const v=environmentAt(weather,i)
      rows.push(['관측일',v.day+'일'],...(!t.bank?[['지역 표면 고도',Math.round(elevationMeters(t.height[n]))+' m']]:[]),
        ['격자 기온 / 상대습도',v.temperature.toFixed(1)+' °C · '+Math.round(v.humidity)+'%'],
        ['비 / 융설',(v.rain).toFixed(2)+' / '+v.melt.toFixed(2)+' mm'],
        ['격자 토양수분',a.marine[i]||a.water[i]===2?'수역':Math.round(v.soil)+'%'])
      if(weather.planet?.grains&&weather.planet.sections){
        const p=weather.planet,g=p.grains!,s=p.sections!,q=hour/3,k=Math.floor(q),m=q-k
        rows.push(['기반암 고도',g.bedrock[i].toFixed(3)+' m'],['자갈 / 모래 / 고운 흙',Array.from(g.thickness.subarray(3*i,3*i+3),v=>(v*1000).toFixed(1)).join(' / ')+' mm'],
          ['관측 시각 수심 / 염분',(s[k].depth[i]*(1-m)+s[Math.min(8,k+1)].depth[i]*m).toFixed(3)+' m · '+salinityReading(weather,i,hour)])
      }
      if(a.water[i])rows.push(['격자 염분 · 관측 시각',salinityReading(weather,i,hour)])
      if(a.rivers.active[i]&&!a.marine[i])rows.push(['배수 기준 수면',Math.round(elevationMeters(a.rivers.head[i]))+' m'])
      if(a.rivers.active[i])rows.push(['오늘의 유량 지수',v.flow.toFixed(2)])
    }
    if(active){
      rows.push(['물줄기 / 구간',(net.stem[i]+1)+' / '+(net.reach[i]+1)],['하천 차수',net.rank[i]+'차'],['누적 유량 지수',a.runoff[i].toFixed(2)])
      if(!t.bank&&t.proximity[n]<=0&&a.water[i]!==1&&a.water[i]!==2)rows.push(['지역 지도 하폭',(2*t.radius[n]).toFixed(1)+'픽셀'])
    }
    rows.push(['유역 출구',(a.closed[out]?'닫힌 호수':'바다')+' · '+(out+1)])
    stats.replaceChildren(...rows.map(([label,value])=>{const row=h('div');row.append(h('dt','',label),h('dd','',value));return row}))
    nav.replaceChildren();upstream.replaceChildren()
    const go=(parent:HTMLElement,name:string,j:number)=>{if(j<0||j===i)return;const b=button(name,'text-btn');b.onclick=()=>select(j);parent.append(b)}
    if(active){
      go(nav,'발원지',net.stem[i]);go(nav,'한 칸 하류',dest)
      const next=nextRiverNode(a.downstream,net,i);if(next>=0&&next!==out)go(nav,'다음 합류점',next)
      go(nav,'최종 출구',out)
      if(parents.length)upstream.append(h('h4','','상류로 이동'))
      for(const j of parents)go(upstream,(j===net.primary[i]?'본류':'지류')+' · 물줄기 '+(net.stem[j]+1),j)
    }else{
      let j=dest;while(j>=0&&!net.active[j]&&a.downstream[j]>=0)j=a.downstream[j]
      go(nav,j>=0&&net.active[j]?'하류 물길':'배수 종착점',j)
    }
  }
  function select(i:number,recenter=true,at=channelAnchor(atlas!,i)){
    if(!atlas)return
    focus=i;cursor=at
    if(recenter){const p=nearestImage(atlas,at,{x:cx,y:cy});cx=p.x;cy=p.y}
    selectedCell=regionCell(atlas,at.x,at.y)
    onSelect(selectedCell);draw();info()
  }
  function open(i:number){
    if(!atlas)return
    if(i===selectedCell){root.hidden=false;select(focus,false,cursor);return}
    if(Math.abs(cellAngles(i,atlas.width,atlas.height).lat)<Math.PI/3)actualDistance=false
    root.hidden=false;const p=channelAnchor(atlas,i);cx=p.x;cy=p.y;select(i,false)
  }
  surface.onclick=()=>{geology=false;clearTiles();draw()};bedrock.onclick=()=>{geology=true;clearTiles();draw()}
  polarButton.onclick=()=>{actualDistance=!actualDistance;draw();info()}
  grid.onchange=draw;zoom.onclick=()=>{closer=!closer;draw();info()}
  let drag:{id:number;x:number;y:number;cx:number;cy:number;moved:boolean}|null=null,raf=0
  map.onpointerdown=e=>{
    if(drag||e.button!==0)return
    map.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,cx,cy,moved:false}
  }
  map.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId||!atlas)return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y
    if(!drag.moved&&Math.hypot(dx,dy)<3)return
    drag.moved=true;const box=map.getBoundingClientRect()
    if(actualDistance){
      const p=localDistanceView(atlas,{x:drag.cx,y:drag.cy},density()).world(-dx*map.width/box.width,-dy*map.height/box.height)
      const unfolded=nearestImage(atlas,p,{x:drag.cx,y:drag.cy});cx=unfolded.x;cy=unfolded.y
    }else{cx=drag.cx-dx*map.width/(box.width*density());cy=drag.cy-dy*map.height/(box.height*density())}
    if(!atlas.spherical)cy=Math.min(atlas.height-1/density(),Math.max(0,cy))
    if(!raf)raf=requestAnimationFrame(()=>{raf=0;draw()})
  }
  map.onpointercancel=()=>{drag=null}
  map.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId||!atlas)return
    const moved=drag.moved;drag=null;map.releasePointerCapture(e.pointerId)
    if(moved){draw();return}
    const b=bounds(),box=map.getBoundingClientRect()
    const px=(e.clientX-box.left)*map.width/box.width,py=(e.clientY-box.top)*map.height/box.height
    const d=projection?.sourceDensity??density()
    const at=projection?projection.sample(px,py):{x:(Math.floor(b.x+px)+.5)/d,y:(Math.floor(b.y+py)+.5)/d}
    const x=Math.floor(at.x*d),y=Math.floor(at.y*d),tx=Math.floor(x/CHUNK)*CHUNK,ty=Math.floor(y/CHUNK)*CHUNK,t=tile(tx,ty,d),n=(y-ty)*CHUNK+x-tx
    const cell=regionCell(atlas,at.x,at.y)
    if(t.bank&&weather?.planet?.sections){
      const water=riverWater(atlas,weather,hour).pixel(t,n,cell)
      const owner=water.kind===3?water.owner:water.kind?t.bank.neighbor[n]:cell
      select(owner>=0?owner:cell,false,at)
    }else select(t.proximity[n]<=0?t.owner[n]:cell,false,at)
  }
  map.onkeydown=e=>{
    const d:Record<string,number[]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}
    if(!atlas||!d[e.key])return;e.preventDefault();e.stopPropagation()
    const p=nearestImage(atlas,channelAnchor(atlas,focus),{x:cx,y:cy})
    select(regionCell(atlas,p.x+d[e.key][0],p.y+d[e.key][1]))
  }
  root.hidden=true
  return {root,setAtlas,setEnvironment,open}

}
