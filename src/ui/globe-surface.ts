import {renderContext} from './render-canvas.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { lakeShores,shoreTerrain } from '../core/coastal-profile.ts'
import { channelAnchor,DETAIL,regionNoise,regionRow,reliefAmplitude,ridgeRelief,shorelineOffset,riverRadius,visitChannelArc } from '../core/region.ts'
import { mod,TAU } from '../core/sphere.ts'
import { detailWeights,geologicDetail,landDetailWeight } from '../core/geologic-detail.ts'
import { mapFieldColor,reliefColor,type MapMode } from './continent-map.ts'
import { planetBiomes } from './planet-biome.ts'

const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const limit=(x:number,min:number,max:number)=>Math.max(min,Math.min(max,x))
const rampSize=256
function reliefRamp(marine:boolean){
  const ramp=new Uint8ClampedArray(rampSize*3)
  for(let i=0;i<rampSize;i++)ramp.set(reliefColor(i/(rampSize-1)-(marine?1:0),marine),i*3)
  return ramp
}
const land=reliefRamp(false),ocean=reliefRamp(true)

function samplingColumns(cols:number,width:number,shift:number){
  const left=new Int32Array(width),right=new Int32Array(width),weight=new Float64Array(width)
  for(let x=0;x<width;x++){
    const address=(x+.5)*cols/width-.5+shift,base=Math.floor(address)
    left[x]=mod(base,cols);right[x]=mod(base+1,cols);weight[x]=address-base
  }
  return {left,right,weight}
}

/** 지역 지도의 같은 구면 좌표에서 해안 굴곡과 미세 기복을 한 번만 표본화한다. */
export function globeDetail(a:ContinentalAtlas){
  const width=Math.min(2048,Math.max(768,a.width*8,a.height*16)),height=width/2
  const warp=new Int16Array(width*height),relief=new Int16Array(width*height)
  const rounded=(a.settings.terrainVersion??0)>=9
  const field=geologicDetail(a),structureM=field?new Int16Array(width*height):undefined
  const lod=detailWeights(Math.PI*6371/height)
  const columns=samplingColumns(a.width,width,0),polarColumns=samplingColumns(a.width,width,a.width/2)
  const cos=new Float64Array(width),sin=new Float64Array(width),scale=a.width/TAU
  for(let x=0;x<width;x++){
    const lon=TAU*((x+.5)/width-.5);sin[x]=Math.sin(lon);cos[x]=Math.cos(lon)
  }
  for(let y=0;y<height;y++){
    const lat=Math.PI*(.5-(y+.5)/height),circle=Math.cos(lat)*scale,sy=Math.sin(lat)*scale
    const gy=(y+.5)*a.height/height,by=Math.floor(gy-.5),fy=gy-.5-by,t=regionRow(a,by),b=regionRow(a,by+1)
    const top=t.shift?polarColumns:columns,bottom=b.shift?polarColumns:columns
    for(let x=0;x<width;x++){
      const sx=cos[x]*circle,sz=sin[x]*circle,i=y*width+x
      const fold=regionNoise(sx*.83,sy*.83,sz*.83,a.detailSeed+47)
      const grain=regionNoise(sx*3.7,sy*3.7,sz*3.7,a.detailSeed)
      warp[i]=Math.round(shorelineOffset(fold,grain,a.orbital)*1100)
      relief[i]=Math.round(ridgeRelief(sx,sy,sz,a.detailSeed,fold,grain,rounded)*280)
      if(field&&structureM){
        const i0=t.y*a.width+top.left[x],i1=t.y*a.width+top.right[x],i2=b.y*a.width+bottom.left[x],i3=b.y*a.width+bottom.right[x]
        const f0=(1-fy)*(1-top.weight[x]),f1=(1-fy)*top.weight[x],f2=fy*(1-bottom.weight[x]),f3=fy*bottom.weight[x]
        const wet=f0*Number(a.water[i0]!==0)+f1*Number(a.water[i1]!==0)+f2*Number(a.water[i2]!==0)+f3*Number(a.water[i3]!==0)
        const z=f0*a.elevation[i0]+f1*a.elevation[i1]+f2*a.elevation[i2]+f3*a.elevation[i3]
        const dry=landDetailWeight(wet+warp[i]/1100,z)
        if(dry>0)structureM[i]=Math.round(dry*field((x+.5)*a.width/width,gy,sx/scale,sy/scale,sz/scale,lod))
      }
    }
  }
  return {width,height,warp,relief,structureM,columns,polarColumns}
}
type Detail=ReturnType<typeof globeDetail>
/** 시각을 바꿀 때도 같은 해안 바닥을 사용한다. 완성된 구면 재질과 함께 회수된다. */
export const globeShores=new WeakMap<Uint8Array,{source:Int32Array;bed:Float32Array}>()

function plateAt(ids:Uint8Array,i0:number,i1:number,i2:number,i3:number,w0:number,w1:number,w2:number,w3:number){
  const p=ids[i0],q=ids[i1],r=ids[i2],s=ids[i3]
  if(p===q&&p===r&&p===s)return p
  const wp=w0+(q===p?w1:0)+(r===p?w2:0)+(s===p?w3:0)
  const wq=w1+(r===q?w2:0)+(s===q?w3:0),wr=w2+(r===s?w3:0)
  const max=Math.max(wp,wq,wr,w3)
  return max===wp?p:max===wq?q:max===wr?r:s
}

export function globePixels(a:ContinentalAtlas,d:Detail,step:number,mode:MapMode,season:string,borders:boolean,basin:Uint8Array|null,normals?:Int8Array,waterKind?:Uint8Array,heightM?:Int16Array){
  const {width,height}=d,frame=a.steps[step]
  const current=(a.settings.terrainVersion??0)>=9&&step===a.steps.length-1
  const z=current?a.elevation:frame.elevation,sea=current?a.marine:frame.marine
  const lakeSource=current?lakeShores(a).source:undefined
  const ids=new Int32Array(4),weights=new Float64Array(4)
  const shores=current&&waterKind?{source:new Int32Array(width*height).fill(-1),bed:new Float32Array(width*height)}:null
  if(waterKind){if(shores)globeShores.set(waterKind,shores);else globeShores.delete(waterKind)}
  const pixels=new Uint8ClampedArray(width*height*4),plates=borders?new Uint8Array(width*height):null
  const climate=mode==='temperature'||mode==='rain'
  const geologyM=step===a.steps.length-1?d.structureM:undefined
  const fields=climate||mode==='geology'?new Uint8ClampedArray(a.width*a.height*3):null
  if(fields)for(let i=0;i<z.length;i++)fields.set(mapFieldColor(a,i,mode,season),3*i)
  const biomes=mode==='relief'&&step===a.steps.length-1?planetBiomes(a):null
  // 칸 중심에서 구한 법선을 이어서 고도 격자의 경계가 절벽처럼 드러나지 않게 한다.
  const gradX=new Float32Array(z.length),gradY=new Float32Array(z.length)
  for(let y=0;y<a.height;y++){
    const up=regionRow(a,y-1),down=regionRow(a,y+1)
    const atRow=(x:number,r:ReturnType<typeof regionRow>)=>{
      const shifted=x+r.shift,left=Math.floor(shifted),base=r.y*a.width
      return mix(z[base+mod(left,a.width)],z[base+mod(left+1,a.width)],shifted-left)
    }
    for(let x=0;x<a.width;x++){
      const i=y*a.width+x
      gradX[i]=(z[y*a.width+(x+1)%a.width]-z[y*a.width+mod(x-1,a.width)])*.5
      gradY[i]=(atRow(x,down)-atRow(x,up))*.5
    }
  }
  for(let y=0;y<height;y++){
    const gridY=(y+.5)*a.height/height-.5,iy=Math.floor(gridY),fy=gridY-iy
    const top=regionRow(a,iy),bottom=regionRow(a,iy+1),t=top.shift?d.polarColumns:d.columns,b=bottom.shift?d.polarColumns:d.columns
    const topRow=top.y*a.width,botRow=bottom.y*a.width
    for(let x=0;x<width;x++){
      const i=y*width+x,tx=t.weight[x],bx=b.weight[x]
      const a0=topRow+t.left[x],a1=topRow+t.right[x],a2=botRow+b.left[x],a3=botRow+b.right[x]
      const w0=(1-tx)*(1-fy),w1=tx*(1-fy),w2=(1-bx)*fy,w3=bx*fy
      const marine=sea[a0]*w0+sea[a1]*w1+sea[a2]*w2+sea[a3]*w3,warp=d.warp[i]/1100,coast=marine+warp
      const dx=gradX[a0]*w0+gradX[a1]*w1+gradX[a2]*w2+gradX[a3]*w3
      const dy=gradY[a0]*w0+gradY[a1]*w1+gradY[a2]*w2+gradY[a3]*w3
      const lake=lakeSource?Number(lakeSource[a0]>=0)*w0+Number(lakeSource[a1]>=0)*w1+Number(lakeSource[a2]>=0)*w2+Number(lakeSource[a3]>=0)*w3
        :Number(a.water[a0]===2)*w0+Number(a.water[a1]===2)*w1+Number(a.water[a2]===2)*w2+Number(a.water[a3]===2)*w3
      let shore=null
      if(current&&marine<1-1e-9&&marine+lake>1e-9){
        ids[0]=a0;ids[1]=a1;ids[2]=a2;ids[3]=a3
        weights[0]=w0;weights[1]=w1;weights[2]=w2;weights[3]=w3
        shore=shoreTerrain(a,ids,weights,marine,lake,warp)
        if(shores&&shore){shores.source[i]=shore.source;shores.bed[i]=shore.bed}
      }
      const wet=shore?shore.kind===1:current?marine>=1-1e-9:coast>.5
      if(waterKind)waterKind[i]=wet?1:0
      const bed=z[a0]*w0+z[a1]*w1+z[a2]*w2+z[a3]*w3
      const amplitude=wet?.013:reliefAmplitude(bed,Math.hypot(dx,dy))
      const detailM=wet?0:geologyM?.[i]??0
      const elevation=bed+d.relief[i]/280*amplitude+detailM/4800
      if(heightM)heightM[i]=Math.round(elevation*(elevation<0?5500:4800))
      const east=x+1<width?i+1:i+1-width,west=x?i-1:i+width-1
      const opposite=y*width+(x+width/2)%width
      const south=y+1<height?i+width:opposite,north=y?i-width:opposite
      const center=current&&!wet
      // 중앙 차분을 써서 지역과 구면 모두 암면이 있는 픽셀에서 기울기가 바뀐다.
      const microX=center?(d.relief[west]-d.relief[east])*.5:d.relief[i]-d.relief[east]
      const microY=center?(d.relief[north]-d.relief[south])*.5:y+1<height?d.relief[i]-d.relief[south]:0
      const structureX=geologyM&&!wet?(center?(geologyM[west]-geologyM[east])*.5:detailM-geologyM[east])*width/(4800*a.width):0
      const structureY=geologyM&&!wet?(center?(geologyM[north]-geologyM[south])*.5:y+1<height?detailM-geologyM[south]:0)*height/(4800*a.height):0
      const normal=(-dx*.65-dy)+(microX*.65*width/a.width+microY*height/a.height)*amplitude/280+structureX*.65+structureY
      let light=limit(Math.round(normal*(wet?95:240)/2)*2,wet?-23:-37,wet?21:37)
      if(normals){
        const east=dx-microX*width/a.width*amplitude/280-structureX,south=dy-microY*height/a.height*amplitude/280-structureY
        normals[2*i]=Math.round(limit(-east*260,-110,110));normals[2*i+1]=Math.round(limit(south*260,-110,110))
        if(!wet)light=0
      }
      const palette=wet?ocean:land,k=3*Math.round(limit(elevation+(wet?1:0),0,1)*(rampSize-1))
      let red=palette[k],green=palette[k+1],blue=palette[k+2]
      if(!wet&&biomes){
        const v0=biomes.valid[a0]*w0,v1=biomes.valid[a1]*w1,v2=biomes.valid[a2]*w2,v3=biomes.valid[a3]*w3
        const landW=v0+v1+v2+v3,al=biomes.albedo
        if(landW>1e-6){
          const inv=1/landW
          red=(al[3*a0]*v0+al[3*a1]*v1+al[3*a2]*v2+al[3*a3]*v3)*inv
          green=(al[3*a0+1]*v0+al[3*a1+1]*v1+al[3*a2+1]*v2+al[3*a3+1]*v3)*inv
          blue=(al[3*a0+2]*v0+al[3*a1+2]*v1+al[3*a2+2]*v2+al[3*a3+2]*v3)*inv
        }else{
          const f0=biomes.filled[a0]*w0,f1=biomes.filled[a1]*w1,f2=biomes.filled[a2]*w2,f3=biomes.filled[a3]*w3
          const fillW=f0+f1+f2+f3
          if(fillW>1e-6){
            const inv=1/fillW
            red=(al[3*a0]*f0+al[3*a1]*f1+al[3*a2]*f2+al[3*a3]*f3)*inv
            green=(al[3*a0+1]*f0+al[3*a1+1]*f1+al[3*a2+1]*f2+al[3*a3+1]*f3)*inv
            blue=(al[3*a0+2]*f0+al[3*a1+2]*f1+al[3*a2+2]*f2+al[3*a3+2]*f3)*inv
          }
        }
      }
      if(fields&&(climate||!wet)){
        const channel=(c:number)=>fields[a0*3+c]*w0+fields[a1*3+c]*w1+fields[a2*3+c]*w2+fields[a3*3+c]*w3
        red=channel(0);green=channel(1);blue=channel(2)
        if(wet){red=mix(red,43,.42);green=mix(green,76,.42);blue=mix(blue,88,.42)}
        light*=.55
      }else if(wet&&(shore||coast<.78)){
        const shallow=shore?.45/(1+Math.max(0,-shore.bed)/10):(.78-coast)/.28*.45
        red=mix(red,136,shallow);green=mix(green,183,shallow);blue=mix(blue,166,shallow)
      }else if(mode==='rivers'||(mode==='relief'&&step===a.steps.length-1)){
        if(!wet&&(shore?shore.kind===2:!current&&lake+warp>.5)){
          if(waterKind)waterKind[i]=2
          const shoreLight=shore?1/(1+(shore.surface-shore.bed)/14):0
          red=82+35*shoreLight;green=151+22*shoreLight;blue=166+5*shoreLight
        }
        if(mode==='rivers'&&basin&&!wet){
          const selected=Number(basin[a0]>0)*w0+Number(basin[a1]>0)*w1+Number(basin[a2]>0)*w2+Number(basin[a3]>0)*w3
          if(selected>.5){red=143;green=193;blue=163}
        }
      }
      if(plates)plates[i]=plateAt(frame.owner,a0,a1,a2,a3,w0,w1,w2,w3)
      const p=i*4;pixels[p]=red+light;pixels[p+1]=green+light;pixels[p+2]=blue+light;pixels[p+3]=255
    }
  }
  if(plates)for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x,right=y*width+(x+1)%width
    const across=y*width+(x+width/2)%width
    const below=y===height-1?across:i+width,above=y===0?across:i-width
    const left=y*width+(x+width-1)%width
    if(plates[i]===plates[right]&&plates[i]===plates[below]&&
      (width<1536||(plates[i]===plates[left]&&plates[i]===plates[above])))continue
    const p=4*i;pixels[p]=mix(pixels[p],222,.78);pixels[p+1]=mix(pixels[p+1],157,.78);pixels[p+2]=mix(pixels[p+2],97,.78)
  }
  return pixels
}

export function paintRivers(ctx:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D,a:ContinentalAtlas,basin:Uint8Array|null,majorOnly:boolean,dailyFlow?:Float32Array,mask=false){
  const sx=ctx.canvas.width/a.width,sy=ctx.canvas.height/a.height
  ctx.lineCap='round';ctx.lineJoin='round'
  // 선택 경로를 마지막에 그려 합류점에서도 끊김 없이 보이게 한다.
  for(const selected of [false,true])for(let i=0;i<a.downstream.length;i++){
    if(a.downstream[i]<0||(basin?.[i]===2)!==selected||(majorOnly&&a.rivers.rank[i]<2))continue
    if(!selected&&(!a.rivers.active[i]||a.water[i]===2&&a.water[a.downstream[i]]===2))continue
    const p=channelAnchor(a,i)
    ctx.lineWidth=selected?Math.max(2.2,sx*.46):Math.max(1.4,2*riverRadius(a,i)/DETAIL*sx)
    if(dailyFlow)ctx.lineWidth=Math.max(.8,ctx.lineWidth*(.42+.19*Math.min(6,Math.log1p(dailyFlow[i]))))
    ctx.strokeStyle=mask?'#fff':selected?'#f6da6c':majorOnly?'#416f78':a.rivers.rank[i]>1?'#316e87':'#4c929c'
    const arc=new Path2D();arc.moveTo(p.x*sx,p.y*sy)
    let seam=0,pole=0
    visitChannelArc(a,i,{...p,flip:1},(x,y)=>{
      arc.lineTo(x*sx,y*sy)
      if(x<0)seam=1;else if(x>=a.width)seam=-1
      if(y<0)pole=-1;else if(y>=a.height)pole=1
    })
    ctx.stroke(arc)
    if(seam){ctx.save();ctx.translate(seam*ctx.canvas.width,0);ctx.stroke(arc);ctx.restore()}
    if(pole)for(const shift of [-.5,.5]){
      ctx.save();ctx.translate(shift*ctx.canvas.width,pole<0?0:2*ctx.canvas.height);ctx.scale(1,-1);ctx.stroke(arc);ctx.restore()
    }
  }
}
export function globeTexture(a:ContinentalAtlas,detail:Detail,step:number,mode:MapMode,season:string,borders:boolean,basin:Uint8Array|null,canvas:HTMLCanvasElement|OffscreenCanvas,normals?:Int8Array,waterKind?:Uint8Array,heightM?:Int16Array){
  const rgba=globePixels(a,detail,step,mode,season,borders,basin,normals,waterKind,heightM),image=new ImageData(rgba,detail.width,detail.height)
  const majorOnly=mode==='relief'&&step===a.steps.length-1
  if(mode!=='rivers'&&!majorOnly)return image
  canvas.width=detail.width;canvas.height=detail.height
  const ctx=renderContext(canvas);ctx.putImageData(image,0,0);paintRivers(ctx,a,majorOnly?null:basin,majorOnly)
  const result=ctx.getImageData(0,0,canvas.width,canvas.height)
  if(waterKind){
    ctx.clearRect(0,0,canvas.width,canvas.height)
    paintRivers(ctx,a,null,majorOnly,undefined,true)
    const mask=ctx.getImageData(0,0,canvas.width,canvas.height).data
    for(let i=0;i<waterKind.length;i++)if(!waterKind[i]&&mask[4*i+3]>=128)waterKind[i]=3
  }
  return result
}
