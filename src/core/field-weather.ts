import type {EnvironmentFrame} from './abiotic.ts'
import type {ContinentalAtlas} from './continental.ts'
import type {FloraSite} from './potential-flora.ts'
import type {FieldAtmosphere,FieldLight,FieldSite} from '../ui/field-types.ts'
import {DAYS_PER_YEAR} from './balance.ts'
import {shortwave} from './atmosphere-optics.ts'
import {solarFlux} from './column-energy.ts'
import {skyAt} from './planet-clock.ts'
import {hourValue} from './planet-model.ts'
import {TAU,mod} from './sphere.ts'
import {newAirLight,sampleAirLight,viewAtmosphere} from '../ui/atmosphere-light.ts'

export type FieldObservation={atlas:ContinentalAtlas;frame:EnvironmentFrame;hour:number}
const unit=(v:number)=>Math.max(0,Math.min(1,v))
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const airScratch=newAirLight()

// 관찰자는 남쪽에서 북쪽을 내려다본다. x는 동쪽, y는 천정, z는 남쪽이다.
export function observedLight({frame,hour}:FieldObservation,lon:number,lat:number,cell:number):FieldLight {
  const sky=skyAt(frame.day,hour),[sx,sy,sz]=sky.sun,[mx,my,mz]=sky.moon
  const cosLon=Math.cos(lon),sinLon=Math.sin(lon),cosLat=Math.cos(lat),sinLat=Math.sin(lat)
  const meridian=sx*cosLon+sz*sinLon
  const x=-sx*sinLon+sz*cosLon,y=meridian*cosLat+sy*sinLat
  const z=meridian*sinLat-sy*cosLat
  const moonUp=Math.max(0,(mx*cosLon+mz*sinLon)*cosLat+my*sinLat),moon=moonUp*sky.illuminated
  const cloud=frame.planet?.hours.length?unit(hourValue(frame.planet.hours,'cloud',cell,hour)):0
  const rain=Math.max(0,frame.rain[cell]??0)
  const fields=viewAtmosphere(frame.planet?.atmosphereHours,hour)
  let direct=0,diffuse=0,beam=0,fog=0,extinction=.00005
  let hazeRaw:[number,number,number]=[120,128,136]
  if(fields){
    sampleAirLight(airScratch,fields,cell,cell,cell,cell,0,0,y,moon,1)
    const rawD=fields.direct[cell],rawS=fields.diffuse[cell]
    const scale=Math.min(1,Math.max(0,y)/Math.max(.00001,rawD+rawS))
    direct=rawD*scale;diffuse=rawS*scale;beam=airScratch.beam
    fog=airScratch.fog;extinction=airScratch.extinction
    hazeRaw=[airScratch.hazeRed,airScratch.hazeGreen,airScratch.hazeBlue]
  }else{
    const rad=shortwave(y,cloud)
    direct=rad.directHorizontal/solarFlux;diffuse=rad.diffuseHorizontal/solarFlux
    beam=unit(direct/.46)
  }
  const total=direct+diffuse
  const directShare=total>1e-5?unit(direct/total):0
  const warmth=unit((.38-y)/.40)
  const daylight=unit((y+.11)/.40)
  // 저각에서 직달광이 수평 입사각으로 이중 감쇠되지 않게 맑은 날 빔 세기를 보존하고, 흐린 날·짙은 안개엔 직달 비중을 낮춘다.
  const sunLift=y>0?unit((y+.015)/.12):0
  const fogScatter=unit((fog-.24)/.36)
  const clearBeam=Math.max(directShare,unit(1-.88*cloud))*(1-.35*fogScatter)
  const power=y<=0?0:unit(sunLift*(1-.82*cloud)*(1-.30*fogScatter)*(.55+.45*clearBeam))
  const overcast=unit((cloud-.25)/.65)
  // 흐린 날 열린 하늘의 확산광은 밝게 유지하고, 맑은 새벽·저녁의 그늘은 조금 더 깊게 둔다.
  const twilightDepth=warmth*(1-.75*cloud)*(1-.7*fogScatter)*unit(y/.25)
  const ambient=unit(.13+.78*daylight+.22*cloud*daylight-.10*twilightDepth+.045*(1-daylight)*sky.illuminated)

  const sunAbove=unit((y+.03)/.07)
  const sunWarm=warmth*(1-.68*cloud)*sunAbove
  const coolShade=warmth*(1-.62*cloud)*sunAbove
  const night=1-daylight
  // 맑은 한낮(warmth=0, overcast=0)에서는 기존 여울 틴트와 일치한다.
  let sunR=.72*(1+.48*sunWarm),sunG=.67*(1+.08*sunWarm),sunB=.56*(1-.46*sunWarm)
  let ambR=.68*(1-.07*coolShade-.10*night),ambG=.71*(1-.01*coolShade-.02*night),ambB=.74*(1+.09*coolShade+.14*night)
  // 흐린 날에는 직달광과 하늘빛의 스펙트럼 차이가 줄고 고른 확산광 쪽으로 수렴한다.
  sunR=mix(sunR,.70,overcast*.78);sunG=mix(sunG,.71,overcast*.78);sunB=mix(sunB,.72,overcast*.78)
  ambR=mix(ambR,.70,overcast*.65);ambG=mix(ambG,.71,overcast*.65);ambB=mix(ambB,.72,overcast*.65)

  const skyWarm=sunWarm*unit((y+.04)/.14)
  const skyTint:[number,number,number]=[
    mix(mix(156,198,skyWarm*.55),178,overcast*.55),
    mix(mix(182,174,skyWarm*.35),184,overcast*.55),
    mix(mix(175,144,skyWarm*.55),188,overcast*.55),
  ]
  const fordSkyTint:[number,number,number]=[
    mix(mix(166,206,skyWarm*.55),182,overcast*.55),
    mix(mix(192,182,skyWarm*.35),188,overcast*.55),
    mix(mix(189,152,skyWarm*.55),192,overcast*.55),
  ]
  const glintTint:[number,number,number]=[
    mix(238*(1+.06*sunWarm),216,overcast*.6),
    mix(232*(1-.07*sunWarm),218,overcast*.6),
    mix(197*(1-.36*sunWarm),220,overcast*.6),
  ]
  // sampleAirLight의 안개 색도를 유지하되 노출 적응된 낮·새벽·밤 밝기로 맞춘다.
  const rawLuma=Math.max(1,.2126*hazeRaw[0]+.7152*hazeRaw[1]+.0722*hazeRaw[2])
  const fogDay=unit((y+.03)/.12)
  const targetHazeLuma=mix(20+8*sky.illuminated,mix(144,168,unit(y/.26)),fogDay)
  const hazeScale=targetHazeLuma/rawLuma
  const haze:[number,number,number]=[
    Math.min(232,mix(hazeRaw[0]*hazeScale,targetHazeLuma*(1+.10*sunWarm-.12*night),.40*(1-overcast))),
    Math.min(234,hazeRaw[1]*hazeScale),
    Math.min(238,mix(hazeRaw[2]*hazeScale,targetHazeLuma*(1-.12*sunWarm+.18*night),.40*(1-overcast))),
  ]
  const atmosphere:FieldAtmosphere={
    direct,diffuse,directShare,beam,warmth,cloud,fog,extinction,rain,haze,
    sunTint:[sunR,sunG,sunB],ambientTint:[ambR,ambG,ambB],skyTint,fordSkyTint,glintTint,
  }
  return {x,y,z,power,ambient,atmosphere}
}

export function fieldSeason(day:number,lat:number,site:FloraSite,soilPercent?:number){
  const phase=mod((day-1)/DAYS_PER_YEAR+(lat<0?.5:0),1)
  const range=unit((site.warmC-site.coldC)/28)
  const strength=unit(Math.abs(Math.sin(lat))*.76+range*.32)
  const dryness=soilPercent===undefined?unit(1-site.moisture):unit(1-soilPercent/100)
  return {phase,strength,dryness}
}

export function fieldAddress(x:number,y:number,width:number,height:number,atlas:ContinentalAtlas){
  const u=mod(x,width)/width,v=unit(y/height)
  return {lon:(u-.5)*TAU,lat:(.5-v)*Math.PI,
    cell:Math.min(atlas.height-1,Math.floor(v*atlas.height))*atlas.width+Math.floor(u*atlas.width)}
}

export function seasonSampler(atlas:ContinentalAtlas,site:FieldSite,day:number,frame?:EnvironmentFrame){
  // 날짜와 관측 프레임을 함께 달아 지면 타일 캐시가 계절이 바뀐 타일을 다시 그리게 한다.
  return Object.assign((x:number,y:number)=>{
    const geo=fieldAddress(x,y,site.worldWidth,site.worldHeight,atlas)
    return fieldSeason(day,geo.lat,site.sample(x,y).site,frame?.soil[geo.cell])
  },{day,frame})
}
