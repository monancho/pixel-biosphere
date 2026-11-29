import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { regionCell,regionNoise } from '../core/region.ts'
import { mod,TAU } from '../core/sphere.ts'

const unit=(x:number)=>Math.max(0,Math.min(1,x))
export function blend4(a:Float32Array,i:number,j:number,k:number,l:number,x:number,y:number){
  const top=a[i]+x*(a[j]-a[i]),bottom=a[k]+x*(a[l]-a[k])
  return top+y*(bottom-top)
}
const terrainCache=new WeakMap<ContinentalAtlas,ReturnType<typeof makeRelief>>()
function makeRelief(a:ContinentalAtlas){
  const east=new Float32Array(a.elevation.length),north=new Float32Array(east.length)
  const valleyFloor=new Float32Array(east.length)
  for(let y=0;y<a.height;y++)for(let x=0;x<a.width;x++){
    const i=y*a.width+x
    const sample=(dx:number,dy:number)=>Math.max(0,a.elevation[regionCell(a,x+dx,y+dy)])
    const ew=(sample(-2,0)-sample(2,0))*.25,ns=(sample(0,2)-sample(0,-2))*.25
    east[i]=Math.max(-55,Math.min(55,ew*320/Math.max(.25,Math.cos(Math.PI*((y+.5)/a.height-.5)))))
    north[i]=Math.max(-55,Math.min(55,ns*320))
    // 골안개가 머무를 낮은 지표를 추정한다. 해안의 바다는 해수면에서,
    // 내륙 분지는 실제 바닥에서 시작하며 산등성이 양쪽의 낮은 지표를 잇는다.
    const floor=(dx:number,dy:number)=>{
      const id=regionCell(a,x+dx,y+dy)
      return a.marine[id]?0:a.elevation[id]
    }
    valleyFloor[i]=Math.min(floor(0,0),(floor(-1,0)+floor(1,0))*.5,(floor(0,-1)+floor(0,1))*.5)
  }
  return {east,north,valleyFloor}
}
export function broadRelief(a:ContinentalAtlas){
  let saved=terrainCache.get(a)
  if(!saved){saved=makeRelief(a);terrainCache.set(a,saved)}
  return saved
}

const W=768,H=W/2
function makeCloudGrain(seed:number){
  const grain=new Float32Array(W*H),secondary=new Float32Array(W*H),cloud=new Float32Array(W*H)
  for(let y=0;y<H;y++){
    const lat=(.5-(y+.5)/H)*Math.PI,cl=Math.cos(lat),sl=Math.sin(lat)
    for(let x=0;x<W;x++){
      const lon=((x+.5)/W-.5)*TAU,wx=cl*Math.cos(lon),wz=cl*Math.sin(lon),i=y*W+x
      const bend=4*regionNoise(wx*4,sl*4,wz*4,seed+11)+2*regionNoise(wx*7,sl*9,wz*7,seed+33)
      const band=(wx*.75-wz*.44+sl*.3)*19+bend*3
      grain[i]=regionNoise(wx*14+bend,sl*24+bend,wz*13,seed+26)*.60+regionNoise(wx*42,sl*60+bend,wz*32,seed+117)*.23+.13*Math.cos(band)+regionNoise(wx*108,sl*108,wz*108,seed+90)*.07
      secondary[i]=regionNoise(wx*29+bend,sl*47,wz*29,seed+119)
      // 얼음·지표도 사용하는 grain은 유지한다. 구름 결은 구면의 서로 다른 세 축을 휘어 표본화한다.
      const dx=3.2*regionNoise(wx*5,sl*5,wz*5,seed+301),dy=3.2*regionNoise(wx*5,sl*5,wz*5,seed+379)
      const dz=3.2*regionNoise(wx*5,sl*5,wz*5,seed+439)
      cloud[i]=.68*regionNoise(wx*14+dx,sl*14+dy,wz*14+dz,seed+151)
        +.32*regionNoise(wx*37+2*dx,sl*37+2*dy,wz*37+2*dz,seed+167)
    }
  }
  return {width:W,height:H,grain,secondary,cloud}
}
const textures=new WeakMap<ContinentalAtlas,ReturnType<typeof makeCloudGrain>>()
export function cloudTexture(a:ContinentalAtlas){
  let texture=textures.get(a)
  if(!texture){texture=makeCloudGrain(a.detailSeed);textures.set(a,texture)}
  return texture
}
function cloudRow(y:number){
  const row=mod(y,H*2)
  return row<H?row*W:(2*H-1-row)*W+W*.5
}
function texel(field:Float32Array,x:number,y:number){
  const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy
  if(ix>=0&&ix<W-1&&iy>=0&&iy<H-1){const p=iy*W+ix;return blend4(field,p,p+1,p+W,p+W+1,fx,fy)}
  const row=cloudRow(iy),next=cloudRow(iy+1)
  const index=(r:number,col:number)=>r-r%W+mod(col+r%W,W)
  return blend4(field,index(row,ix),index(row,ix+1),index(next,ix),index(next,ix+1),fx,fy)
}
// 모형 한 칸의 미해상 운량을 일정한 구면 거리로 재구성한다. 극에 가까울수록
// 같은 거리 안에 드는 경도 칸이 더 많고, 극 너머의 이웃은 반대 자오선에 있다.
const footprints=new WeakMap<Float32Array,{atlas:ContinentalAtlas;values:Float32Array}>()
function cloudFootprint(a:ContinentalAtlas,source:Float32Array){
  const cached=footprints.get(source)
  if(cached?.atlas===a)return cached.values
  const w=a.width,h=a.height,rows=new Float32Array(w*h),result=new Float32Array(rows.length)
  function kernel(sigma:number,cap:number,wrap=0){
    const radius=Math.min(cap,Math.round(3*sigma))
    const weights=Float64Array.from({length:radius+1},(_,i)=>Math.exp(-.5*(i/sigma)**2))
    if(wrap&&2*radius===wrap)weights[radius]*=.5
    const sum=2*weights.reduce((s,v)=>s+v)-1
    return weights.map(v=>v/sum)
  }
  const footprintKm=200
  const vertical=kernel(footprintKm*h/20015,h-1)
  for(let y=0;y<h;y++){
    const lat=Math.PI*((y+.5)/h-.5),weight=kernel(footprintKm*w/(40030*Math.cos(lat)),Math.floor(w/2),w)
    for(let x=0;x<w;x++){
      const index=y*w+x
      let sum=source[index]*weight[0]
      for(let k=1;k<weight.length;k++)sum+=weight[k]*(source[y*w+mod(x-k,w)]+source[y*w+mod(x+k,w)])
      rows[index]=sum
    }
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x
    let sum=rows[i]*vertical[0]
    for(let k=1;k<vertical.length;k++)sum+=vertical[k]*(rows[regionCell(a,x,y-k)]+rows[regionCell(a,x,y+k)])
    result[i]=sum
  }
  footprints.set(source,{atlas:a,values:result})
  return result
}
const sinLatitude=Float64Array.from({length:H},(_,y)=>Math.cos(Math.PI*(y+.5)/H))
const cosLatitude=Float64Array.from({length:H},(_,y)=>Math.sin(Math.PI*(y+.5)/H))
function movingLayer(a:ContinentalAtlas,f:EnvironmentFrame,hour:number){
  const p=f.planet!,time=Math.max(0,Math.min(8,hour/3)),lo=Math.floor(time),mix=time-lo
  const from=cloudFootprint(a,p.hours[lo].cloud)
  const to=mix?cloudFootprint(a,p.hours[lo+1].cloud):from
  const cover=mix?Float32Array.from(from,(v,i)=>v+(to[i]-v)*mix):from
  const tex=cloudTexture(a),period=36,elapsed=mod(f.day*24+hour,period),other=mod(elapsed+period/2,period)
  // 가장 멀리 이류된 무늬가 사라질 때 다음 무늬로 넘겨 날짜가 바뀌어도 이어지게 한다.
  const weight=1-Math.abs(elapsed/(period/2)-1)
  function mask(x:number,y:number,east:number,north:number,vapor:number){
    if(vapor<.015)return 0
    const cl=cosLatitude[y],sl=sinLatitude[y],speed=Math.hypot(east,north)
    // 대권을 따라 상층풍의 발원 위치를 역추적한다. 극점에서 방향이 정의되지 않는
    // 경위도 국지풍은 마지막 몇 도에서 연속적으로 감쇠한다.
    const rate=3.6/6371*Math.min(1,cl/.12),distance=speed*rate
    function advect(hours:number){
      if(!speed||!hours)return tex.cloud[y*W+x]
      const arc=hours*distance,c=Math.cos(arc),s=-Math.sin(arc)/speed
      const lon=Math.atan2(s*east,cl*c-sl*s*north)
      const lat=Math.asin(Math.max(-1,Math.min(1,sl*c+cl*s*north)))
      return texel(tex.cloud,x+lon*W/TAU,(.5-lat/Math.PI)*H-.5)
    }
    const g1=advect(elapsed-period/2),g2=advect(other-period/2)
    return unit((vapor-.13)*1.60+1.30*(g1*weight+g2*(1-weight)))*unit(vapor*6)
  }
  const values=new Float32Array(W*H).fill(-1)
  function lookup(ix:number,iy:number){
    if(ix<0||ix>=W||iy<0||iy>=H){
      const row=cloudRow(iy);ix=mod(ix+row%W,W);iy=Math.floor(row/W)
    }
    const index=iy*W+ix
    if(values[index]>=0)return values[index]
    const x=(ix+.5)*a.width/W-.5,y=(iy+.5)*a.height/H-.5,bx=Math.floor(x),by=Math.floor(y)
    const i=regionCell(a,bx,by),j=regionCell(a,bx+1,by),k=regionCell(a,bx,by+1),l=regionCell(a,bx+1,by+1)
    const fx=x-bx,fy=y-by,vapor=blend4(cover,i,j,k,l,fx,fy)
    values[index]=mask(ix,iy,blend4(p.upperEast,i,j,k,l,fx,fy),blend4(p.upperNorth,i,j,k,l,fx,fy),vapor)
    return values[index]
  }
  return {cover,lookup}
}
const layers=new WeakMap<EnvironmentFrame,{atlas:ContinentalAtlas;entries:Map<number,ReturnType<typeof movingLayer>>}>()
function makeSky(a:ContinentalAtlas,f:EnvironmentFrame,hour:number){
  let cached=layers.get(f)
  if(!cached||cached.atlas!==a){cached={atlas:a,entries:new Map()};layers.set(f,cached)}
  const layer=(h:number)=>{
    let entry=cached.entries.get(h)
    if(!entry){
      entry=movingLayer(a,f,h);cached.entries.set(h,entry)
      if(cached.entries.size>4)cached.entries.delete(cached.entries.keys().next().value!)
    }
    return entry
  }
  // 30분 구름장 사이를 보간하고 관찰한 구역만 계산한다. 구면과 지역은 같은 그림자를 읽는다.
  const slot=Math.max(0,Math.min(48,hour*2)),lo=Math.floor(slot),t=slot-lo
  const first=layer(lo/2),next=t?layer((lo+1)/2):first
  const cover=t?new Float32Array(first.cover.length):first.cover
  if(t)for(let i=0;i<cover.length;i++)cover[i]=first.cover[i]+t*(next.cover[i]-first.cover[i])
  const values=new Float32Array(W*H).fill(-1)
  function fill(ix:number,iy:number,i:number){
    const v=first.lookup(ix,iy)
    values[i]=t?v+t*(next.lookup(ix,iy)-v):v
  }
  function boundary(ix:number,iy:number){
    const row=cloudRow(iy),x=mod(ix+row%W,W),y=Math.floor(row/W),i=y*W+x
    if(values[i]<0)fill(x,y,i)
    return values[i]
  }
  function density(x:number,y:number){
    const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy
    if(ix<0||ix>=W-1||iy<0||iy>=H-1){
      const a=boundary(ix,iy),b=boundary(ix,iy+1)
      return (a+fx*(boundary(ix+1,iy)-a))*(1-fy)+(b+fx*(boundary(ix+1,iy+1)-b))*fy
    }
    const i=iy*W+ix
    if(values[i]<0)fill(ix,iy,i)
    if(values[i+1]<0)fill(ix+1,iy,i+1)
    if(values[i+W]<0)fill(ix,iy+1,i+W)
    if(values[i+W+1]<0)fill(ix+1,iy+1,i+W+1)
    return blend4(values,i,i+1,i+W,i+W+1,fx,fy)
  }
  return {width:W,height:H,cover,density}
}
const skyCache=new WeakMap<EnvironmentFrame,{a:ContinentalAtlas;hour:number;sky:ReturnType<typeof makeSky>}>()
export function cloudField(a:ContinentalAtlas,f:EnvironmentFrame,hour:number){
  if(!f.planet?.hours.length)return null
  const old=skyCache.get(f)
  if(old&&old.a===a&&old.hour===hour)return old.sky
  const sky=makeSky(a,f,hour);skyCache.set(f,{a,hour,sky});return sky
}
// 6 km는 구름층의 표시 기준 고도다. 광선을 태양 쪽으로 되짚어 지면에 도달할 직달광을 구한다.
export function shadowOffset(sunUp:number){return 6/(40030/W)/Math.max(.065,sunUp)}
export function beamThroughCloud(density:number,cover:number){
  return 1-.78*unit((density-.42*cover)*1.6)
}
