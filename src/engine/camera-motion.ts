import {GLOBE_LEVEL,VIEW_HEIGHT,VIEW_WIDTH,WORLD_HEIGHT,WORLD_WIDTH,mod,type Camera} from './grid.ts'
import {MORPH_END,globeProjection,longitudeScale} from './globe-frame.ts'

const tau=2*Math.PI
const rho=Math.SQRT2
const wrapDelta=(d:number,period:number)=>mod(d+period/2,period)-period/2
const clamp=(n:number,min:number,max:number)=>Math.min(max,Math.max(min,n))
type Offset={x:number;y:number}
type Vector=[number,number,number]

export function cameraFlight(from:Camera,to:Camera){
  const dx=wrapDelta(to.x-from.x,WORLD_WIDTH),dy=wrapDelta(to.y-from.y,2*WORLD_HEIGHT)
  const fx=wrapDelta(to.x-WORLD_WIDTH/2-from.x,WORLD_WIDTH),fy=wrapDelta(-1-to.y-from.y,2*WORLD_HEIGHT)
  const [x,y]=Math.hypot(dx,dy)<=Math.hypot(fx,fy)?[dx,dy]:[fx,fy]
  const distance=Math.hypot(x,y),w0=VIEW_WIDTH*2**from.level,w1=VIEW_WIDTH*2**to.level
  const b=(sign:number,width:number)=>(w1*w1-w0*w0+sign*4*distance*distance)/(4*width*distance)
  const r0=distance>1e-6?-Math.asinh(b(1,w0)):0
  const span=distance>1e-6?-Math.asinh(b(-1,w1))-r0:Math.log(w1/w0)
  const duration=clamp(740*Math.abs(span)/rho,460,2200)
  function sample(progress:number):Camera{
    if(progress<=0)return {...from}
    if(progress>=1)return {x:mod(from.x+x,WORLD_WIDTH),y:mod(from.y+y,2*WORLD_HEIGHT),level:to.level}
    const r=r0+span*progress
    const width=distance>1e-6?w0*Math.cosh(r0)/Math.cosh(r):w0*Math.exp(r)
    // van Wijk–Nuij의 tanh 차를 정리해 짧은 이동에서도 소수 정밀도를 유지한다.
    const advance=distance>1e-6?w0*Math.sinh(r-r0)/(2*Math.cosh(r)*distance):progress
    return {x:mod(from.x+x*advance,WORLD_WIDTH),y:mod(from.y+y*advance,2*WORLD_HEIGHT),
      level:clamp(Math.log2(width/VIEW_WIDTH),0,GLOBE_LEVEL)}
  }
  return {duration,sample}
}

function normal(lon:number,lat:number):Vector{
  const c=Math.cos(lat)
  return [c*Math.cos(lon),Math.sin(lat),c*Math.sin(lon)]
}

// 지구본 합성에 사용되는 표면 광선을 화면 좌표에서 재현한다.
export function surfaceRay(camera:Camera,offset:Offset,height=VIEW_HEIGHT){
  const {angle,flat}=globeProjection(camera.level,height)
  const sphere=1-flat
  const distance=Math.hypot(offset.x,offset.y)*angle
  if(distance>1)return
  const x=offset.x*angle,y=offset.y*angle,z=Math.sqrt(Math.max(0,1-x*x-y*y))
  const lon=(camera.x/WORLD_WIDTH-.5)*tau,lat=(.5-camera.y/WORLD_HEIGHT)*Math.PI
  const c=normal(lon,lat),e=normal(lon+Math.PI/2,0),n=normal(lon,lat+Math.PI/2)
  const p=normal(lon+offset.x*angle*longitudeScale(camera),lat-offset.y*angle)
  const ray=p.map((value,i)=>flat*value+sphere*(z*c[i]+x*e[i]-y*n[i]))
  return {lon:Math.atan2(ray[2],ray[0]),lat:Math.atan2(ray[1],Math.hypot(ray[0],ray[2]))}
}

export function zoomAtCursor(camera:Camera,level:number,offset:Offset){
  const scale=2**camera.level-2**level
  const next={x:camera.x,y:camera.y+offset.y*scale,level}
  next.x+=offset.x*(2**camera.level*longitudeScale(camera)-2**level*longitudeScale(next))
  if(Math.max(camera.level,level)>MORPH_END){
    const anchor=surfaceRay(camera,offset)
    if(!anchor||!surfaceRay({...camera,level},offset))return {...camera,level}
    next.x=camera.x;next.y=camera.y
    for(let i=0;i<6;i++){
      const ray=surfaceRay(next,offset),dyRay=surfaceRay({...next,y:next.y+2},offset)
      if(!ray||!dyRay)break
      const dLat=anchor.lat-ray.lat,dLon=wrapDelta(anchor.lon-ray.lon,tau)
      if(Math.hypot(dLat,dLon)<1e-7)break
      const slope=(dyRay.lat-ray.lat)/2
      if(Math.abs(slope)<1e-7)break
      const dy=clamp(dLat/slope,-WORLD_HEIGHT/8,WORLD_HEIGHT/8)
      next.y+=dy
      next.x+=(dLon-dy*wrapDelta(dyRay.lon-ray.lon,tau)/2)*WORLD_WIDTH/tau
    }
  }
  return {...next,x:mod(next.x,WORLD_WIDTH),y:mod(next.y,2*WORLD_HEIGHT)}
}

export function dragCamera(camera:Camera,from:Offset,to:Offset,level=camera.level){
  const oldScale=2**camera.level,nextScale=2**level
  const next={x:camera.x,y:camera.y+from.y*oldScale-to.y*nextScale,level}
  next.x+=from.x*oldScale*longitudeScale(camera)-to.x*nextScale*longitudeScale(next)
  if(Math.max(camera.level,level)>MORPH_END){
    const before=globeProjection(camera.level).angle,after=globeProjection(level).angle
    const fallback={x:camera.x+(from.x*before-to.x*after)*WORLD_WIDTH/tau,
      y:camera.y+(from.y*before-to.y*after)*WORLD_HEIGHT/Math.PI,level}
    const anchor=surfaceRay(camera,from)
    Object.assign(next,fallback)
    if(anchor){
      for(let i=0;i<8;i++){
        const ray=surfaceRay(next,to),dyRay=surfaceRay({...next,y:next.y+2},to)
        if(!ray||!dyRay)break
        const dLat=anchor.lat-ray.lat,dLon=wrapDelta(anchor.lon-ray.lon,tau)
        if(Math.hypot(dLat,dLon)<1e-7)break
        const slope=(dyRay.lat-ray.lat)/2
        if(Math.abs(slope)<1e-7)break
        const dy=clamp(dLat/slope,-WORLD_HEIGHT/16,WORLD_HEIGHT/16)
        next.y+=dy
        next.x+=(dLon-dy*wrapDelta(dyRay.lon-ray.lon,tau)/2)*WORLD_WIDTH/tau
      }
      const ray=surfaceRay(next,to)
      if(!ray||Math.abs(anchor.lat-ray.lat)>1e-4)Object.assign(next,fallback)
    }
  }
  return {...next,x:mod(next.x,WORLD_WIDTH),y:mod(next.y,2*WORLD_HEIGHT)}
}

export function cameraVelocity(previous:number,target:number,dt:number){
  const value=target+(previous-target)*Math.exp(-dt*(target?12:17))
  return Math.abs(value)<.08?0:value
}
