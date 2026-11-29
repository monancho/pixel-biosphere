import { seasonAt,type ContinentalAtlas } from '../core/continental.ts'
import { wrapX } from '../core/tectonics.ts'

export const mapNames={relief:'지형',geology:'지질',temperature:'기온',rain:'강수',rivers:'수계'} as const
export type MapMode=keyof typeof mapNames
export const lithColors=['#92999b','#ccaf72','#a0809d','#9d6048']
const fromHex=(v:string)=>[1,3,5].map(i=>parseInt(v.slice(i,i+2),16))
const rocks=lithColors.map(fromHex)
const heat=['#4e688f','#92afc2','#d3d1a5','#dba375','#b45540'].map(fromHex)
const humid=['#b2946b','#cdc493','#91b099','#538e8b','#2d6267'].map(fromHex)
const ocean=['#244454','#325866','#447780','#629491'].map(fromHex)
const terrain=['#c0bd91','#a2ad7c','#869b72','#a99b77','#bcb098','#ebe7cf'].map(fromHex)
function shade(palette:number[][],value:number){
  const v=Math.max(0,Math.min(.99999,value))*(palette.length-1),k=Math.floor(v),f=v-k
  return palette[k].map((q,i)=>q+(palette[k+1][i]-q)*f)
}
export function reliefColor(elevation:number,marine:boolean){
  return marine?shade(ocean,Math.max(0,1+elevation)**2):shade(terrain,Math.max(0,elevation)**.78)
}
export function mapFieldColor(a:ContinentalAtlas,i:number,mode:MapMode,season:string){
  if(mode==='geology')return rocks[a.province[i]].map((v,k)=>v+(rocks[a.secondProvince[i]][k]-v)*a.contact[i])
  const c=climateAt(a,i,season)
  return mode==='temperature'?shade(heat,(c.temperature+27)/69):shade(humid,c.rain)
}
export function climateAt(a:ContinentalAtlas,i:number,season:string){
  if(season==='year')return {rain:a.rain[i],temperature:a.temperature[i]}
  const l=1-2*(Math.floor(i/a.width)+.5)/a.height
  return seasonAt(l,Math.abs(l),a.coast[i],a.width,a.temperature[i],a.rain[i],season==='north')
}
export function watershedAt(a:ContinentalAtlas,start:number){
  const mask=new Uint8Array(a.water.length);mask[start]=1
  for(let k=a.order.length-1;k>=0;k--){
    const i=a.order[k],next=a.downstream[i]
    if(next>=0&&mask[next])mask[i]=1
  }
  for(let i=start;i>=0;i=a.downstream[i])mask[i]=2
  return mask
}
export function drawContinent(a:ContinentalAtlas,canvas:HTMLCanvasElement,step:number,mode:MapMode,season:string,borders:boolean,focus:number,zoom:number,watershed:Uint8Array|null,arrows=true){
  const {width:w,height:h}=a,frame=a.steps[step],z=frame.elevation
  const cx=focus<0?w/2:focus%w+.5,cy=focus<0?h/2:Math.floor(focus/w)+.5
  const left=zoom===1?0:Math.floor(cx-w/(2*zoom)),top=zoom===1?0:Math.max(0,Math.min(h-Math.ceil(h/zoom),Math.floor(cy-h/(2*zoom))))
  const ctx=canvas.getContext('2d')!
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  const img=ctx.createImageData(w,h)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const ix=wrapX(left+Math.floor(x/zoom),w),iy=top+Math.floor(y/zoom),i=iy*w+ix
    const east=iy*w+(ix+1)%w,south=Math.min(h-1,iy+1)*w+ix
    const e=z[i],sea=!!frame.marine[i],river=!!a.rivers.active[i],lake=a.water[i]===2
    let color:number[]
    if(mode==='temperature'||mode==='rain'){
      color=mapFieldColor(a,i,mode,season)
      if(sea)color=color.map((v,k)=>v*.58+[43,76,88][k]*.42)
    }else if(sea)color=shade(ocean,Math.floor(Math.max(0,1+e)**2*16)/16)
    else if(mode==='geology')color=mapFieldColor(a,i,mode,season)
    else if(mode==='rivers')color=lake?[82,151,166]:river?(a.rivers.rank[i]>1?[42,111,137]:[77,145,155]):shade(terrain,.22+e*.55)
    else if(a.spherical&&step===a.steps.length-1&&(lake||river&&a.rivers.rank[i]>=2))color=lake?[82,151,166]:[65,111,120]
    else color=shade(terrain,Math.floor(Math.max(0,e)**.78*24)/24)
    const light=Math.max(-38,Math.min(34,((e-z[east])*.65+(e-z[south]))*(sea?115:320)))
    let edge=borders&&(frame.owner[i]!==frame.owner[east]||frame.owner[i]!==frame.owner[south])
    const waterLine=sea&&(!frame.marine[east]||!frame.marine[south])
    if(mode==='rivers'&&watershed?.[i]){color=watershed[i]===2?[246,218,108]:river?[48,135,150]:[143,193,163];edge=false}
    const p=(y*w+x)*4
    for(let k=0;k<3;k++)img.data[p+k]=edge?color[k]*.38+[220,153,96][k]*.62:color[k]+light+(waterLine?11:0)
    img.data[p+3]=255
  }
  ctx.putImageData(img,0,0)
  const project=(x:number,y:number)=>[wrapX(x-left,w)*zoom,(y-top)*zoom]
  if(borders&&arrows){
    ctx.strokeStyle='#fff2bd';ctx.lineWidth=1
    for(const p of frame.plates){
      const [x,y]=project(p.x*w,p.y*h),dx=p.dx*w,dy=p.dy*h,length=Math.hypot(dx,dy)||1
      const ux=dx/length,uy=dy/length,endX=x+ux*Math.max(4,w*.035),endY=y+uy*Math.max(4,w*.035)
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(endX,endY);ctx.lineTo(endX-ux*3-uy*1.8,endY-uy*3+ux*1.8);ctx.moveTo(endX,endY);ctx.lineTo(endX-ux*3+uy*1.8,endY-uy*3-ux*1.8);ctx.stroke()
    }
  }
  if(focus>=0){
    const [x,y]=project(focus%w+.5,Math.floor(focus/w)+.5)
    ctx.strokeStyle='#263831';ctx.strokeRect(Math.floor(x)-2.5,Math.floor(y)-2.5,5,5)
    ctx.strokeStyle='#fff7c1';ctx.strokeRect(Math.floor(x)-3.5,Math.floor(y)-3.5,7,7)
  }
  return {left,top}
}
