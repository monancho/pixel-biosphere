import type {WeatherSample} from './weather.ts'
import {GLOBAL_REGION,GLOBE_LEVEL} from './grid.ts'
import {unit} from './field-material.ts'

export const ambientTracks=['wind','river','birds','night','rain'] as const
export type AmbientGains=Record<typeof ambientTracks[number],number>
export type AmbientScene={level:number;local:number;water:number;vegetation:number}&Pick<WeatherSample,'rain'|'snow'|'fog'>

function fade(value:number,from:number,to:number){
  const t=unit((value-from)/(to-from))
  return t*t*(3-2*t)
}

export function ambientGains({level,local,water,vegetation,rain,snow,fog}:AmbientScene):AmbientGains{
  const ground=1-fade(level,1,GLOBE_LEVEL-1)
  const weatherWind=Math.max(snow,.7*fog)
  const day=fade(Math.min(local,24-local),5,8)
  const wildlife=ground*fade(vegetation,.03,.65)*(1-.68*rain)*(1-.80*snow)*(1-.35*fog)
  return {
    wind:.028+.060*(1-ground)+.068*ground*weatherWind,
    river:.10*ground*(1-.65*fade(level,3,GLOBAL_REGION))*fade(water,0,.55)*(1-.28*rain),
    birds:.076*wildlife*day,
    night:.084*wildlife*(1-day),
    rain:.10*ground*fade(rain,.04,.80),
  }
}
