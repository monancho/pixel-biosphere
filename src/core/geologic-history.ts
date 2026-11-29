import type { Settings } from './types.ts'
import type { FormationStep } from './tectonics.ts'
import { randomSource,seedHash } from './random.ts'
import { regionNoise } from './detail-noise.ts'
import { cellAngles,direction,dot,mod,TAU,type Vec3 } from './sphere.ts'

// 색은 도트 팔레트 제안값, 투수성과 풍화계수는 비교 실험용 상대값이다.
export const lithologies=[
  {name:'화강암',rgb:[153,148,140],permeability:.12,weathering:.0018,gravel:.56,fines:.12},
  {name:'현무암',rgb:[91,94,98],permeability:.18,weathering:.0041,gravel:.42,fines:.26},
  {name:'석회암',rgb:[172,165,142],permeability:.54,weathering:.0057,gravel:.34,fines:.15},
  {name:'대리암',rgb:[187,180,170],permeability:.10,weathering:.0028,gravel:.48,fines:.16},
  {name:'사암',rgb:[170,135,100],permeability:.65,weathering:.0048,gravel:.12,fines:.09},
  {name:'이암',rgb:[122,115,105],permeability:.05,weathering:.0062,gravel:.09,fines:.56},
  {name:'편마암',rgb:[137,130,130],permeability:.08,weathering:.0022,gravel:.53,fines:.19},
] as const
const unit=(x:number)=>Math.min(1,Math.max(0,x))
export function surfaceExposure(coverDepthM:number){return Math.exp(-Math.max(0,coverDepthM)/.32)}
export function surfaceWetness(soilSaturation:number,recentRainMm:number,exposure:number){
  return unit(.68*unit(soilSaturation)*(1-.55*unit(exposure))+(1-Math.exp(-Math.max(0,recentRainMm)/5))*(.32+.55*unit(exposure)))
}

/** 한 층면을 구면에서 연속인 스칼라장으로 만들고 그 등치선의 접선을 주향으로 쓴다. */
export function structuralFrame(seed:string){
  const rng=randomSource({rngState:seedHash('층서/'+seed)})
  const axis=()=>direction(TAU*rng(),Math.asin(2*rng()-1))
  return {normal:axis(),bend:axis(),phase:TAU*rng()}
}
export function structuralSection(frame:ReturnType<typeof structuralFrame>,lon:number,lat:number){
  const p=direction(lon,lat),bend=3.7*dot(p,frame.bend)+frame.phase
  const phase=11*(dot(p,frame.normal)+.19*Math.sin(bend))
  const curve=.19*3.7*Math.cos(bend)
  const grad:Vec3=[frame.normal[0]+curve*frame.bend[0],frame.normal[1]+curve*frame.bend[1],frame.normal[2]+curve*frame.bend[2]]
  const sinLon=Math.sin(lon),cosLon=Math.cos(lon),sinLat=Math.sin(lat),cosLat=Math.cos(lat)
  const east=-sinLon*grad[0]+cosLon*grad[2],north=-sinLat*cosLon*grad[0]+cosLat*grad[1]-sinLat*sinLon*grad[2]
  const length=Math.hypot(east,north)
  return {phase,strikeEast:length>1e-8?north/length:1,strikeNorth:length>1e-8?-east/length:0}
}
type CrustFacies={province:Uint8Array;uplift:Float32Array;volcanic:Float32Array;subsidence:Float32Array;sediment:Float32Array}

export function applyGeologicHistory(cfg:Settings,step:FormationStep,facies:CrustFacies,formerSea:Uint8Array){
  const {width:w,height:h}=cfg,n=w*h,arr=()=>new Float32Array(n),seed=seedHash('빙식과 암상/'+cfg.seed)
  const frame=structuralFrame(cfg.seed),source=step.elevation.slice()
  const lithology=new Uint8Array(n),coverDepthM=arr(),permeability=arr(),fracture=arr()
  const strikeEast=arr(),strikeNorth=arr(),dipDegrees=arr(),faultOffsetM=arr(),foldReliefM=arr(),glacialErosionM=arr()
  const centers=step.plates.map(a=>direction((a.x-.5)*TAU,(.5-a.y)*Math.PI))
  const northStep=Math.max(1,Math.round(h/76))
  for(let i=0;i<n;i++){
    const {lon,lat}=cellAngles(i,w,h),p=direction(lon,lat),s=structuralSection(frame,lon,lat)
    const climateNoise=regionNoise(3*p[0],3*p[1],3*p[2],seed)
    let nearest=-2,second=-2,firstId=-1,secondId=-1
    for(let id=0;id<centers.length;id++){
      const affinity=dot(p,centers[id])
      if(affinity>nearest){second=nearest;secondId=firstId;nearest=affinity;firstId=id}
      else if(affinity>second){second=affinity;secondId=id}
    }
    const margin=nearest-second,edge=Math.exp(-22*margin),deformation=unit(.28*facies.uplift[i]+.60*facies.subsidence[i]+.16)
    const bedding=Math.sin(s.phase),basin=unit(facies.sediment[i]),heat=unit(facies.volcanic[i]*.90)
    const deposited=facies.province[i]===1||facies.sediment[i]>.86+.24*climateNoise
    const precursorCarbonate=(deposited||formerSea[i]!==0)&&Math.sin(s.phase*.62+frame.phase)>.12
    const metamorphic=facies.province[i]===2||(facies.uplift[i]>.45&&heat>.20&&(deposited||formerSea[i]!==0))
    let rock=0
    if(facies.province[i]===3)rock=1
    else if(metamorphic)rock=precursorCarbonate?3:6
    else if(heat>.31+.11*climateNoise&&facies.subsidence[i]>.07)rock=1
    else if(deposited)rock=precursorCarbonate?2:bedding>0?4:5
    lithology[i]=rock;strikeEast[i]=s.strikeEast;strikeNorth[i]=s.strikeNorth
    dipDegrees[i]=4+48*deformation*(.35+.65*Math.abs(Math.cos(s.phase)))
    fracture[i]=unit(edge*deformation+.25*unit(facies.uplift[i]*.48))
    permeability[i]=unit(lithologies[rock].permeability+(rock===2?.44:.27)*fracture[i]+(rock===1?.09:0)*heat)

    const y=Math.floor(i/w),x=i%w,eastStep=Math.max(1,Math.min(Math.floor(w/8),Math.round(w/(152*Math.max(.1,Math.cos(lat))))))
    const east=source[y*w+mod(x+eastStep,w)],west=source[y*w+mod(x-eastStep,w)]
    const north=source[Math.max(0,y-northStep)*w+x],south=source[Math.min(h-1,y+northStep)*w+x]
    const height=source[i]*(source[i]<0?5500:4800)
    const valley=unit(Math.max(0,Math.min(east,west)-source[i],Math.min(north,south)-source[i])*13)
    const relief=unit((Math.max(east,west,north,south)-Math.min(east,west,north,south))*4)
    const pastCold=unit((Math.abs(Math.sin(lat))*24+Math.max(0,height)*.0057-(cfg.baseTemp+4))/8)
    const iceSupply=unit(.62+climateNoise*.95)
    // 해안 격자의 해륙 분류와 해수면을 보존하면서, 침식된 최종 고도로 배수를 다시 만든다.
    const land=step.marine[i]?0:unit(Math.max(0,height)/360)
    const fault=land*105*edge*deformation*Math.tanh(48*margin)*(firstId<secondId?1:-1)
    const fold=land*58*deformation*bedding
    const ice=land*145*pastCold*iceSupply*valley
    foldReliefM[i]=fold;faultOffsetM[i]=fault;glacialErosionM[i]=ice
    if(land>0)step.elevation[i]=source[i]+(fold+fault-ice)/4800
    coverDepthM[i]=Math.max(.005,(.035+.94*basin+.14*(climateNoise+.5))*(1-.82*relief)*(1-.65*unit(ice/70)))
  }
  return {lithology,coverDepthM,permeability,fracture,strikeEast,strikeNorth,dipDegrees,faultOffsetM,foldReliefM,glacialErosionM}
}
