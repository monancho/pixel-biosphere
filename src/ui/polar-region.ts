import { angles,direction,dot,mod,TAU } from '../core/sphere.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import type { SurfaceFields } from '../core/abiotic-terrain.ts'
import { regionPatch } from '../core/region.ts'
import { regionWeather } from './environment-material.ts'

const radiusKm=6371,tileSize=32,tileBudget=88
export const polarWidth=176,polarHeight=108
type Point={x:number;y:number}
type Dimensions=Pick<ContinentalAtlas,'width'|'height'>

// 중심에서의 거리와 방위를 보존한다. 좌표는 기존 행성의 경위도 격자를 그대로 사용한다.
export function localDistanceView(a:Dimensions,center:Point,density:number){
  const lon=(center.x/a.width-.5)*TAU,lat=(.5-center.y/a.height)*Math.PI
  const forward=direction(lon,lat),east=direction(lon+Math.PI/2,0),north=direction(lon,lat+Math.PI/2)
  const step=Math.PI/(a.height*density)
  function world(x:number,y:number){
    const angle=Math.hypot(x,y)*step,c=Math.cos(angle),s=angle?Math.sin(angle)*step/angle:step
    const at=angles([c*forward[0]+s*(x*east[0]-y*north[0]),c*forward[1]+s*(x*east[1]-y*north[1]),c*forward[2]+s*(x*east[2]-y*north[2])])
    return {x:mod((at.lon/TAU+.5)*a.width,a.width),y:Math.min(a.height-1e-9,Math.max(0,(.5-at.lat/Math.PI)*a.height))}
  }
  function screen(p:Point){
    const v=direction((p.x/a.width-.5)*TAU,(.5-p.y/a.height)*Math.PI)
    const x=dot(east,v),y=dot(north,v),n=Math.hypot(x,y),factor=n?Math.atan2(n,dot(v,forward))/(n*step):1/step
    return {x:x*factor,y:-y*factor}
  }
  return {world,screen,kmPerDot:radiusKm*step}
}
export function polarSamples(a:Dimensions,center:Point,density:number,w=polarWidth,h=polarHeight){
  const view=localDistanceView(a,center,density),n=w*h
  const gx=new Float64Array(n),gy=new Float64Array(n)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=view.world(x+.5-w/2,y+.5-h/2),i=y*w+x
    gx[i]=p.x;gy[i]=p.y
  }
  let sourceDensity=density
  for(;;){
    const columns=Math.ceil(a.width*sourceDensity/tileSize),groups=new Map<number,number[]>()
    const address=new Uint32Array(n),grid=new Uint8Array(n)
    for(let i=0;i<n;i++){
      const px=Math.floor(gx[i]*sourceDensity),py=Math.floor(gy[i]*sourceDensity)
      const key=Math.floor(py/tileSize)*columns+Math.floor(px/tileSize)
      let indices=groups.get(key)
      if(!indices){indices=[];groups.set(key,indices)}
      indices.push(i)
      address[i]=py*a.width*sourceDensity+px
      const crosses=(j:number)=>Math.floor(gx[i]/2)!==Math.floor(gx[j]/2)||Math.floor(gy[i]/2)!==Math.floor(gy[j]/2)
      if((i%w&&crosses(i-1))||(i>=w&&crosses(i-w)))grid[i]=1
    }
    if(groups.size<=tileBudget||sourceDensity===1){
      function sample(x:number,y:number){
        const j=Math.max(0,Math.min(h-1,Math.floor(y)))*w+Math.max(0,Math.min(w-1,Math.floor(x)))
        const stride=a.width*sourceDensity,addr=address[j]
        return {x:(addr%stride+.5)/sourceDensity,y:(Math.floor(addr/stride)+.5)/sourceDensity}
      }
      return {view,groups,columns,address,sourceDensity,grid,sample}
    }
    sourceDensity=Math.max(1,Math.floor(sourceDensity/2))
  }
}

export function polarRegion(){
  type Tile={patch:ReturnType<typeof regionPatch>;revision:number;hour:number;clouds:boolean;rgb:Uint32Array}
  const tiles=new Map<string,Tile>()
  let source:ContinentalAtlas|null=null,lastKey='',plan:ReturnType<typeof polarSamples>|null=null
  let latest:EnvironmentFrame|null=null,day=-1,revision=0
  function clear(){tiles.clear();source=null;latest=null;day=-1;lastKey='';plan=null}
  function draw(canvas:HTMLCanvasElement,a:ContinentalAtlas,center:Point,density:number,terrain:SurfaceFields|null,
    frame:EnvironmentFrame|null,hour:number,clouds:boolean,geology:boolean,grid:boolean){
    if(source!==a){clear();source=a}
    if(latest!==frame||day!==(frame?.day??-1)){latest=frame;day=frame?.day??-1;revision++}
    const key=[center.x,center.y,density].join('/')
    if(!plan||key!==lastKey){plan=polarSamples(a,center,density);lastKey=key}
    const {groups,columns,address,sourceDensity:d}=plan,w=a.width*d
    const ctx=canvas.getContext('2d')!,img=ctx.createImageData(polarWidth,polarHeight),dst=new Uint32Array(img.data.buffer)
    for(const [id,indices] of groups){
      const x=(id%columns)*tileSize,y=Math.floor(id/columns)*tileSize,k=[d,id,geology,!!terrain].join('/')
      let entry=tiles.get(k)
      if(!entry){
        const patch=regionPatch(a,x,y,tileSize,tileSize,geology,d,!!terrain)
        entry={patch,revision:-1,hour:-1,clouds,rgb:new Uint32Array(patch.rgba.buffer)}
      }else tiles.delete(k)
      if(frame&&terrain&&!geology&&(entry.revision!==revision||entry.hour!==hour||entry.clouds!==clouds)){
        const pixels=regionWeather(a,terrain,frame,entry.patch,x,y,tileSize,d,hour,1,hour,undefined,clouds)
        entry.rgb=new Uint32Array(pixels.data.buffer);entry.revision=revision;entry.hour=hour;entry.clouds=clouds
      }
      tiles.set(k,entry)
      for(const i of indices){
        const p=address[i],px=p%w,py=Math.floor(p/w)
        dst[i]=entry.rgb[(py-y)*tileSize+px-x]
        if(grid&&plan.grid[i]){
          for(let c=0;c<3;c++)img.data[4*i+c]=(img.data[4*i+c]+225)*.5
        }
      }
    }
    while(tiles.size>tileBudget*2)tiles.delete(tiles.keys().next().value!)
    ctx.putImageData(img,0,0)
    return plan
  }
  return {draw,clear}
}
