import {renderContext} from './render-canvas.ts'
import { slopeSnowCover } from './slope-snow.ts'
import { lithologies,surfaceExposure,surfaceWetness } from '../core/geologic-history.ts'
import { potentialFlora } from '../core/potential-flora.ts'
import { seasonalGround,seasonalPalette } from './seasonal-palette.ts'
import { applySeasonalBiomeTint,planetBiomes,type PlanetBiomes } from './planet-biome.ts'
import { skyAt } from '../core/planet-clock.ts'
import { oceanIceAt } from '../core/ocean-column.ts'
import { regionCell } from '../core/region.ts'
import { reachesShore } from '../core/coastal-profile.ts'
import { riverWater } from '../core/river-surface.ts'
import { cellAngles,direction,dot,TAU } from '../core/sphere.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import type { GlobeCamera } from './globe.ts'
import type { PlanetMaterial } from './environment-material.ts'
import { globeShores } from './globe-surface.ts'
import { airVeil,newAirLight,sampleAirLight,viewAtmosphere } from './atmosphere-light.ts'

import { broadRelief,blend4,cloudTexture,cloudField,shadowOffset,beamThroughCloud } from './surface-light.ts'
import { facetLight } from './land-water-light.ts'

import { coastalOptics,coastalSample,marineTransmission } from './coastal-optics.ts'
import { contactBend,contactFraction,outcropField,surfaceCover } from './rock-surface.ts'

const bound=(v:number)=>Math.min(1,Math.max(0,v))
const magnification=(zoom:number)=>1+(zoom-1)*.775
function projection(a:ContinentalAtlas,material:PlanetMaterial,c:GlobeCamera,w:number,h:number,zoom:number,flat:boolean){
  const cloud=cloudTexture(a)
  const forward=direction(c.lon,c.lat),east=direction(c.lon+Math.PI/2,0),north=direction(c.lon,c.lat+Math.PI/2)
  const n=w*h,pos=new Float32Array(n*3),tangent=new Float32Array(n*4),sample=new Int32Array(n).fill(-1)
  const broad=broadRelief(a),broadXY=new Float32Array(n*2),stone=new Float32Array(n*4)
  const geo=a.geology,detailed=(a.settings.terrainVersion??0)>=9
  const ground=geo&&detailed?outcropField(a):null
  const texXY=new Float32Array(n*2)
  const cells=new Int32Array(n*4),weights=new Float32Array(n*2),grain=new Float32Array(n),secondary=new Float32Array(n),rim=new Float32Array(n),airSlant=new Float32Array(n)
  const image=new ImageData(w,h),out=image.data,r=Math.min(w*.47,h*.46)*magnification(zoom)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const j=y*w+x,k=j*4,u=(x+.5-w/2)/r,v=(h/2-y-.5)/r,d=u*u+v*v
    out[k+3]=255
    if(!flat&&d>1){
      const glow=Math.max(0,1-(Math.sqrt(d)-1)*18)**2
      const star=((Math.imul(3877,x+319)^Math.imul(7793,y+201))>>>0)%1381===0?48:0
      out[k]=10+6*glow+star;out[k+1]=20+18*glow+star;out[k+2]=30+22*glow+star
      continue
    }
    const z=Math.sqrt(Math.max(0,1-d))
    let lon,lat
    if(flat){lon=((x+.5)/w-.5)*TAU;lat=(.5-(y+.5)/h)*Math.PI}
    else{lat=Math.asin(Math.max(-1,Math.min(1,z*forward[1]+v*north[1])));lon=Math.atan2(z*forward[2]+u*east[2]+v*north[2],z*forward[0]+u*east[0]+v*north[0])}
    const cos=Math.cos(lon),sin=Math.sin(lon),cl=Math.cos(lat),sl=Math.sin(lat),wx=cl*cos,wz=cl*sin
    pos[3*j]=wx;pos[3*j+1]=sl;pos[3*j+2]=wz;tangent[k]=cos;tangent[k+1]=sin;tangent[k+2]=cl;tangent[k+3]=sl
    rim[j]=flat?0:(1-z)**4
    airSlant[j]=flat?1:1/Math.max(.16,z)
    const gx=(lon/TAU+.5)*a.width,gy=(.5-lat/Math.PI)*a.height,bx=Math.floor(gx-.5),by=Math.floor(gy-.5)
    weights[2*j]=gx-.5-bx;weights[2*j+1]=gy-.5-by
    cells[k]=regionCell(a,bx,by);cells[k+1]=regionCell(a,bx+1,by);cells[k+2]=regionCell(a,bx,by+1);cells[k+3]=regionCell(a,bx+1,by+1)
    const tw=material.color.width,th=material.color.height
    sample[j]=Math.min(th-1,Math.floor(gy/a.height*th))*tw+Math.min(tw-1,Math.floor(gx/a.width*tw))
    if(detailed){
      const a0=cells[k],a1=cells[k+1],a2=cells[k+2],a3=cells[k+3],fx=weights[2*j],fy=weights[2*j+1]
      broadXY[2*j]=blend4(broad.east,a0,a1,a2,a3,fx,fy)
      broadXY[2*j+1]=blend4(broad.north,a0,a1,a2,a3,fx,fy)
      if(geo&&ground){
        let land=0
        const at=2*sample[j],grade=Math.hypot(material.normals[at]/Math.max(.2,cl),material.normals[at+1])/260
        const pixelKm=Math.PI*6371/Math.max(1,flat?h:Math.PI*r*z)
        const resolved=bound((14-pixelKm)/10)
        const cx=contactFraction(fx,contactBend(wx,sl,wz,a.detailSeed),resolved)
        const cy=contactFraction(fy,contactBend(sl,wz,wx,a.detailSeed+29),resolved)
        for(let h=0;h<4;h++){
          const i=cells[k+h]
          if(a.marine[i])continue
          const w=(h%2?cx:1-cx)*(h<2?1-cy:cy),rock=lithologies[geo.lithology[i]]
          const mantle=surfaceCover(ground.thin[i],grade,ground.foot[i],a.sediment[i],rock.gravel)
          const debris=w*mantle.debris,face=w*mantle.rock,q=face+.60*debris
          stone[k]+=rock.rgb[0]*q+debris*.40*163;stone[k+1]+=rock.rgb[1]*q+debris*.40*145
          stone[k+2]+=rock.rgb[2]*q+debris*.40*123;stone[k+3]+=face+debris;land+=w
        }
        if(land>.001)for(let h=0;h<4;h++)stone[k+h]/=land
      }
    }
    const cx=Math.min(cloud.width-1,Math.floor(gx/a.width*cloud.width)),cy=Math.min(cloud.height-1,Math.floor(gy/a.height*cloud.height))
    texXY[j*2]=gx/a.width*cloud.width-.5;texXY[j*2+1]=gy/a.height*cloud.height-.5
    const cloudPixel=cy*cloud.width+cx;grain[j]=cloud.grain[cloudPixel];secondary[j]=cloud.secondary[cloudPixel]
  }
  return {image,pos,tangent,cells,weights,sample,grain,secondary,texXY,broadXY,stone,rim,airSlant,forward,north,east,r}
}
type Projected=ReturnType<typeof projection>
const maps=new WeakMap<HTMLCanvasElement|OffscreenCanvas,{key:string;a:ContinentalAtlas;material:PlanetMaterial;p:Projected}>()
const rocks=[[179,157,135],[187,163,125],[136,144,127],[124,114,111]]
function landColor(out:Float32Array,a:ContinentalAtlas,f:EnvironmentFrame,biomes:PlanetBiomes,foliage:Uint8ClampedArray,seasonal:Uint8ClampedArray,cell:number,cells:Int32Array,weights:Float32Array,j:number,normals:Int8Array,tex:number,stone:Float32Array,detailed:boolean,red:number,green:number,blue:number){
  const k=j*4,a0=cells[k],a1=cells[k+1],a2=cells[k+2],a3=cells[k+3],fx=weights[2*j],fy=weights[2*j+1]
  let v0=(1-fx)*(1-fy)*biomes.valid[a0],v1=fx*(1-fy)*biomes.valid[a1]
  let v2=(1-fx)*fy*biomes.valid[a2],v3=fx*fy*biomes.valid[a3]
  let landW=v0+v1+v2+v3
  if(landW<=1e-6){
    v0=(1-fx)*(1-fy)*biomes.filled[a0];v1=fx*(1-fy)*biomes.filled[a1]
    v2=(1-fx)*fy*biomes.filled[a2];v3=fx*fy*biomes.filled[a3]
    landW=v0+v1+v2+v3
  }
  const geo=a.geology
  let hidden=0,leafR=red,leafG=green,leafB=blue,dark=0
  let seaR=seasonalGround[0],seaG=seasonalGround[1],seaB=seasonalGround[2]
  let soil=f.soil[cell],temp=f.temperature[cell],baseMoist=.35,evg=0,dec=0,grs=0,trp=0
  if(landW>1e-6){
    const inv=1/landW
    const w0=v0*inv,w1=v1*inv,w2=v2*inv,w3=v3*inv
    hidden=biomes.cover[a0]*w0+biomes.cover[a1]*w1+biomes.cover[a2]*w2+biomes.cover[a3]*w3
    leafR=foliage[3*a0]*w0+foliage[3*a1]*w1+foliage[3*a2]*w2+foliage[3*a3]*w3
    leafG=foliage[3*a0+1]*w0+foliage[3*a1+1]*w1+foliage[3*a2+1]*w2+foliage[3*a3+1]*w3
    leafB=foliage[3*a0+2]*w0+foliage[3*a1+2]*w1+foliage[3*a2+2]*w2+foliage[3*a3+2]*w3
    seaR=seasonal[3*a0]*w0+seasonal[3*a1]*w1+seasonal[3*a2]*w2+seasonal[3*a3]*w3
    seaG=seasonal[3*a0+1]*w0+seasonal[3*a1+1]*w1+seasonal[3*a2+1]*w2+seasonal[3*a3+1]*w3
    seaB=seasonal[3*a0+2]*w0+seasonal[3*a1+2]*w1+seasonal[3*a2+2]*w2+seasonal[3*a3+2]*w3
    soil=f.soil[a0]*w0+f.soil[a1]*w1+f.soil[a2]*w2+f.soil[a3]*w3
    temp=f.temperature[a0]*w0+f.temperature[a1]*w1+f.temperature[a2]*w2+f.temperature[a3]*w3
    baseMoist=biomes.moisture[a0]*w0+biomes.moisture[a1]*w1+biomes.moisture[a2]*w2+biomes.moisture[a3]*w3
    evg=biomes.evergreen[a0]*w0+biomes.evergreen[a1]*w1+biomes.evergreen[a2]*w2+biomes.evergreen[a3]*w3
    dec=biomes.deciduous[a0]*w0+biomes.deciduous[a1]*w1+biomes.deciduous[a2]*w2+biomes.deciduous[a3]*w3
    grs=biomes.grass[a0]*w0+biomes.grass[a1]*w1+biomes.grass[a2]*w2+biomes.grass[a3]*w3
    trp=biomes.tropical[a0]*w0+biomes.tropical[a1]*w1+biomes.tropical[a2]*w2+biomes.tropical[a3]*w3
    if(geo){
      const bare=detailed?stone[k+3]:surfaceExposure(geo.coverDepthM[cell])
      const rain=f.rain[a0]*w0+f.rain[a1]*w1+f.rain[a2]*w2+f.rain[a3]*w3
      dark=surfaceWetness(soil/100,rain,bare)*(8+12*bare)
    }
  }
  const visible=1-hidden
  // 지역 날씨 화면(regionWeather)과 같은 순서로 기반암 노출과 식생 색도를 합성한다.
  if(geo&&detailed){
    const share=stone[k+3]
    red+=(stone[k]-red*share)*visible
    green+=(stone[k+1]-green*share)*visible
    blue+=(stone[k+2]-blue*share)*visible
  }else if(geo){
    const rock=lithologies[geo.lithology[cell]].rgb,q=.64*surfaceExposure(geo.coverDepthM[cell])*visible
    red+=(rock[0]-red)*q;green+=(rock[1]-green)*q;blue+=(rock[2]-blue)*q
  }
  if(hidden>0){
    const lum=red*.2126+green*.7152+blue*.0722
    const leafLum=Math.max(1,leafR*.2126+leafG*.7152+leafB*.0722)
    const gain=lum/leafLum
    red+=(leafR*gain-red)*hidden
    green+=(leafG*gain-green)*hidden
    blue+=(leafB*gain-blue)*hidden
  }
  // 연안 염습지·사구·고산 초지의 계절 관측 팔레트(seasonalPalette) 색도를 완만히 반영한다.
  const seasonSignal=bound(Math.max(Math.abs(seaR-seasonalGround[0]),Math.abs(seaG-seasonalGround[1]),Math.abs(seaB-seasonalGround[2]))/42)
  if(seasonSignal>.02){
    const lum=red*.2126+green*.7152+blue*.0722
    const seaLum=Math.max(1,seaR*.2126+seaG*.7152+seaB*.0722)
    const gain=lum/seaLum,q=seasonSignal*.25
    red+=(seaR*gain-red)*q;green+=(seaG*gain-green)*q;blue+=(seaB*gain-blue)*q
  }
  const wet=soil*.15
  out[0]=red-dark-wet
  out[1]=green-dark*.93-soil*.13
  out[2]=blue-dark*.70-soil*.06
  applySeasonalBiomeTint(out,soil,temp,baseMoist,grs,dec,evg,trp)
  if(!geo){
    const exposed=bound(.28+Math.hypot(normals[tex*2],normals[tex*2+1])*.012)*visible*.35
    const tint=(channel:number)=>{
      const top=rocks[a.province[a0]][channel]*(1-fx)+rocks[a.province[a1]][channel]*fx
      const bottom=rocks[a.province[a2]][channel]*(1-fx)+rocks[a.province[a3]][channel]*fx
      return top*(1-fy)+bottom*fy
    }
    out[0]=out[0]*(1-exposed)+tint(0)*exposed
    out[1]=out[1]*(1-exposed)+tint(1)*exposed
    out[2]=out[2]*(1-exposed)+tint(2)*exposed
  }
}
const groundFrames=new WeakMap<Projected,{frame:EnvironmentFrame;material:PlanetMaterial;values:Float32Array}>()
function groundFrame(a:ContinentalAtlas,f:EnvironmentFrame,material:PlanetMaterial,p:Projected,biomes:PlanetBiomes,foliage:Uint8ClampedArray,seasonal:Uint8ClampedArray){
  const old=groundFrames.get(p)
  if(old?.frame===f&&old.material===material)return old.values
  const values=new Float32Array(p.sample.length*4),rgb=new Float32Array(3)
  for(let j=0;j<p.sample.length;j++){
    const tex=p.sample[j]
    if(tex<0||material.waterKind[tex])continue
    const k=j*4,fx=p.weights[2*j],fy=p.weights[2*j+1],b=4*tex
    const cell=p.cells[k+(fy<.5?0:2)+(fx<.5?0:1)],color=material.color.data
    landColor(rgb,a,f,biomes,foliage,seasonal,cell,p.cells,p.weights,j,material.normals,tex,p.stone,true,color[b],color[b+1],color[b+2])
    values[k]=rgb[0];values[k+1]=rgb[1];values[k+2]=rgb[2]
    values[k+3]=Math.max(.52,1-Math.hypot(material.normals[tex*2],material.normals[tex*2+1])*.004)+.08*p.secondary[j]
  }
  groundFrames.set(p,{frame:f,material,values});return values
}
export function orbitalSurface(canvas:HTMLCanvasElement|OffscreenCanvas,a:ContinentalAtlas,f:EnvironmentFrame,material:PlanetMaterial,c:GlobeCamera,zoom:number,focus:number,hour:number,flat:boolean,clouds:boolean,size?:{width:number;height:number}){
  const p=f.planet
  if(!p?.hours.length)return
  const clientWidth='clientWidth' in canvas?canvas.clientWidth:0
  const w=size?.width??Math.max(320,Math.min(784,Math.round((clientWidth||688)*.78/4)*4)),h=size?.height??(flat?w/2:Math.round(w*304/544))
  const key=[w,h,zoom,c.lon,c.lat,flat].join('/')
  let cached=maps.get(canvas)
  if(!cached||cached.key!==key||cached.a!==a||cached.material!==material){cached={key,a,material,p:projection(a,material,c,w,h,zoom,flat)};maps.set(canvas,cached)}
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  const {image,pos,tangent,cells,weights,sample,grain,secondary,texXY,broadXY,stone,rim,airSlant,forward,north,east,r}=cached.p
  const wetIds=new Int32Array(4),wetWeights=new Float32Array(4)
  const {sun,moon,illuminated}=skyAt(f.day,hour),out=image.data,albedo=material.color.data,normals=material.normals
  const palette=new Float32Array(3)
  const step=Math.min(7,Math.floor(hour/3)),s=hour/3-step,lo=p.hours[step].cloud,hi=p.hours[step+1].cloud
  const detailed=(a.settings.terrainVersion??0)>=9,field=detailed&&clouds?cloudField(a,f,hour):null
  const biomes=planetBiomes(a),foliage=potentialFlora(a).colors,seasonal=seasonalPalette(a,f)
  const shores=detailed&&p.sections?.length&&p.grains?globeShores.get(material.waterKind):undefined
  const waterLevels=shores?riverWater(a,f,hour):null
  const fixed=detailed?groundFrame(a,f,material,cached.p,biomes,foliage,seasonal):null
  const coastal=detailed?coastalOptics(a,f,hour):null
  const seaTone=coastal?new Float32Array(f.sediment.length):null
  if(seaTone&&coastal)for(let i=0;i<seaTone.length;i++){const v=f.sediment[i];seaTone[i]=v+(1-v)*coastal(i)}
  const sampleSea=(i:number)=>seaTone![i]
  const cover=field?.cover??new Float32Array(lo.length)
  if(!field)for(let i=0;i<lo.length;i++)cover[i]=lo[i]+(hi[i]-lo[i])*s
  const optics=viewAtmosphere(p.atmosphereHours,hour),air=newAirLight()
  const oscillation=new Float32Array(p.upperEast.length),phase=(hour+f.day*24)*.21
  for(let i=0;i<oscillation.length;i++)oscillation[i]=.18*Math.sin(phase+p.upperEast[i]*.31)
  const hx=sun[0]+forward[0],hy=sun[1]+forward[1],hz=sun[2]+forward[2],hl=1/Math.max(1e-6,Math.hypot(hx,hy,hz))
  const seaIce=oceanIceAt(p.oceanHours,hour,f.ice)
  for(let j=0;j<sample.length;j++){
    const tex=sample[j];if(tex<0)continue
    const k=j*4,b=tex*4,x=pos[j*3],y=pos[j*3+1],z=pos[j*3+2]
    const a0=cells[k],a1=cells[k+1],a2=cells[k+2],a3=cells[k+3],fx=weights[2*j],fy=weights[2*j+1]
    const cell=fy<.5?(fx<.5?a0:a1):(fx<.5?a2:a3),g=grain[j]+secondary[j]*oscillation[cell]
    const v0=cover[a0]+(cover[a1]-cover[a0])*fx,v1=cover[a2]+(cover[a3]-cover[a2])*fx
    const vapor=v0+(v1-v0)*fy
    const sunAlt=x*sun[0]+y*sun[1]+z*sun[2],moonAlt=Math.max(0,x*moon[0]+y*moon[1]+z*moon[2])*illuminated
    const daylight=bound((sunAlt+.12)/.27),direct=Math.max(0,sunAlt)
    let disk=clouds?bound((vapor-.20)*1.65+g*.98)*bound(vapor*5):0
    const eastSun=-tangent[k+1]*sun[0]+tangent[k]*sun[2]
    const northSun=tangent[k+2]*sun[1]-tangent[k+3]*(tangent[k]*sun[0]+tangent[k+1]*sun[2])
    let shadowDensity=disk
    if(field){
      const cx=texXY[j*2],cy=texXY[j*2+1],cl=tangent[k+2]
      disk=field.density(cx,cy)
      if(sunAlt>0){
        const shift=shadowOffset(sunAlt)
        shadowDensity=field.density(cx+eastSun*shift/Math.max(.14,cl),cy-northSun*shift)
      }
    }
    const cloud=field?bound((disk-.18)*1.40):Math.round(bound((disk-.22)*1.73)*8)/8
    const shadow=bound(disk*(.52+.27*direct)+(cover[a1]-cover[a0])*eastSun+(cover[a0]-cover[a2])*northSun)
    if(optics){
      // 격자 평균 운량은 이미 직달·산란 표본에 들어 있다. 구름 내부의 짙은 부분만 추가 차폐한다.
      const localBlock=clouds?.7*bound(disk-vapor):0
      sampleAirLight(air,optics,a0,a1,a2,a3,fx,fy,sunAlt,moonAlt,field?beamThroughCloud(shadowDensity,vapor):1-localBlock)
    }
    const light=.16+.43*daylight+.46*direct+.13*moonAlt
    let kind=material.waterKind[tex],water=kind!==0
    let red=albedo[b],green=albedo[b+1],blue=albedo[b+2]
    let coastChanged=false
    const shore=shores?.source[tex]??-1
    if(shore>=0&&shores&&waterLevels&&kind!==3){
      const marine=!!a.marine[shore],stage=waterLevels.node(shore),floor=shores.bed[tex]+stage.change
      if(water||reachesShore(a,p.grains!.tidalConnected,cell,shore,shores.bed[tex])){
        const submerged=stage.level>floor
        coastChanged=submerged!==water
        water=submerged;kind=water?(marine?1:2):0
        if(water){
          const shallow=1/(1+Math.max(0,stage.level-floor)/14)
          if(coastChanged||!marine){red=82+35*shallow;green=151+22*shallow;blue=166+5*shallow}
        }else if(coastChanged){red=151+g*14;green=137+g*11;blue=113+g*9}
      }
    }else if(p.coastShift){
      const d=p.coastShift
      const change=(d[a0]*(1-fx)+d[a1]*fx)*(1-fy)+(d[a2]*(1-fx)+d[a3]*fx)*fy
      const physical=change>0,share=bound(Math.abs(change)*1.6)
      if(share>0&&water!==physical){
        coastChanged=true
        red+=((physical?72:158)+g*14-red)*share
        green+=((physical?135:141)+g*14-green)*share
        blue+=((physical?139:113)+g*14-blue)*share
        if(share>.5)water=physical
      }
    }
    const weather=water?seaIce:f.snow
    const f0=weather[a0]*(1-fx)+weather[a1]*fx,f1=weather[a2]*(1-fx)+weather[a3]*fx
    const amount=f0*(1-fy)+f1*fy
    const retention=!water&&detailed?(fixed&&!coastChanged?fixed[k+3]:Math.max(.52,1-Math.hypot(normals[tex*2],normals[tex*2+1])*.004)+.08*secondary[j]):1
    let frost=water?bound(amount*(1+g*.10)):bound((amount-4)/80*retention)
    if(!water&&p.alpineSnow&&material.heightM){
      const east=normals[tex*2]/Math.max(.2,tangent[k+2]),north=normals[tex*2+1]
      const grade=Math.hypot(east,north),facingNorth=grade>0?north/grade:0
      let sum=0,land=0
      for(let q=0;q<4;q++){
        const id=cells[k+q]
        if(a.marine[id])continue
        const w=(q%2?fx:1-fx)*(q<2?1-fy:fy)
        sum+=w*slopeSnowCover(p.alpineSnow,id,material.heightM[tex]-a.elevation[id]*4800,facingNorth,tangent[k+3],f.temperature[id])
        land+=w
      }
      frost=land>0?bound(sum/land*retention):0
    }
    if(water){
      let plume=bound((f.sediment[a0]*(1-fx)+f.sediment[a1]*fx)*(1-fy)+(f.sediment[a2]*(1-fx)+f.sediment[a3]*fx)*fy)
      if(seaTone&&a.marine[a0]&&a.marine[a1]&&a.marine[a2]&&a.marine[a3]){
        plume=blend4(seaTone,a0,a1,a2,a3,fx,fy)
      }else if(seaTone&&kind===1){
        wetIds[0]=a0;wetIds[1]=a1;wetIds[2]=a2;wetIds[3]=a3
        wetWeights[0]=(1-fx)*(1-fy);wetWeights[1]=fx*(1-fy);wetWeights[2]=(1-fx)*fy;wetWeights[3]=fx*fy
        let nearest=-1,weight=-1
        for(let k=0;k<4;k++)if(a.marine[wetIds[k]]&&wetWeights[k]>weight){nearest=wetIds[k];weight=wetWeights[k]}
        plume=coastalSample(a,sampleSea,nearest,wetIds,wetWeights)
      }
      if(kind===1){
        if(a.margin){
          const depth=shore>=0&&shores&&waterLevels?waterLevels.node(shore).level-shores.bed[tex]:
            -5500*blend4(a.elevation,a0,a1,a2,a3,fx,fy)
          const through=marineTransmission(depth,plume)
          // 수심 지도에는 심해 사면이 보이고, 자연색의 외해는 표층 산란과 대기광을 받는다.
          red=43+(86-43)*through;green=101+(154-101)*through;blue=124+(151-124)*through
        }
        red+=32*plume;green+=10*plume;blue-=12*plume
      }
      const jade=bound((green-95)/78)
      red=red*.63+11*jade;green=green*.91+15*jade;blue=blue*.97+3*jade
    }else{
      if(fixed&&!coastChanged){
        red=fixed[k];green=fixed[k+1];blue=fixed[k+2]
      }else{
        landColor(palette,a,f,biomes,foliage,seasonal,cell,cells,weights,j,normals,tex,stone,detailed,red,green,blue)
        red=palette[0];green=palette[1];blue=palette[2]
      }
    }
    if(water&&frost>0){
      const shear=bound(.25+.075*(Math.abs(f.east[cell])+Math.abs(f.north[cell])))
      const fracture=Math.abs(secondary[j]+g*.56+.05*Math.sin(x*18+z*13))
      const seam=bound(1-fracture/.105)**2*shear
      const floe=bound(.53+g*1.9+secondary[j]*.44)
      const cover=bound(frost+g*1.8*frost*(1-frost))
      red+=(178+43*floe-60*seam-red)*cover
      green+=(199+29*floe-46*seam-green)*cover
      blue+=(196+25*floe-29*seam-blue)*cover
    }else{red+=(222-red)*frost;green+=(229-green)*frost;blue+=(215-blue)*frost}
    const normalX=normals[tex*2],normalY=normals[tex*2+1]
    const facing=normalX*eastSun+normalY*northSun
    let relief=water?0:Math.max(-43,Math.min(40,Math.round(facing*.95/3)*3))*(optics?air.beam:daylight)
    if(detailed&&!water){
      const broad=broadXY[2*j]*eastSun+broadXY[2*j+1]*northSun
      const fine=zoom>1?1:.70
      const east=normalX/Math.max(.2,tangent[k+2])
      relief=facetLight((east*eastSun+normalY*northSun)*fine/260,broad,Math.hypot(east,normalY)/260,optics?air.beam:daylight,sunAlt)
      if(optics)relief*=air.green
    }
    const glint=water&&!flat?Math.max(0,(x*hx+y*hy+z*hz)*hl)**(82-2*Math.min(16,Math.abs(f.east[cell])))*(optics?air.beam:direct)*35*(1-frost):0
    const twilight=Math.max(0,1-Math.abs(sunAlt+.015)/.18),night=1-daylight,edge=rim[j]
    const local=light*(1-.30*shadow)
    if(optics){
      // 한 행성 픽셀에서 지표 안개가 차지하는 면적. 조밀한 중심과 비스듬한 가장자리가 더 진하다.
      const fogCover=(a.settings.terrainVersion??0)>=9?bound(.36+.28*air.fog+.14*edge+.19*secondary[j]):1
      const veil=airVeil(air,0,airSlant[j])*fogCover
      red=(red*air.red+relief+glint)*(1-veil)+air.hazeRed*veil+edge*(8+twilight*23)
      green=(green*air.green+relief+glint*.94)*(1-veil)+air.hazeGreen*veil+edge*(15+daylight*5)
      blue=(blue*air.blue+relief+glint*.7)*(1-veil)+air.hazeBlue*veil+edge*(24+daylight*4)
    }else{
      red=red*local+relief+glint+twilight*10+edge*(8+twilight*23)
      green=green*local+relief+glint*.94+night*6+edge*(15+daylight*5)
      blue=blue*local+relief+glint*.7+night*14+edge*(24+daylight*4)
    }
    if(cloud){
      const cday=bound((sunAlt+.09)*4),lit=cday*.56+direct*.46,crest=Math.round(bound(disk)*5)/5
      const cr=38+lit*(130+55*crest)+twilight*34, cg=48+lit*(124+56*crest)+twilight*16,cb=66+lit*(93+60*crest)
      red+=(cr-red)*cloud*.87;green+=(cg-green)*cloud*.87;blue+=(cb-blue)*cloud*.87
    }
    out[k]=Math.round(red/2)*2;out[k+1]=Math.round(green/2)*2;out[k+2]=Math.round(blue/2)*2
  }
  const ctx=renderContext(canvas);ctx.putImageData(image,0,0)
  if(focus<0)return
  const loc=cellAngles(focus,a.width,a.height),pt=direction(loc.lon,loc.lat)
  if(flat||dot(pt,forward)>.03){
    const cx=flat?(loc.lon/TAU+.5)*w:w/2+r*dot(pt,east),cy=flat?(.5-loc.lat/Math.PI)*h:h/2-r*dot(pt,north)
    const xx=Math.round(cx),yy=Math.round(cy);ctx.fillStyle='#33413f';ctx.fillRect(xx-3,yy,7,1);ctx.fillRect(xx,yy-3,1,7)
    ctx.fillStyle='#f1e4b9';for(const d of [-5,3]){ctx.fillRect(xx+d,yy,3,1);ctx.fillRect(xx,yy+d,1,3)}
  }
}

