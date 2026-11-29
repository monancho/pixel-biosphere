import { angles,cellAngles,cellAt,direction,dot,normalized,TAU,type Vec3 } from '../core/sphere.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import type { FormationStep } from '../core/tectonics.ts'

export interface GlobeCamera {lon:number;lat:number}
function basis(camera:GlobeCamera){
  const {lon,lat}=camera
  return {forward:direction(lon,lat),east:direction(lon+Math.PI/2,0),north:direction(lon,lat+Math.PI/2)}
}
const radius=(w:number,h:number,zoom:number)=>Math.min(w*.47,h*.46)*(1+.775*(zoom-1))
function surfaceAt(x:number,y:number,axes:ReturnType<typeof basis>):Vec3|null{
  const r=x*x+y*y
  if(r>1)return null
  const z=Math.sqrt(1-r),{forward,east,north}=axes
  return [z*forward[0]+x*east[0]+y*north[0],z*forward[1]+x*east[1]+y*north[1],z*forward[2]+x*east[2]+y*north[2]]
}
export function pickGlobe(x:number,y:number,w:number,h:number,zoom:number,camera:GlobeCamera,cols:number,rows:number){
  const r=radius(w,h,zoom),p=surfaceAt((x-w/2)/r,(h/2-y)/r,basis(camera))
  if(!p)return -1
  const {lon,lat}=angles(p)
  return cellAt(lon,lat,cols,rows)
}
// 첫 화면에서 대륙도 보이면서 전체 행성의 해륙 비율을 가늠할 수 있는 방향을 고른다.
export function initialGlobeCamera(marine:Uint8Array,w:number,h:number,focus:number,target:number):GlobeCamera{
  const home=cellAngles(focus,w,h),point=direction(home.lon,home.lat)
  let best=Infinity,result=home
  for(const latitudeOffset of [0,-.38,.38])for(let k=-4;k<=4;k++){
    const view={lon:home.lon+k*.27,lat:Math.max(-1.35,Math.min(1.35,home.lat+latitudeOffset))}
    const axes=basis(view),visible=dot(point,axes.forward)
    if(visible<.36)continue
    let ocean=0,total=0
    for(let y=-8;y<=8;y++)for(let x=-8;x<=8;x++){
      const p=surfaceAt(x/8.5,y/8.5,axes)
      if(!p)continue
      const {lon,lat}=angles(p);ocean+=marine[cellAt(lon,lat,w,h)];total++
    }
    const score=Math.abs(ocean/total-target)+.025*(1-visible)
    if(score<best){best=score;result=view}
  }
  return result
}
export function globeBufferWidth(cssWidth:number,pixelRatio:number,interactive=false){
  const density=interactive?1:Math.min(3,Math.max(1.5,pixelRatio))
  return Math.max(128,Math.min(interactive?1088:2048,Math.round((cssWidth||724)*density/8)*8))
}

interface Disk {
  w:number;h:number;zoom:number;image:ImageData;depth:Float32Array;light:Uint16Array;rim:Uint8Array
}
const disks=new WeakMap<HTMLCanvasElement,Disk>()
function diskFor(canvas:HTMLCanvasElement,w:number,h:number,zoom:number,ctx:CanvasRenderingContext2D){
  const last=disks.get(canvas)
  if(last?.w===w&&last.h===h&&last.zoom===zoom)return last
  const image=ctx.createImageData(w,h),depth=new Float32Array(w*h).fill(-1),light=new Uint16Array(w*h),rim=new Uint8Array(w*h)
  const r=radius(w,h,zoom)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=(x+.5-w/2)/r,v=(h/2-y-.5)/r,d=u*u+v*v,i=y*w+x,p=i*4
    if(d>1){
      const halo=Math.max(0,1-(Math.sqrt(d)-1)*9)**2
      // 별의 위치는 표시 해상도가 바뀌어도 고정한다.
      const xx=Math.floor((x+.5)*544/w),yy=Math.floor((y+.5)*304/h)
      const star=((Math.imul(xx+17,374761393)^Math.imul(yy+51,668265263))>>>0)%1321===0?45:0
      image.data[p]=12+18*halo+star;image.data[p+1]=24+34*halo+star;image.data[p+2]=30+33*halo+star
    }else{
      const z=Math.sqrt(1-d)
      depth[i]=z;light[i]=Math.round(256*(.61+.49*Math.max(0,-.43*u+.58*v+.69*z)))
      rim[i]=Math.round(10*(1-z)**3)
    }
    image.data[p+3]=255
  }
  const disk={w,h,zoom,image,depth,light,rim};disks.set(canvas,disk);return disk
}
export function surfaceLight(a:ContinentalAtlas,f:EnvironmentFrame){
  const n=a.water.length,normal=new Float32Array(n*3),rough=new Float32Array(n)
  const sun=direction(-.7,.4091*Math.sin(TAU*f.day/360))
  for(let i=0;i<n;i++)if(a.marine[i]){
    const {lon,lat}=cellAngles(i,a.width,a.height),p=direction(lon,lat)
    const e=direction(lon+Math.PI/2,0),north=direction(lon,lat+Math.PI/2)
    const u=f.east[i],v=f.north[i],wind=Math.hypot(u,v),angle=p[0]*95+p[2]*81+p[1]*59+f.day*.9
    const amp=(.015+.006*wind)*(1-f.ice[i]),dx=amp*Math.sin(angle)*(u+.5)/(wind+1),dy=amp*Math.cos(angle*.71)*(v+1)/(wind+1)
    normal.set(normalized(p[0]+e[0]*dx+north[0]*dy,p[1]+e[1]*dx+north[1]*dy,p[2]+e[2]*dx+north[2]*dy),3*i)
    rough[i]=Math.min(1,wind/16)
  }
  return {sun,normal,rough,marine:a.marine,ice:f.ice}
}
export function drawGlobe(canvas:HTMLCanvasElement,texture:ImageData,camera:GlobeCamera,zoom:number,focus:number,plates:FormationStep['plates'],small=false,gridWidth=texture.width,gridHeight=texture.height,interactive=false,lighting?:ReturnType<typeof surfaceLight>){
  const w=small?336:globeBufferWidth(canvas.clientWidth,window.devicePixelRatio,interactive)
  const h=small?180:Math.round(w*304/544),axes=basis(camera),r=radius(w,h,zoom)
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  const ctx=canvas.getContext('2d')!,disk=diskFor(canvas,w,h,zoom,ctx),out=disk.image.data,src=texture.data
  const {east,north,forward}=axes,cols=texture.width,rows=texture.height
  const sun=lighting?.sun,bisector=sun?normalized(sun[0]+forward[0],sun[1]+forward[1],sun[2]+forward[2]):null
  for(let y=0;y<h;y++){
    const v=(h/2-y-.5)/r,yy=v*north[1],xx=v*north[0],zz=v*north[2]
    const half=Math.sqrt(Math.max(0,1-v*v))*r
    const end=Math.min(w,Math.ceil(w/2+half))
    for(let x=Math.max(0,Math.floor(w/2-half));x<end;x++){
      const i=y*w+x,z=disk.depth[i]
      if(z<0)continue
      const u=(x+.5-w/2)/r
      const lat=Math.asin(Math.max(-1,Math.min(1,z*forward[1]+yy)))
      const lon=Math.atan2(z*forward[2]+u*east[2]+zz,z*forward[0]+u*east[0]+xx)
      const tx=Math.floor((lon/TAU+.5)*cols),ty=Math.max(0,Math.min(rows-1,Math.floor((.5-lat/Math.PI)*rows)))
      const t=4*(ty*cols+(tx===cols?0:tx)),p=i*4,rim=disk.rim[i]
      let l=disk.light[i]/256,glint=0
      if(sun&&bisector&&lighting){
        const wx=z*forward[0]+u*east[0]+xx,wy=z*forward[1]+yy,wz=z*forward[2]+u*east[2]+zz
        const direct=Math.max(0,wx*sun[0]+wy*sun[1]+wz*sun[2])
        l=.65+.43*direct
        const cell=Math.floor(ty*gridHeight/rows)*gridWidth+Math.floor((tx%cols)*gridWidth/cols)
        if(direct>0&&lighting.marine[cell]&&src[t+2]>src[t]+6){
          const k=3*cell,n=lighting.normal,r=lighting.rough[cell],hDot=Math.max(0,n[k]*bisector[0]+n[k+1]*bisector[1]+n[k+2]*bisector[2])
          glint=direct*(1-lighting.ice[cell])*(60-20*r)*hDot**(92-55*r)
        }
      }
      out[p]=src[t]*l+rim+glint;out[p+1]=src[t+1]*l+rim*1.7+glint*.94;out[p+2]=src[t+2]*l+rim*2.1+glint*.76
    }
  }
  ctx.putImageData(disk.image,0,0)
  const overlayScale=w/544
  function project(lon:number,lat:number){
    const p=direction(lon,lat)
    return {x:w/2+r*dot(p,axes.east),y:h/2-r*dot(p,axes.north),visible:dot(p,axes.forward)>.025}
  }
  if(!small){
    ctx.strokeStyle='#f1ddb0';ctx.lineWidth=overlayScale
    for(const plate of plates){
      const lon=(plate.x-.5)*TAU,lat=(.5-plate.y)*Math.PI,a=project(lon,lat),b=project(lon+plate.dx*TAU,lat-plate.dy*Math.PI)
      const length=Math.hypot(b.x-a.x,b.y-a.y)
      if(!a.visible||!b.visible||length<.4*overlayScale)continue
      const dx=(b.x-a.x)/length,dy=(b.y-a.y)/length,len=Math.min(15*overlayScale,3*overlayScale+length)
      const x=a.x+len*dx,y=a.y+len*dy
      ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(x,y);ctx.lineTo(x-(3*dx+2*dy)*overlayScale,y-(3*dy-2*dx)*overlayScale);ctx.moveTo(x,y);ctx.lineTo(x-(3*dx-2*dy)*overlayScale,y-(3*dy+2*dx)*overlayScale);ctx.stroke()
    }
  }
  if(focus>=0){
    const a=cellAngles(focus,gridWidth,gridHeight),p=project(a.lon,a.lat)
    if(p.visible){ctx.save();ctx.translate(p.x,p.y);ctx.scale(overlayScale,overlayScale);ctx.lineWidth=3;ctx.strokeStyle='#263c38';ctx.strokeRect(-4,-4,8,8);ctx.lineWidth=1;ctx.strokeStyle='#fff2be';ctx.strokeRect(-4,-4,8,8);ctx.restore()}
  }
}
