import type {ContinentalAtlas} from './continental.ts'
import {floraGuilds,potentialFloraAt,type FloraSite} from './potential-flora.ts'
import {channelAnchor,DETAIL,regionCell,regionPatch,visitChannelArc} from './region.ts'
import {cross,direction,dot,mod,normalized,TAU} from './sphere.ts'
import {structuralFrame,structuralSection} from './geologic-history.ts'
import {nodeBed} from './bank-profile.ts'
import {elevationMeters} from './abiotic-terrain.ts'
import {reachesShore} from './coastal-profile.ts'
import {traceTidalRoutes} from './tidal-route.ts'
import {lowestEquilibriumTideM,tidalGain} from './planet-clock.ts'
import {bankAxisSlope,dryApronWidth,fieldRiverBank,innerBarStrength,normalRiverStageM,opticalRiverDepth} from './field-bank.ts'
import type {FieldBiome,FieldSite,FieldStrata,FieldWater} from '../ui/field-types.ts'
import {riverWater} from './river-surface.ts'
import {surfaceVelocity,waterSample} from './water-reading.ts'
import type {FieldObservation} from './field-weather.ts'
import {slopeSnowCover} from '../ui/slope-snow.ts'

// 세부 지도의 한 표본을 여러 아트 픽셀로 표현한다. 행성 전역에서 같은 배율을 쓴다.
export const FIELD_STEP=16
export const FIELD_CELL=DETAIL*FIELD_STEP
export const fieldNames:Record<string,string>={
  olympic:'온대 숲',taiga:'냉대 침엽림',danum:'열대 우림',patagonia:'산지 혼합림',svalbard:'툰드라',
  rainier:'고산 초지',upo:'담수 습지',bog:'이탄 저지',saltmarsh:'염습지',mangrove:'맹그로브 물가',
  foredune:'모래 사구',seagrass:'얕은 연안',mojave:'건조 관목지',satara:'사바나',fynbos:'저목 초지',
  lava:'화산 암면',karst:'석회암 틈',saltflat:'건조 염류 분지',snow:'고산·극지 적설',deep:'깊은 바다',
  meadow:'평지 초원',rocky:'노출 암반',inlandsand:'내륙 모래지',kelp:'암반 연안 해조대',polarbare:'극지 자갈 맨땅',
}
/** value가 full이면 1, zero이면 0인 매끄러운 비율(full·zero의 대소와 무관). */
function polarRamp(value:number,full:number,zero:number){
  const t=Math.max(0,Math.min(1,(value-zero)/(full-zero)))
  return t*t*(3-2*t)
}
function climateMix(site:FloraSite,scores:ArrayLike<number>,latitude:number){
  const {warmC,coldC,elevationM,depthM,exposure,snow,domain}=site
  const rock=site.carbonate>.52?'karst':site.lava>.32?'lava':'rocky'
  const open=elevationM>1500&&warmC<15?'rainier':warmC>13&&coldC>1&&site.moisture<.5?'fynbos':'meadow'
  // 여름에 잠깐 녹는 저피복 지면은 따뜻한 건조 관목지와 구분한다. 문턱 하나로 갈리면 위도선 같은 직선 경계가
  // 생기므로 각 조건은 기존 문턱에서 1이고 바깥쪽으로 서서히 0이 되는 연속 비율로 쓴다(기존 영역 안은 그대로 1).
  const polarShare=domain===0?polarRamp(Math.abs(latitude),75,72)*polarRamp(site.annualC,-5,-2)*polarRamp(warmC,4,6)*
    polarRamp(exposure,.68,.78)*polarRamp(scores[22]/Math.max(.42,2*scores[11],2*scores[12]),1,.7):0
  const coldBare=warmC<0?'svalbard':exposure>.5?rock:'mojave'
  const bare=domain===2?(depthM>35?'deep':'seagrass'):domain===1?'upo':snow>.58?'snow':coldBare
  const polarSplit=domain===0&&snow<=.58?polarShare:0
  const envs=['danum',elevationM>1050?'patagonia':'olympic','taiga','satara',open,'mojave','inlandsand',
    warmC<8?'svalbard':'mojave',rock,'karst','lava','svalbard','rainier','upo',
    coldC<-12?'taiga':warmC>27?'danum':'olympic','saltmarsh','foredune','mangrove','upo','seagrass','kelp','bog',
    bare,'saltflat']
  const totals=new Map<string,number>()
  for(let k=0;k<floraGuilds.length;k++)if(scores[k]>.018){
    const value=scores[k]**2.5
    // 극지 자갈 맨땅 판정이 걸린 두 칸(7, 22)은 대체 재질과 polarShare로 나눠 담는다.
    const share=k===7?polarShare:k===22?polarSplit:0
    if(share>0)totals.set('polarbare',(totals.get('polarbare')??0)+value*share)
    if(share<1)totals.set(envs[k],(totals.get(envs[k])??0)+value*(1-share))
  }
  const chosen=[...totals].sort((a,b)=>b[1]-a[1]).slice(0,4),total=chosen.reduce((v,p)=>v+p[1],0)
  return total?chosen.map(([env,w])=>({env,weight:w/total})):[{env:polarSplit>=.5?'polarbare':bare,weight:1}]
}
type Patch=ReturnType<typeof regionPatch>
type Section={owner:number;floorM:number;accessM:number;datumM:number;stageM:number;
  bend:number;supply:number;confluence:number;lateralPx:number;coreRadiusPx:number;
  margin?:number;shelfPatch?:Float32Array;inside?:number;slope?:{x:number;y:number}}
type ObservedColumn={head:number;depthM:number;optical:number;sea:number;lake:number}
type Node=FieldBiome & {head:number;coastal:boolean;mouthEdge?:number;section?:Section;column?:ObservedColumn}
type Group={patch:Patch;nodes:(Node|undefined)[]}
const clamp=(x:number,min:number,max:number)=>Math.max(min,Math.min(max,x))
function spline(a:number,b:number,c:number,d:number,t:number){
  return (a+4*b+c+t*(3*(c-a)+t*(3*(a-2*b+c)+t*(d-a+3*(b-c)))))/6
}
function splineWeights(t:number){
  const t2=t*t,t3=t2*t,u=1-t
  return [u*u*u/6,(4-6*t2+3*t3)/6,(1+3*t+3*t2-3*t3)/6,t3/6]
}
function boundedSet<K,V>(cache:Map<K,V>,key:K,value:V,cap:number){
  if(cache.size>=cap)cache.delete(cache.keys().next().value!)
  cache.set(key,value)
}
// 혼합 셀의 하천 부분도 인접 단면과 같이 수면·바닥·연결 문턱을 먼저 보간한다.
// 마른 하천 노드까지 포함해야 공유 변에서 양쪽 수심이 같은 값으로 수렴한다.
function estuaryDepth(nodes:Node[],fx:number,fy:number,head:number,attenuation:number,normal:boolean){
  if(head<=0)return {optical:0,meters:0}
  let sectionWeight=0,clearance=0,access=0,sectionHead=0,dryHead=0,otherLight=0,otherMeters=0
  for(let k=0;k<4;k++){
    const n=nodes[k],s=n.section,w=(k%2?fx:1-fx)*(k>=2?fy:1-fy),h=n.head
    if(n.coastal&&s){
      const stage=normal?normalRiverStageM:s.stageM
      sectionWeight+=w
      clearance+=w*(stage-s.floorM)
      access+=w*(stage-s.accessM)
      sectionHead+=w*h
      dryHead+=w*Math.max(0,-h)
    }else{
      otherLight+=w*Math.max(0,h)
      otherMeters+=w*n.site.depthM
    }
  }
  if(!sectionWeight)return {optical:head,meters:otherMeters*head/otherLight}
  const sectionMeters=access>0?Math.max(0,clearance):0
  const channel=sectionWeight*opticalRiverDepth(sectionMeters/sectionWeight,attenuation)
  // 부호 있는 원래 수두로 결정된 물끝에서만 수심을 줄인다. 완전한 단면 쪽 변에서는
  // 하천의 연결 문턱이 이미 적용됐으므로 마른 노드의 효과를 다시 빼지 않는다.
  const wet=head/Math.max(head,otherLight+Math.max(0,sectionHead)+(1-sectionWeight)*dryHead)
  // 물끝 판정은 기존 수두가 맡는다. 관측 수위에서 단면만 먼저 마른 경우에도 같은 분류를 유지한다.
  return {optical:Math.max(Number.EPSILON,wet*(otherLight+channel)),meters:Math.max(Number.EPSILON,wet*(otherMeters+sectionMeters))}
}
// 퇴적 전 기준 지형에서 조석이 거슬러 오는 배수 경로. 지점 조회 때마다 되짚지 않는다.
const tideReachCache=new WeakMap<ContinentalAtlas,Uint8Array>()
function baselineTideReach(a:ContinentalAtlas){
  const old=tideReachCache.get(a);if(old)return old
  const reach=new Uint8Array(a.water.length)
  const cells=traceTidalRoutes(a,a,i=>a.rivers.active[i]&&a.water[i]!==2
    ?nodeBed(a,i).datum:elevationMeters(a.elevation[i]),new Int32Array(reach.length))
  for(const i of cells)reach[i]=1
  tideReachCache.set(a,reach);return reach
}
/** 관측일의 적설·강수·지표풍을 대륙 칸 중심 사이에서 보간한다. 바다 칸은 빼고 육지 칸만 평균한다.
 *  적설 피복은 지역·구면 화면과 같은 사면 구획(`slopeSnowCover`)을 같은 고도·사면 방향으로 읽는다. */
function groundWeather(a:ContinentalAtlas,{frame}:FieldObservation){
  const alpine=frame.planet?.alpineSnow
  return (ix:number,iy:number,elevationM:number,east:number,north:number)=>{
    const u=(ix+.5)/DETAIL-.5,v=(iy+.5)/DETAIL-.5,bx=Math.floor(u),by=Math.floor(v),fx=u-bx,fy=v-by
    const lat=(.5-(iy+.5)/DETAIL/a.height)*Math.PI,sinLat=Math.sin(lat)
    const slopeEast=east/Math.max(.2,Math.abs(Math.cos(lat))),grade=Math.hypot(slopeEast,north)
    const facingNorth=grade>.001?-north/grade:0
    let land=0,cover=0,mm=0,rain=0,windEast=0,windNorth=0
    for(let k=0;k<4;k++){
      const id=regionCell(a,bx+(k&1),by+(k>>1))
      if(a.marine[id])continue
      const w=((k&1)?fx:1-fx)*((k>>1)?fy:1-fy),snow=Math.max(0,frame.snow[id])
      land+=w;mm+=w*snow;rain+=w*Math.max(0,frame.rain[id])
      windEast+=w*frame.east[id];windNorth+=w*frame.north[id]
      cover+=w*(alpine?slopeSnowCover(alpine,id,elevationM-elevationMeters(a.elevation[id]),facingNorth,sinLat,frame.temperature[id])
        :1-Math.exp(-snow/20))
    }
    if(land<=1e-9)return {snowCover:0,snowMm:0,rainMm:0,windEast:0,windNorth:0}
    return {snowCover:clamp(cover/land,0,1),snowMm:mm/land,rainMm:rain/land,windEast:windEast/land,windNorth:windNorth/land}
  }
}
export function fieldWorld(atlas:ContinentalAtlas,options:{riverStageOffsetM?:number;observation?:FieldObservation}={}){
  const stageM=normalRiverStageM+(options.riverStageOffsetM??0)
  const obs=options.observation
  const hydraulics=obs?.frame.planet?.sections&&obs.frame.planet.grains?riverWater(atlas,obs.frame,obs.hour):undefined
  const velocity=hydraulics&&obs?surfaceVelocity(atlas,obs.frame,obs.hour):undefined
  const weather=obs?groundWeather(atlas,obs):undefined
  const step=FIELD_STEP,width=atlas.width*FIELD_CELL,height=atlas.height*FIELD_CELL,block=12
  const nodeWidth=atlas.width*DETAIL,nodeHeight=atlas.height*DETAIL
  const chunks=new Map<number,Group>()
  // 4px 칸의 기후 혼합을 64px 타일(16×16칸)로 묶는다. 398×310 근경 창 하나가 약 100타일을 읽으므로 두 창 분량을 담고,
  // 한 칸씩 지우는 대신 타일 단위로 비워 축출 비용이 창 이동량에 비례하게 한다.
  type Climate=ReturnType<typeof blendClimate>
  const climateTile=16,climateTileCap=192,climateTileColumns=Math.ceil(width/4/climateTile)
  const climateTiles=new Map<number,(Climate|undefined)[]>()
  let lastTile=NaN,tileCells:(Climate|undefined)[],lastClimateX=NaN,lastClimateY=NaN,lastClimate:Climate
  function climateAt(cx:number,cy:number){
    if(cx===lastClimateX&&cy===lastClimateY)return lastClimate
    const tx=Math.floor(cx/climateTile),ty=Math.floor(cy/climateTile),tile=ty*climateTileColumns+tx
    if(tile!==lastTile){
      let cells=climateTiles.get(tile)
      if(!cells){cells=[];boundedSet(climateTiles,tile,cells,climateTileCap)}
      lastTile=tile;tileCells=cells
    }
    const index=(cy-ty*climateTile)*climateTile+cx-tx*climateTile
    lastClimateX=cx;lastClimateY=cy
    return lastClimate=tileCells[index]??=blendClimate(cx*4+2,cy*4+2)
  }
  /** 단면 계산에 쓰는 자갈·모래 비율만 혼합한다. 캐시된 혼합이 있으면 그 값을, 없으면 같은 가중합을 쓴다. */
  function climateMaterials(cx:number,cy:number){
    const saved=climateTiles.get(Math.floor(cy/climateTile)*climateTileColumns+Math.floor(cx/climateTile))
      ?.[(cy%climateTile)*climateTile+cx%climateTile]
    if(saved)return saved.site
    const {near,weights}=corners(cx*4+2,cy*4+2)
    return {gravel:near.reduce((v,n,k)=>v+n.site.gravel*weights[k],0),sand:near.reduce((v,n,k)=>v+n.site.sand*weights[k],0)}
  }
  const coastalLows=new Map<number,number>()
  const reachCurves=new Map<number,number[]>()
  function bankBend(owner:number,along:number,lateral:number,radius:number){
    let curve=reachCurves.get(owner)
    if(!curve){
      const start=channelAnchor(atlas,owner),points=[start]
      visitChannelArc(atlas,owner,{...start,flip:1},(x,y)=>points.push({x,y}))
      // 수로 중심선의 세 점을 지나는 원의 부호 있는 곡률(대륙 격자 길이의 역수).
      curve=[]
      for(let i=1;i<points.length-1;i++){
        const a=points[i-1],b=points[i],c=points[i+1],ux=b.x-a.x,uy=b.y-a.y,vx=c.x-b.x,vy=c.y-b.y
        const denominator=Math.hypot(ux,uy)*Math.hypot(vx,vy)*Math.hypot(c.x-a.x,c.y-a.y)
        curve.push(denominator?2*(ux*vy-uy*vx)/denominator:0)
      }
      curve=[curve[0]??0,...curve,curve.at(-1)??0]
      boundedSet(reachCurves,owner,curve,1024)
    }
    const pos=along*(curve.length-1),i=Math.floor(pos)
    const curvature=curve[i]+((curve[i+1]??curve[i])-curve[i])*(pos-i)
    return curvature*radius/DETAIL*clamp(lateral*DETAIL/Math.max(1,radius*.35),-1,1)
  }
  function lowWater(source:number){
    const saved=coastalLows.get(source)
    if(saved!==undefined)return saved
    const x=source%atlas.width,y=Math.floor(source/atlas.width)
    const sides=[regionCell(atlas,x-1,y),regionCell(atlas,x+1,y),regionCell(atlas,x,y-1),regionCell(atlas,x,y+1)]
    const inlet=sides.reduce((sum,i)=>sum+Number(!atlas.marine[i]),0)/4
    const gauge=lowestEquilibriumTideM(tidalGain(Math.max(0,-elevationMeters(atlas.elevation[source])),inlet))
    coastalLows.set(source,gauge)
    return gauge
  }
  const wrapX=(x:number)=>{
    // 일반 경도에서도 기존 (x % width + width) % width의 덧셈 반올림을 유지한다.
    if(x>=0&&x<width){
      const sum=x+width
      return sum===2*width?0:sum-width
    }
    return mod(x,width)
  }
  const tau=2*Math.PI,phase=(atlas.detailSeed%104729)*.0057
  const fx=(k:number)=>Math.round(width*k/tau)*tau/width
  const bend=[.024,.057,.015,.073].map(fx)
  let lastGroupKey=NaN,lastGroup:Group
  function node(ix:number,iy:number){
    if(ix<0||ix>=nodeWidth)ix=mod(ix,nodeWidth)
    iy=clamp(iy,0,nodeHeight-1)
    const tx=Math.floor(ix/block)*block,ty=Math.floor(iy/block)*block,key=ty*nodeWidth+tx
    if(key!==lastGroupKey){
      let group=chunks.get(key)
      if(!group){
        const w=Math.min(block,nodeWidth-tx),h=Math.min(block,nodeHeight-ty)
        group={patch:regionPatch(atlas,tx,ty,w,h,false,DETAIL,true),nodes:[]}
        boundedSet(chunks,key,group,48)
      }
      lastGroupKey=key;lastGroup=group
    }
    const group=lastGroup
    const p=group.patch,i=(iy-ty)*p.grid.width+ix-tx
    const old=group.nodes[i];if(old)return old
    const cell=regionCell(atlas,ix/DETAIL,iy/DETAIL)
    const detail=potentialFloraAt(atlas,cell,{patch:p,index:i})
    const s=detail.site,biomeBlend=climateMix(s,detail.scores,90-180*(iy+.5)/(atlas.height*DETAIL)),baseKind=p.waterKind[i]
    const reading=hydraulics?.pixel(p,i,cell)
    const kind=reading?.kind??baseKind
    const water:FieldWater=kind===3?'stream':kind===2?'shore':kind===1?'sea':'dry'
    const bank=p.bank
    const owner=p.owner[i]
    const regularBank=bank&&owner>=0&&Number.isFinite(bank.access[i])&&(baseKind===0||baseKind===3)
    const stage=regularBank&&hydraulics?hydraulics.cross(owner,bank.along[i],bank.datum[i]):undefined
    const section=regularBank
      ?{owner,floorM:bank.floor[i],accessM:bank.access[i],datumM:bank.datum[i]+(stage?.shift??0),stageM:stage?.stage??stageM,
        lateralPx:bank.lateral[i]*FIELD_CELL,coreRadiusPx:.20*p.radius[i]*step,
        bend:bankBend(owner,bank.along[i],bank.lateral[i],p.radius[i]),
        supply:clamp(Math.log1p(Math.max(0,p.flow[i]))/4,0,1),
        confluence:atlas.rivers.incoming[owner]>=2&&bank.along[i]<.4?Math.sin(Math.PI*bank.along[i]/.4)**2:0}:undefined
    const source=bank?.neighbor[i]??-1
    // 외해에 연결된 실제 해저/해빈 표고다. 내륙 호수와 상류에 조석을 전파하지 않는다.
    const joins=owner>=0&&atlas.downstream[owner]===source
    const marine=source>=0&&atlas.marine[source]&&kind!==2&&(kind===1||joins||
      reachesShore(atlas,baselineTideReach(atlas),cell,source,0))
    const tidalBedM=marine&&bank&&Number.isFinite(bank.waterbed[i])?bank.waterbed[i]:undefined
    const tidalLowM=tidalBedM===undefined?undefined:lowWater(source)
    // 수로 단면에는 실수심을 쓰고, 해안에는 대륙붕에서도 변하는 광학 수심을 쓴다.
    const dryHead=-clamp(p.bank&&p.owner[i]>=0&&Number.isFinite(p.bank.access[i])?(p.bank.access[i]-.22)*.8:.35,.09,.65)
    function opticalHead(medium:number,depthM:number){
      if(medium===3){
        // 실수심은 보존하고, 수저 기질과 단면 안의 위치로 광학 깊이를 계산한다.
        const center=Math.max(0,Math.min(1,-p.proximity[i]/Math.max(.1,p.radius[i])))
        const opticalPath=.30+.11*s.gravel+.05*s.sand
        return .01+.99*(1-Math.exp(-depthM/opticalPath))*(.78+.22*center)
      }
      return medium ? .018+.97*(1-Math.exp(-Math.max(.015,depthM)/(medium===1?8:2.4))) : dryHead
    }
    const head=opticalHead(baseKind,s.depthM)
    const groundColor:[number,number,number]=baseKind?[148,139,114]:[p.rgba[i*4],p.rgba[i*4+1],p.rgba[i*4+2]]
    const channel=reading&&reading.owner>=0?reading.owner:owner>=0?owner:cell
    const receiver=source>=0?source:cell,share=reading?.marineShare||Number(kind===2)
    const observedSite=reading?{...s,depthM:reading.depth,domain:kind===1?2:kind?1:0}:s
    let column:ObservedColumn|undefined
    if(reading){
      // 턱 뒤의 마른 단면에서도 부호 있는 여유고를 보존한다. 깊은 바다나 높은 둑 하나가 물끝 전체를 밀지 않게 범위를 줄인다.
      const clearance=reading.depth>0?reading.depth:clamp(reading.clearanceM,-.35,0)
      const sea=reading.marineShare,lake=Number(kind===2),fresh=1-sea-lake,path=.30+.11*s.gravel+.05*s.sand
      // 같은 실수심이라도 해수와 하천의 광로가 다르다. 깊은 해저 표본에 하천의 감쇠율을 적용하지 않는다.
      const optical=fresh*opticalRiverDepth(reading.depth,path)+sea*opticalRiverDepth(reading.depth,8)+lake*opticalRiverDepth(reading.depth,2.4)
      column={head:clearance/(.12+Math.abs(clearance)),depthM:reading.depth,optical,sea,lake}
    }
    const point:Node={env:biomeBlend[0].env,water,site:observedSite,depth:Math.max(0,head),head,elevation:reading?.bed??s.elevationM,
      groundColor,biomeBlend,section,column,coastal:!!marine,tidalBedM,tidalLowM,flowX:section?bank!.tangentX[i]:0,flowY:section?bank!.tangentY[i]:0,
      turbidity:obs?obs.frame.sediment[channel]*(1-share)+obs.frame.sediment[receiver]*share:undefined,
      salinity:obs?waterSample(obs.frame,channel,obs.hour).salinity*(1-share)+waterSample(obs.frame,receiver,obs.hour).salinity*share:undefined,
      flowEnergy:section?velocity&&reading?clamp(velocity(owner,reading.depth)/1.8,0,1):clamp(.13+.14*Math.log1p(Math.max(0,p.flow[i]))+.27*s.slope,0,1):0,
      ...weather?.(ix,iy,s.elevationM,p.normalEast[i],p.normalNorth[i])}
    group.nodes[i]=point;return point
  }
  function bankSlope(section:Section,ix:number,iy:number){
    if(section.slope)return section.slope
    iy=clamp(iy,0,atlas.height*DETAIL-1)
    const x=bankAxisSlope(section,dx=>node(ix+dx,iy).section,atlas.downstream,step)
    const y=bankAxisSlope(section,dy=>iy+dy>=0&&iy+dy<atlas.height*DETAIL?node(ix,iy+dy).section:undefined,
      atlas.downstream,step)
    return section.slope={x,y}
  }
  function mouthEdge(n:Node,ix:number,iy:number){
    if(!n.coastal||!n.section)return 0
    if(n.mouthEdge!==undefined)return n.mouthEdge
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      if(!node(ix+dx,iy+dy).section)return n.mouthEdge=1
    }
    return n.mouthEdge=0
  }
  function cornerNodes(ix:number,iy:number){
    return [node(ix,iy),node(ix+1,iy),node(ix,iy+1),node(ix+1,iy+1)]
  }
  function corners(x:number,y:number){
    const u=x/step-.5,v=y/step-.5,ix=Math.floor(u),iy=Math.floor(v),fx=u-ix,fy=v-iy
    return {near:cornerNodes(ix,iy),
      weights:[(1-fx)*(1-fy),fx*(1-fy),(1-fx)*fy,fx*fy]}
  }
  function blendClimate(x:number,y:number){
    const {near,weights}=corners(x,y)
    const a=near[0].site,b=near[1].site,c=near[2].site,d=near[3].site,[p,q,r,s]=weights
    const best=weights.indexOf(Math.max(p,q,r,s)),pivot=near[best].site,all=new Map<string,number>()
    const sum=(x:number,y:number,z:number,w:number)=>0+x*p+y*q+z*r+w*s
    const site:FloraSite={domain:pivot.domain,
      elevationM:sum(a.elevationM,b.elevationM,c.elevationM,d.elevationM),annualC:sum(a.annualC,b.annualC,c.annualC,d.annualC),
      warmC:sum(a.warmC,b.warmC,c.warmC,d.warmC),coldC:sum(a.coldC,b.coldC,c.coldC,d.coldC),rain:sum(a.rain,b.rain,c.rain,d.rain),
      moisture:sum(a.moisture,b.moisture,c.moisture,d.moisture),exposure:sum(a.exposure,b.exposure,c.exposure,d.exposure),
      coverM:sum(a.coverM,b.coverM,c.coverM,d.coverM),rockName:pivot.rockName,
      fresh:sum(a.fresh,b.fresh,c.fresh,d.fresh),coast:sum(a.coast,b.coast,c.coast,d.coast),
      drainage:sum(a.drainage,b.drainage,c.drainage,d.drainage),depthM:sum(a.depthM,b.depthM,c.depthM,d.depthM),
      aspectWarmth:sum(a.aspectWarmth,b.aspectWarmth,c.aspectWarmth,d.aspectWarmth),sand:sum(a.sand,b.sand,c.sand,d.sand),
      gravel:sum(a.gravel,b.gravel,c.gravel,d.gravel),tide:sum(a.tide,b.tide,c.tide,d.tide),snow:sum(a.snow,b.snow,c.snow,d.snow),
      slope:sum(a.slope,b.slope,c.slope,d.slope),wind:sum(a.wind,b.wind,c.wind,d.wind),fracture:sum(a.fracture,b.fracture,c.fracture,d.fracture),
      carbonate:sum(a.carbonate,b.carbonate,c.carbonate,d.carbonate),lava:sum(a.lava,b.lava,c.lava,d.lava),
      glacial:sum(a.glacial,b.glacial,c.glacial,d.glacial),rockBed:sum(a.rockBed,b.rockBed,c.rockBed,d.rockBed),
      ponding:sum(a.ponding,b.ponding,c.ponding,d.ponding),salineBasin:sum(a.salineBasin,b.salineBasin,c.salineBasin,d.salineBasin)}
    for(let k=0;k<4;k++)for(const mix of near[k].biomeBlend){
      all.set(mix.env,(all.get(mix.env)??0)+weights[k]*mix.weight)
    }
    const biomeBlend=[...all].filter(([,v])=>v>.00001).sort((a,b)=>b[1]-a[1]).map(([env,weight])=>({env,weight}))
    const groundColor=near[best].groundColor.map((_,c)=>Math.round(near.reduce((v,n,k)=>v+n.groundColor[c]*weights[k],0))) as [number,number,number]
    return {site,biomeBlend,groundColor,env:biomeBlend[0].env,water:'dry' as const,depth:0,flowX:0,flowY:0}
  }
  let lastX=NaN,lastY=NaN,near:Node[]
  let columns:ObservedColumn[]
  function observedColumn(fx:number,fy:number){
    const wx=splineWeights(fx),wy=splineWeights(fy)
    let head=0,wet=0,depthM=0,optical=0,sea=0,lake=0
    for(let j=0;j<4;j++)for(let i=0;i<4;i++){
      const column=columns[j*4+i],w=wx[i]*wy[j],water=w*Math.max(0,column.head)
      head+=w*column.head;depthM+=w*column.depthM;optical+=w*column.optical
      wet+=water;sea+=water*column.sea;lake+=water*column.lake
    }
    if(head<=0)return {depthM:0,optical:0,sea:0,lake:0}
    // 열린 수주와 범람 재고의 두께는 같은 표본으로 이어 붙인다. 물끝에서는 남은 수주가 0으로 수렴한다.
    const edge=head/wet
    return {depthM:depthM*edge,optical:optical*edge,sea:sea/wet,lake:lake/wet}
  }
  function innerBar(section:Section,ix:number,iy:number){
    if(section.inside!==undefined)return section.inside
    let inside=innerBarStrength(section.bend)
    // 인접 굽이의 부호가 바뀌면 세 격자 길이에 걸쳐 퇴적 강도와 폭을 함께 줄인다.
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      const distance=Math.hypot(dx,dy)/3
      if(distance<inside)inside=Math.min(inside,distance+innerBarStrength(node(ix+dx,iy+dy).section?.bend??0))
    }
    return section.inside=inside
  }
  // 원래 단면의 횡방향으로 평수위 물선을 찾는다. 같은 노드의 모든 근경 픽셀이 결과를 공유한다.
  function shelfMargin(point:Node,ix:number,iy:number){
    const s=point.section!
    if(s.margin!==undefined)return s.margin
    const inside=innerBar(s,ix,iy)
    if(!inside)return s.margin=-step
    const g=bankSlope(s,ix,iy)
    const length=Math.hypot(point.flowX,point.flowY)
    if(!length)return s.margin=-step
    const nx=-point.flowY/length,ny=point.flowX/length
    const clearance=(n:Section)=>Math.max(n.floorM,n.accessM)-normalRiverStageM
    let level=clearance(s)
    const wet=level<0,direction=(g.x*nx+g.y*ny<0?-1:1)*(wet?1:-1)
    // 물선을 지나는 격자 변을 찾아 폭과 횡단 거리를 연속값으로 복원한다.
    for(let k=1;k<=7;k++){
      const u=ix+direction*k*nx,v=iy+direction*k*ny,x=Math.floor(u),y=Math.floor(v),fx=u-x,fy=v-y
      const a=node(x,y).section,b=node(x+1,y).section,c=node(x,y+1).section,d=node(x+1,y+1).section
      if(!a||!b||!c||!d)break
      const next=(clearance(a)*(1-fx)+clearance(b)*fx)*(1-fy)+(clearance(c)*(1-fx)+clearance(d)*fx)*fy
      if((next<0)!==wet){
        const distance=(k-1+level/(level-next))*step*(wet?1:-1)
        const sx=Math.round(ix+nx*direction*Math.abs(distance)/step),sy=Math.round(iy+ny*direction*Math.abs(distance)/step)
        const shore=node(sx,sy),bank=shore.section
        if(!bank)break
        const slope=bankSlope(bank,sx,sy)
        const width=dryApronWidth(Math.hypot(slope.x,slope.y),shore.site.gravel,bank.bend,bank.supply,bank.confluence)
        // 중심 물길의 안쪽 1/4을 보존하고, 넓은 안쪽 둑은 마른 폭의 약 두 배까지 잇는다.
        const span=2.15*width*Math.sqrt(inside)
        const axis=Math.abs(s.lateralPx)
        return s.margin=clamp(Math.min(span-distance,axis-.25*(axis+distance)),-step,2*step)
      }
      level=next
    }
    return s.margin=-step
  }
  function shelfEdge(section:Section,ix:number,iy:number,fx:number,fy:number){
    let patch=section.shelfPatch
    if(!patch){
      patch=new Float32Array(16)
      for(let j=0;j<4;j++)for(let i=0;i<4;i++){
        const x=ix+i-1,y=iy+j-1,p=node(x,y)
        patch[4*j+i]=p.section?shelfMargin(p,x,y):-step
      }
      section.shelfPatch=patch
    }
    // 균일 3차 B-스플라인으로 퇴적 끝선을 잇는다. 셀 경계 양쪽에서 같은 접선이 이어진다.
    return spline(spline(patch[0],patch[1],patch[2],patch[3],fx),spline(patch[4],patch[5],patch[6],patch[7],fx),
      spline(patch[8],patch[9],patch[10],patch[11],fx),spline(patch[12],patch[13],patch[14],patch[15],fx),fy)
  }
  // 한 지역 표본보다 작은 둔턱과 만입. 큰 수계의 연결을 유지하는 연속 좌표 변형이다.
  function warpedX(gx:number,gy:number){
    return wrapX(gx+4.5*Math.sin(gy*.026+gx*bend[2]+phase)+1.65*Math.sin(gy*.067-gx*bend[1]))
  }
  function warpedY(gx:number,gy:number){
    return clamp(gy+5.8*Math.sin(gx*bend[0]+gy*.013+phase)+2.25*Math.sin(gx*bend[3]-gy*.037),0,height-1)
  }
  const attenuationOf=(gravel:number,sand:number)=>.30+.11*gravel+.05*sand
  function coastalAttenuation(a:Node,b:Node,c:Node,d:Node,ix:number,iy:number,
    mix:(p:number,q:number,r:number,s:number)=>number,attenuation:number){
    const local=attenuationOf(mix(a.site.gravel,b.site.gravel,c.site.gravel,d.site.gravel),mix(a.site.sand,b.site.sand,c.site.sand,d.site.sand))
    const edge=mix(mouthEdge(a,ix,iy),mouthEdge(b,ix+1,iy),mouthEdge(c,ix,iy+1),mouthEdge(d,ix+1,iy+1))
    return attenuation+(local-attenuation)*edge
  }
  type Slope=ReturnType<typeof bankSlope>
  type SlopeCache={nodes?:Node[];ga:Slope;gb:Slope;gc:Slope;gd:Slope}
  const sampleSlopes={} as SlopeCache,sectionSlopes={} as SlopeCache
  /** 네 노드 단면을 근경 픽셀에 보간한다. 전체 표본과 물선용 단면 표본이 같은 계산을 공유한다. */
  function sectionBank(nodes:Node[],slopes:SlopeCache,sa:Section,sb:Section,sc:Section,sd:Section,ix:number,iy:number,fx:number,fy:number,
    gravel:number,sand:number,includeShelf:boolean,attenuationM?:number,apronWidth=true){
    const mix=(p:number,q:number,r:number,s:number)=>(p+(q-p)*fx)*(1-fy)+(r+(s-r)*fx)*fy
    const floorM=mix(sa.floorM,sb.floorM,sc.floorM,sd.floorM)
    const accessM=mix(sa.accessM,sb.accessM,sc.accessM,sd.accessM)
    const datumM=mix(sa.datumM,sb.datumM,sc.datumM,sd.datumM)
    // 단면 경사는 호출부별 캐시에서 칸 노드 배열 단위로 재사용한다.
    if(nodes!==slopes.nodes){
      slopes.ga=bankSlope(sa,ix,iy);slopes.gb=bankSlope(sb,ix+1,iy)
      slopes.gc=bankSlope(sc,ix,iy+1);slopes.gd=bankSlope(sd,ix+1,iy+1)
      slopes.nodes=nodes
    }
    const {ga,gb,gc,gd}=slopes
    const slopeX=mix(ga.x,gb.x,gc.x,gd.x),slopeY=mix(ga.y,gb.y,gc.y,gd.y)
    // 하구 가장자리에서는 호출부가 세계 지점 기질로 보정한 광로를 넘긴다.
    const attenuation=attenuationM??attenuationOf(gravel,sand)
    const reachStage=hydraulics?mix(sa.stageM,sb.stageM,sc.stageM,sd.stageM):stageM
    const bankCurve=mix(sa.bend,sb.bend,sc.bend,sd.bend)
    let margin=0
    if(includeShelf&&bankCurve>0&&floorM<normalRiverStageM&&accessM<normalRiverStageM&&floorM>normalRiverStageM-.36){
      const axis=Math.abs(mix(sa.lateralPx,sb.lateralPx,sc.lateralPx,sd.lateralPx))
      const core=mix(sa.coreRadiusPx,sb.coreRadiusPx,sc.coreRadiusPx,sd.coreRadiusPx)
      if(axis>core)margin=Math.min(axis-core,shelfEdge(sa,ix,iy,fx,fy))
    }
    return fieldRiverBank(floorM,accessM,datumM,reachStage,slopeX,slopeY,gravel,attenuation,
      bankCurve,apronWidth?mix(sa.supply,sb.supply,sc.supply,sd.supply):0,
      apronWidth?mix(sa.confluence,sb.confluence,sc.confluence,sd.confluence):0,margin,apronWidth)
  }
  // bankSection은 sampleAt의 칸 상태(lastX·lastY·near·columns)를 읽거나 바꾸지 않고 자기 칸 상태만 쓴다.
  // 공유하면 bankSection 뒤 같은 칸의 sampleAt이 이전 칸의 관측 수주(columns)를 그대로 쓴다.
  let sectionX=NaN,sectionY=NaN,sectionNodes:Node[]
  /** 퇴적 전 평수위 단면만 읽는다. 물선 등고선처럼 넓은 테 영역에서 기후·식생 혼합 객체를 만들지 않는다. */
  function bankSection(rawX:number,rawY:number){
    const gx=wrapX(Math.floor(rawX)),gy=clamp(Math.floor(rawY),0,height-1)
    const x=warpedX(gx,gy),y=warpedY(gx,gy)
    const u=x/step-.5,v=y/step-.5,ix=Math.floor(u),iy=Math.floor(v),fx=u-ix,fy=v-iy
    if(sectionX!==ix||sectionY!==iy){sectionNodes=cornerNodes(ix,iy);sectionX=ix;sectionY=iy}
    const [a,b,c,d]=sectionNodes
    const sa=a.section,sb=b.section,sc=c.section,sd=d.section
    if(!sa||!sb||!sc||!sd)return undefined
    const materials=climateMaterials(Math.floor(x/4),Math.floor(y/4))
    return sectionBank(sectionNodes,sectionSlopes,sa,sb,sc,sd,ix,iy,fx,fy,materials.gravel,materials.sand,false)
  }
  function sampleAt(rawX:number,rawY:number,includeShelf:boolean,surface?:false):FieldBiome
  function sampleAt(rawX:number,rawY:number,includeShelf:boolean,surface:true):Omit<FieldBiome,'elevation'>
  function sampleAt(rawX:number,rawY:number,includeShelf:boolean,surface=false):FieldBiome|Omit<FieldBiome,'elevation'>{
    const gx=wrapX(Math.floor(rawX)),gy=clamp(Math.floor(rawY),0,height-1)
    const x=warpedX(gx,gy),y=warpedY(gx,gy)
    const profile=climateAt(Math.floor(x/4),Math.floor(y/4))
    const u=x/step-.5,v=y/step-.5,ix=Math.floor(u),iy=Math.floor(v),fx=u-ix,fy=v-iy
    if(lastX!==ix||lastY!==iy){
      near=cornerNodes(ix,iy);lastX=ix;lastY=iy
      if(hydraulics){
        columns=[]
        for(let j=-1;j<=2;j++)for(let i=-1;i<=2;i++)columns.push(node(ix+i,iy+j).column!)
      }
    }
    const [a,b,c,d]=near
    const sa=a.section,sb=b.section,sc=c.section,sd=d.section
    const mix=(p:number,q:number,r:number,s:number)=>(p+(q-p)*fx)*(1-fy)+(r+(s-r)*fx)*fy
    let depth=hydraulics?0:Math.max(0,mix(a.head,b.head,c.head,d.head))
    // 하천과 연안 밖의 마른 픽셀은 같은 4px 기후 칸의 재질 입력을 공유한다.
    if(surface&&!obs&&depth===0&&!sa&&!sb&&!sc&&!sd&&!a.coastal&&!b.coastal&&!c.coastal&&!d.coastal)return profile
    let water:FieldWater='dry'
    let estuarySeaShare
    if(depth>0&&!(sa&&sb&&sc&&sd)){
      let strongest=-1,sea=0,river=0,lake=0
      for(let k=0;k<4;k++){
        const n=near[k],vote=(k%2?fx:1-fx)*(k>=2?fy:1-fy)*Math.max(.01,n.head)
        if(n.water!=='dry'&&vote>strongest){water=n.water;strongest=vote}
        if(n.water==='sea')sea+=vote
        else if(n.water==='stream')river+=vote
        else if(n.water==='shore')lake+=vote
      }
      if(sea>0&&river>0&&!lake)estuarySeaShare=sea/(sea+river)
    }
    let riverBank,sampleDepthM:number|undefined,coastalReference:number|undefined
    const coast=a.coastal||b.coastal||c.coastal||d.coastal?mix(+a.coastal,+b.coastal,+c.coastal,+d.coastal):0
    let attenuation=.30+.11*profile.site.gravel+.05*profile.site.sand
    if(coast&&(sa||sb||sc||sd)){
      // 해안에서 4px 기후 표본의 중심이 바뀌어도 광로는 같은 세계 지점의 기질을 따른다.
      attenuation=coastalAttenuation(a,b,c,d,ix,iy,mix,attenuation)
    }
    if(sa&&sb&&sc&&sd){
      riverBank=sectionBank(near,sampleSlopes,sa,sb,sc,sd,ix,iy,fx,fy,profile.site.gravel,profile.site.sand,includeShelf,attenuation,!surface)
      // 관측 모드는 노드 사이에서 보간한 관측 수심을 유지하고, 수동 모드만 단면 수심으로 덮는다.
      if(!hydraulics){
        depth=stageM===normalRiverStageM?riverBank.normalDepth:opticalRiverDepth(riverBank.depthM,attenuation)
        water=depth>0?'stream':'dry'
      }
    }else if(coast&&!hydraulics){
      const coastal=estuaryDepth(near,fx,fy,depth,attenuation,false)
      depth=coastal.optical
      sampleDepthM=depth>0?coastal.meters:0
      if(depth>0&&coast<1)sampleDepthM=profile.site.depthM+(sampleDepthM-profile.site.depthM)*coast
      if(stageM!==normalRiverStageM){
        coastalReference=estuaryDepth(near,fx,fy,mix(a.head,b.head,c.head,d.head),attenuation,true).optical
      }
    }
    if(hydraulics){
      const column=observedColumn(fx,fy),fresh=clamp(1-column.sea-column.lake,0,1)
      const shelf=riverBank?.shelf
      const depthM=Math.max(0,column.depthM-(shelf&&riverBank?fresh*(riverBank.floorM-shelf.baseFloorM):0))
      depth=Math.max(0,column.optical-fresh*(opticalRiverDepth(column.depthM,attenuation)-opticalRiverDepth(depthM,attenuation)))
      water=depthM<=0?'dry':column.sea>Math.max(fresh,column.lake)?'sea':column.lake>fresh?'shore':'stream'
      if(column.sea>0&&column.lake===0)estuarySeaShare=clamp(column.sea,0,1)
      sampleDepthM=depthM
      if(riverBank)riverBank={...riverBank,depthM}
      else if(coast)coastalReference=estuaryDepth(near,fx,fy,mix(a.head,b.head,c.head,d.head),attenuation,true).optical
    }
    const tidalBedM=a.tidalBedM!==undefined&&b.tidalBedM!==undefined&&c.tidalBedM!==undefined&&d.tidalBedM!==undefined
      ?mix(a.tidalBedM,b.tidalBedM,c.tidalBedM,d.tidalBedM):undefined
    const tidalLowM=!surface&&a.tidalLowM!==undefined&&b.tidalLowM!==undefined&&c.tidalLowM!==undefined&&d.tidalLowM!==undefined
      ?mix(a.tidalLowM,b.tidalLowM,c.tidalLowM,d.tidalLowM):undefined
    let site=profile.site
    if(!surface){
      const domain=water==='dry'?0:water==='sea'?2:1
      const depthM=riverBank?.depthM??sampleDepthM
      if(depthM!==undefined)site={...site,domain,depthM}
      else if(site.domain!==domain)site={...site,domain}
    }
    return {site,biomeBlend:profile.biomeBlend,groundColor:profile.groundColor,env:profile.env,
      depth,water,elevation:surface?0:mix(a.elevation,b.elevation,c.elevation,d.elevation),riverBank,tidalBedM,tidalLowM,estuarySeaShare,
      referenceDepth:riverBank?.normalDepth??coastalReference??(hydraulics?Math.max(0,mix(a.head,b.head,c.head,d.head)):undefined),
      turbidity:obs?mix(a.turbidity!,b.turbidity!,c.turbidity!,d.turbidity!):undefined,
      salinity:obs&&!surface?mix(a.salinity!,b.salinity!,c.salinity!,d.salinity!):undefined,
      flowX:mix(a.flowX,b.flowX,c.flowX,d.flowX),flowY:mix(a.flowY,b.flowY,c.flowY,d.flowY),
      flowEnergy:mix(a.flowEnergy??0,b.flowEnergy??0,c.flowEnergy??0,d.flowEnergy??0),
      ...(weather?{snowCover:mix(a.snowCover!,b.snowCover!,c.snowCover!,d.snowCover!),snowMm:mix(a.snowMm!,b.snowMm!,c.snowMm!,d.snowMm!),
        rainMm:mix(a.rainMm!,b.rainMm!,c.rainMm!,d.rainMm!),windEast:mix(a.windEast!,b.windEast!,c.windEast!,d.windEast!),
        windNorth:mix(a.windNorth!,b.windNorth!,c.windNorth!,d.windNorth!)}:{})}
  }
  // 물가 거리장은 퇴적 전 광학 수심과 고도만 읽으므로 단면 경사와 식생 혼합을 건너뛴다.
  let bedX=NaN,bedY=NaN,bedNodes:Node[]
  function bedSampleAt(rawX:number,rawY:number){
    const gx=wrapX(Math.floor(rawX)),gy=clamp(Math.floor(rawY),0,height-1)
    const x=warpedX(gx,gy),y=warpedY(gx,gy),u=x/step-.5,v=y/step-.5,ix=Math.floor(u),iy=Math.floor(v)
    const fx=u-ix,fy=v-iy
    if(bedX!==ix||bedY!==iy){bedNodes=cornerNodes(ix,iy);bedX=ix;bedY=iy}
    const [a,b,c,d]=bedNodes,sa=a.section,sb=b.section,sc=c.section,sd=d.section
    const mix=(p:number,q:number,r:number,s:number)=>(p+(q-p)*fx)*(1-fy)+(r+(s-r)*fx)*fy
    const elevation=mix(a.elevation,b.elevation,c.elevation,d.elevation)
    const coast=a.coastal||b.coastal||c.coastal||d.coastal?mix(+a.coastal,+b.coastal,+c.coastal,+d.coastal):0
    const head=Math.max(0,mix(a.head,b.head,c.head,d.head)),wholeBank=sa&&sb&&sc&&sd
    if(!wholeBank&&(!coast||!head))return {elevation,depth:head}
    let depthM=0
    if(wholeBank){
      const access=mix(sa.accessM,sb.accessM,sc.accessM,sd.accessM)
      const floor=mix(sa.floorM,sb.floorM,sc.floorM,sd.floorM)
      depthM=access<normalRiverStageM?Math.max(0,normalRiverStageM-floor):0
      if(depthM===0)return {elevation,depth:0}
    }
    const {gravel,sand}=climateMaterials(Math.floor(x/4),Math.floor(y/4))
    let attenuation=attenuationOf(gravel,sand)
    if(coast&&(sa||sb||sc||sd))attenuation=coastalAttenuation(a,b,c,d,ix,iy,mix,attenuation)
    const depth=wholeBank?opticalRiverDepth(depthM,attenuation):estuaryDepth(bedNodes,fx,fy,head,attenuation,stageM!==normalRiverStageM).optical
    return {elevation,depth}
  }
  // 64px 묶음 단위로 비워 인접 타일의 테 영역을 다시 쓰면서 보유량을 제한한다.
  function surfaceCache<T>(read:(x:number,y:number)=>T){
    const tiles=new Map<number,Map<number,T>>(),tile=64,columns=Math.ceil(width/tile)
    let last=NaN,points:Map<number,T>
    return (x:number,y:number)=>{
      const tx=Math.floor(x/tile),ty=Math.floor(y/tile),key=ty*columns+tx
      if(key!==last){
        let cached=tiles.get(key)
        if(!cached){cached=new Map();boundedSet(tiles,key,cached,96)}
        last=key;points=cached
      }
      const index=(y-ty*tile)*tile+x-tx*tile
      let value=points.get(index)
      if(value===undefined){value=read(x,y);points.set(index,value)}
      return value
    }
  }
  const sample:FieldSite['sample']=Object.assign((x:number,y:number)=>sampleAt(x,y,true),
    {baseBankSample:(x:number,y:number)=>sampleAt(x,y,false),bankSection,
      cachedSurfaceSample:hydraulics?undefined:surfaceCache((x,y)=>sampleAt(x,y,true,true)),
      bedSample:hydraulics?undefined:surfaceCache(bedSampleAt),surfaceSample:(x:number,y:number)=>sampleAt(x,y,true,true)})
  // 지역 습곡·층턱과 같은 층면 스칼라를 근경 픽셀 단위로 읽는다. 주향의 수직 좌표는 층면 축 둘레 각도다.
  const frame=structuralFrame(atlas.settings.seed),pixelKm=Math.PI*6371/height
  const axis=frame.normal,ref=normalized(...cross(axis,Math.abs(axis[1])<.9?[0,1,0]:[1,0,0]))
  const ref2=cross(axis,ref)
  function strata(x:number,y:number):FieldStrata{
    const lon=TAU*(wrapX(x)/width-.5),lat=Math.PI*(.5-clamp(y,0,height)/height)
    const s=structuralSection(frame,lon,lat),p=direction(lon,lat)
    return {phase:6371/11*s.phase/pixelKm,along:6371*Math.atan2(dot(p,ref2),dot(p,ref))/pixelKm,
      strikeX:s.strikeEast,strikeY:-s.strikeNorth}
  }
  function windowAt(centerX:number,centerY:number,w:number,h:number):FieldSite{
    const originX=wrapX(Math.round(centerX)-Math.floor(w/2))
    const originY=clamp(Math.round(centerY)-Math.floor(h/2),0,height-h)
    const center=sample(originX+Math.floor(w/2),originY+Math.floor(h/2))
    return {seed:atlas.detailSeed,originX,originY,env:center.env,water:center.water,site:center.site,worldWidth:width,worldHeight:height,wrapX,sample,strata}
  }
  return {sample,windowAt,width,height,wrapX}
}

/** 출발점도 시드의 실제 하천망 중 숲이 자랄 수 있는 양안에서 고른다. */
export function woodlandReach(a:ContinentalAtlas){
  const candidates:{cell:number;score:number}[]=[]
  for(let i=0;i<a.water.length;i++)if(a.rivers.active[i]&&!a.marine[i]&&a.downstream[i]>=0){
    const s=potentialFloraAt(a,i).site
    const score=1-Math.abs(s.annualC-8)/22+1.5*s.moisture-.6*s.exposure-.8*s.snow-.6*s.tide
      -.08*Math.abs(Math.log1p(Math.max(0,a.runoff[i]))-2)
    candidates.push({cell:i,score})
  }
  candidates.sort((u,v)=>v.score-u.score)
  let best=-Infinity,chosen={x:FIELD_CELL/2,y:FIELD_CELL/2,cell:0}
  for(const {cell,score} of candidates.slice(0,28)){
    const p=channelAnchor(a,cell),size=44,left=Math.floor(p.x*DETAIL-size/2),top=Math.floor(p.y*DETAIL-size/2)
    const patch=regionPatch(a,left,top,size,size,false,DETAIL,true)
    const wet=(x:number,y:number)=>Number(patch.waterKind[y*size+x]===3)
    for(let y=8;y<size-8;y+=2)for(let x=11;x<size-11;x+=2){
      if(!wet(x,y))continue
      let total=0,deep=0
      for(let dy=-6;dy<=6;dy+=2)for(let dx=-10;dx<=10;dx+=2){
        if(!wet(x+dx,y+dy))continue
        total++
        const z=patch.bank?.floor[(y+dy)*size+x+dx]
        if(z!==undefined)deep+=1-Math.exp(-Math.max(0,.22-z)/2.4)
      }
      if(total<20||total>54)continue
      // 우연히 물 한가운데를 택하지 않도록 실제 양안이 보이는 비스듬한 구간을 찾는다.
      const diag1=wet(x-9,y-6)+wet(x+9,y+6),diag2=wet(x-9,y+6)+wet(x+9,y-6)
      const flow=patch.bank,idx=y*size+x
      const diagonal=flow?Math.min(1,Math.abs(flow.tangentX[idx]*flow.tangentY[idx])*2):0
      let wooded=0
      for(const [dx,dy] of [[-9,-6],[9,6],[-9,6],[9,-6]]){
        const index=(y+dy)*size+x+dx
        if(patch.waterKind[index])continue
        const result=potentialFloraAt(a,cell,{patch,index})
        wooded+=Math.max(result.scores[1],result.scores[2],result.scores[14])
      }
      const value=.45*score+1.25*Math.abs(diag1-diag2)-3*Math.abs(total/77-.44)+5*deep/total+.39*wooded+.4*diagonal
      if(value>best){best=value;chosen={x:(left+x+.5)*FIELD_STEP,y:(top+y+.5)*FIELD_STEP,cell}}
    }
    if(best===-Infinity){const i=cell;chosen={x:p.x*FIELD_CELL,y:p.y*FIELD_CELL,cell:i}}
  }
  chosen.cell=regionCell(a,chosen.x/FIELD_CELL,chosen.y/FIELD_CELL)
  return chosen
}
