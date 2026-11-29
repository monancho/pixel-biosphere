import { direction,mod,TAU,type Vec3 } from './sphere.ts'
import { DAYS_PER_YEAR, WEATHER } from './balance.ts'

const tilt=23.44*Math.PI/180,month=29.5*24
/** 관측일은 24시간, 태양의 남중 간격은 22.5시간이다. 방향은 행성 고정 좌표계다. */
export function skyAt(day:number,hour:number){
  const hours=(day-1)*24+hour,orbit=TAU*hours/(DAYS_PER_YEAR*24)
  const declination=Math.asin(Math.sin(tilt)*Math.sin(orbit))
  const sunLon=mod(-1.0-TAU*hours/WEATHER.solarDayHours+Math.PI,TAU)-Math.PI
  const phase=TAU*mod(hours/month,1),moonOrbit=orbit+phase
  const moonDecl=Math.asin(Math.sin(tilt)*Math.sin(moonOrbit))+.085*Math.sin(moonOrbit-.6)
  const rightAscension=(e:number)=>Math.atan2(Math.cos(tilt)*Math.sin(e),Math.cos(e))
  const moonLon=sunLon+rightAscension(moonOrbit)-rightAscension(orbit)
  const sun=direction(sunLon,declination),moon=direction(moonLon,moonDecl)
  const alignment=sun[0]*moon[0]+sun[1]*moon[1]+sun[2]*moon[2]
  return {sun,moon,declination,sunLon,moonLon,phase:phase/TAU,illuminated:(1-alignment)/2}
}
const solarTideM=.24,lunarTideM=.53
export function tidalGain(depthM:number,inlet:number){
  const shelf=1/(1+depthM/180)
  return .52+shelf*(.5+.8*inlet)
}
// 태양과 달이 모두 지평선에 있을 때의 이론 하한. 실제 지점의 매일 간조는 이보다 높을 수 있다.
export function lowestEquilibriumTideM(gain:number){return -(solarTideM+lunarTideM)*gain}
export function equilibriumTide(x:number,y:number,z:number,sun:Vec3,moon:Vec3){
  const a=x*sun[0]+y*sun[1]+z*sun[2],b=x*moon[0]+y*moon[1]+z*moon[2]
  return solarTideM*(3*a*a-1)+lunarTideM*(3*b*b-1)
}

