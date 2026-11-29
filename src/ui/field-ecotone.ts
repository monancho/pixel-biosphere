import type {FieldBiome,FieldSite} from './field-types.ts'
import {normalRiverStageM} from '../core/field-bank.ts'

const unit=(v:number)=>Math.max(0,Math.min(1,v))
function rise(x:number,lo:number,hi:number){
  const t=unit((x-lo)/(hi-lo))
  return t*t*(3-2*t)
}
type World=Pick<FieldSite,'seed'|'worldWidth'>
export type FieldEcotone={kind:'alpine'|'tidal';weight:number;woodland:number;height:number}

// 연결된 바다의 최저 조위보다 낮은 바닥은 씨가 자리 잡을 때 드러나지 않는다.
// 간조 바로 위의 지면은 노출 기회가 짧아 성긴 무리가 되며, 계산에는 평수위 표본을 쓴다.
export function mangroveEstablishment(b:Pick<FieldBiome,'water'|'site'|'tidalBedM'|'tidalLowM'>){
  // 본류의 평수위 물기둥은 썰물에도 남는다. 얕은 가장자리에서만 수로 안쪽으로 정착이 이어진다.
  const river=b.water==='stream'?1-rise(b.site.depthM,0,normalRiverStageM):1
  if(b.tidalBedM!==undefined&&b.tidalLowM!==undefined){
    // 바다·하천이 섞이는 픽셀은 해빈 표고가 양수라도 평수위에 해수로 덮일 수 있다.
    const floor=b.water==='sea'&&b.tidalBedM>=0?-Math.max(0,b.site.depthM):b.tidalBedM
    return river*rise(floor,b.tidalLowM,b.tidalLowM*.38)
  }
  return b.water==='sea'&&b.site.depthM>0?0:river
}

// 뿌리와 바닥이 같은 지형을 읽는다. 경도 한 바퀴에는 항상 정수 개의 군락이 들어간다.
function treeIslands(world:World,x:number,y:number,spacing:number,salt:number){
  const cols=Math.max(1,Math.round(world.worldWidth/spacing)),gx=x*cols/world.worldWidth,gy=y/spacing
  const ix=Math.floor(gx),iy=Math.floor(gy),fx=gx-ix,fy=gy-iy,u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy)
  function corner(dx:number,dy:number){
    const col=(((ix+dx)%cols)+cols)%cols
    let h=Math.imul(col^(world.seed+salt),374761393)+Math.imul(iy+dy,668265263)
    h=Math.imul(h^(h>>>13),1274126177)
    return ((h^(h>>>16))>>>0)/4294967296
  }
  return (corner(0,0)*(1-u)+corner(1,0)*u)*(1-v)+(corner(0,1)*(1-u)+corner(1,1)*u)*v
}

// 온도·풍노출·근권 두께, 민물 공급과 조석은 행성에서 받은 장기 서식 조건이다.
// 계수는 표현 범위이며 개별 수종의 내성 한계나 관측된 보편 경계 폭을 뜻하지 않는다.
export function fieldEcotone(world:World,b:Pick<FieldBiome,'site'>,x:number,y:number):FieldEcotone|undefined{
  const s=b.site
  if(s.elevationM>850&&s.warmC>1&&s.warmC<23){
    const weight=rise(s.elevationM,850,1450)*rise(s.warmC,1,6)*(1-rise(s.warmC,17,23))
      *rise(s.moisture,.17,.43)*rise(s.coverM,.018,.095)*(1-rise(s.snow,.32,.83))
      *(1-rise(s.lava,.28,.78))
    if(weight<.001)return
    const shelter=1-unit(.66*s.wind+.34*s.exposure)
    const thermal=rise(s.warmC,6,15.5)
    const soil=rise(s.coverM,.038,.44)
    const forest=.55*thermal+.25*soil+.25*shelter+.09*s.aspectWarmth-.13*s.snow
    const island=.76*treeIslands(world,x,y,106,6133)+.24*treeIslands(world,x,y,39,6137)
    const woodland=rise(forest+.77*(island-.50),.36,.78)
    const height=unit(.16+.51*thermal+.18*soil+.18*shelter-.13*s.snow)
    return {kind:'alpine',weight,woodland,height}
  }
  if(s.coast<.08||s.coldC<5||s.elevationM>22||s.elevationM< -3||s.salineBasin>.70)return
  const wetness=Math.max(s.fresh,.95*s.ponding)
  const weight=rise(s.coast,.08,.48)*rise(s.coldC,5,13)*rise(s.moisture,.22,.50)
    *rise(wetness,.16,.45)*(1-rise(s.elevationM,11,22))*rise(s.elevationM,-3,-.6)
    *(1-rise(s.rockBed,.29,.70))*(1-rise(s.sand,.59,.88))*(1-rise(s.slope,.26,.63))
  if(weight<.001)return
  const creek=s.tide*(1-.36*s.fresh)+.16*s.coast-.10*s.ponding
  const patch=treeIslands(world,x,y,78,4217)-.5
  const woodland=rise(creek+.18*patch,.17,.61)
  return {kind:'tidal',weight,woodland,height:.46+.50*woodland}
}
