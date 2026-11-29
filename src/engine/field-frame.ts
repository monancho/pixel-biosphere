import {skyAt} from '../core/planet-clock.ts'
import {direction,TAU} from '../core/sphere.ts'
import type {FieldLight} from '../ui/field-types.ts'
import {DEFAULT_SEASON_DAY,WORLD_WIDTH,WORLD_HEIGHT,mod,type Camera} from './grid.ts'
import {unit} from './field-material.ts'
import {smooth,type WeatherSample} from './weather.ts'

export const POINTER_SLOTS=8
export const POINTER_LIFETIME=1.45
export type PointerImpulse={x:number;y:number;age:number;strength:number;dx:number;dy:number;speed:number}
export type PointerSnapshot={count:number;slots:readonly PointerImpulse[]}

export type FrameLight={light:FieldLight;snow:number;windEast:number;windNorth:number}
export type FieldFrame=FrameLight&{
  waterTime:number;windTime:number;windOn:boolean;seedPhase:number;pointer?:PointerSnapshot
}
const declination=skyAt(DEFAULT_SEASON_DAY,0).declination
const sinDec=Math.sin(declination),cosDec=Math.cos(declination)
export const localSolarHour=(hour:number,x:number)=>mod(hour+24*(x/WORLD_WIDTH-.5),24)
export const planetHour=(local:number,x:number)=>local-24*(x/WORLD_WIDTH-.5)
export const sunDirection=(hour:number)=>direction((12-hour)*TAU/24,declination)

export function createPointerTrail(){
  const slots:PointerImpulse[]=Array.from({length:POINTER_SLOTS},()=>({x:0,y:0,age:0,strength:0,dx:0,dy:0,speed:0}))
  let cursor=0,lastX=NaN,lastY=NaN,activeId:number|undefined
  let camX=NaN,camY=NaN
  let count=0

  function emit(x:number,y:number,dx:number,dy:number,speed:number){
    const s=slots[cursor]
    s.x=x;s.y=y;s.age=0;s.strength=speed;s.dx=dx;s.dy=dy;s.speed=speed
    cursor=(cursor+1)%POINTER_SLOTS
    count=slots.reduce((n,item)=>n+(item.strength>0?1:0),0)
  }

  return {
    down(id:number,x:number,y:number){
      activeId=id;lastX=x;lastY=y
    },
    move(id:number,x:number,y:number){
      if(activeId!==undefined&&activeId!==id)return false
      if(!Number.isFinite(lastX)){lastX=x;lastY=y;return false}
      const vx=x-lastX,vy=y-lastY,dist=Math.hypot(vx,vy)
      if(dist<2.0)return false
      const dx=vx/dist,dy=vy/dist
      const speed=Math.max(.45,Math.min(1,dist/10))
      const steps=Math.min(3,Math.max(1,Math.floor(dist/14)))
      for(let i=1;i<=steps;i++){
        const t=i/steps
        emit(lastX+vx*t,lastY+vy*t,dx,dy,speed)
      }
      lastX=x;lastY=y
      return true
    },
    up(id?:number){
      if(id===undefined||activeId===id){activeId=undefined;lastX=NaN;lastY=NaN}
    },
    clear(){
      for(const s of slots)s.strength=0
      count=0;lastX=NaN;lastY=NaN;activeId=undefined;camX=NaN;camY=NaN
    },
    active:()=>count>0,
    step(dt:number,camera:Camera):PointerSnapshot|undefined{
      if(camera.level>=1){
        if(count>0)this.clear()
        camX=NaN;camY=NaN
        return undefined
      }
      let shiftX=0,shiftY=0
      if(Number.isFinite(camX)){
        const scale=2**camera.level
        let dx=camera.x-camX
        if(dx>WORLD_WIDTH*.5)dx-=WORLD_WIDTH
        else if(dx<-WORLD_WIDTH*.5)dx+=WORLD_WIDTH
        const dy=camera.y-camY
        if(Math.abs(dx)<WORLD_WIDTH*.25&&Math.abs(dy)<WORLD_HEIGHT*.25){
          shiftX=dx/scale;shiftY=dy/scale
        }
      }
      camX=camera.x;camY=camera.y
      let alive=0
      for(const s of slots){
        if(s.strength<=0)continue
        s.x-=shiftX;s.y-=shiftY
        s.age+=dt
        if(s.age>=POINTER_LIFETIME)s.strength=0
        else alive++
      }
      count=alive
      return alive>0?{count:alive,slots}:undefined
    },
  }
}

export function fieldLight(hour:number,x:number,y:number,weather:WeatherSample):FrameLight{
  const angle=(localSolarHour(hour,x)-12)*TAU/24
  const lat=(.5-y/WORLD_HEIGHT)*Math.PI
  const meridian=cosDec*Math.cos(angle)
  const up=meridian*Math.cos(lat)+sinDec*Math.sin(lat)
  const {cloud,fog,rain,snow,windEast,windNorth}=weather
  const day=smooth((up+.18)/.32),night=1-day
  const warmth=unit((.38-up)/.40)*smooth((up+.09)/.16)
  const beam=(1-.57*cloud)*(1-.65*fog)
  const power=smooth((up+.025)/.145)*.84*beam
  const ambient=.44+day*(.56-.28*cloud)-.06*night*cloud
  const directShare=unit(1-.6*cloud-.40*fog)
  const light:FieldLight={x:-cosDec*Math.sin(angle),y:up,z:meridian*Math.sin(lat)-sinDec*Math.cos(lat),power,ambient,
    atmosphere:{direct:power,diffuse:ambient,directShare,beam,warmth,cloud,
      extinction:.0048*fog,fog,rain:9*rain,
      sunTint:[.72*(1+.48*warmth),.67*(1+.08*warmth),.56*(1-.46*warmth)],
      ambientTint:[.68-.28*night,.71-.15*night,.74+.12*night],
      haze:[68+95*day,80+98*day,114+69*day],
      skyTint:[156+23*warmth-46*night,182-3*warmth-32*night,175-17*warmth+18*night],
      fordSkyTint:[166+22*warmth-48*night,192-4*warmth-34*night,189-20*warmth+16*night],
      glintTint:[244+10*warmth,238-17*warmth,208-67*warmth],
    }}
  return {light,snow:42*snow,windEast,windNorth}
}
