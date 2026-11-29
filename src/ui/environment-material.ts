import { connectedHabitats,habitats,marineHabitatWeights,waterDomain } from '../core/connected-habitats.ts'
import { seasonalGround,seasonalPalette } from './seasonal-palette.ts'
import { potentialFlora } from '../core/potential-flora.ts'
import { regionFloraSampler } from '../core/region-flora.ts'
import { slopeSnowCover } from './slope-snow.ts'
import { lithologies,surfaceExposure,surfaceWetness } from '../core/geologic-history.ts'
import { breakingFraction,oceanIceAt } from '../core/ocean-column.ts'
import type { EnvironmentFrame } from '../core/abiotic.ts'
import { waterSample,surfaceVelocity } from '../core/water-reading.ts'
import { hourValue } from '../core/planet-model.ts'
import { skyAt } from '../core/planet-clock.ts'
import { clamp, type SurfaceFields } from '../core/abiotic-terrain.ts'
import type { ContinentalAtlas } from '../core/continental.ts'
import { regionCell,regionNoise,regionRow } from '../core/region.ts'
import { mod,TAU } from '../core/sphere.ts'
import { globeShores,paintRivers } from './globe-surface.ts'
import { airVeil,newAirLight,sampleAirLight,viewAtmosphere } from './atmosphere-light.ts'

export const envLayers={
  potential:'지형별 잠재 식생',habitats:'연결된 잠재 환경',seasonal:'계절 관측 식생 후보',floodplain:'범람원 저류',
  lithology:'표층 아래 암종',fog:'지표 안개',swell:'너울 높이',spring:'샘 유출',surface:'지표와 수면',elevation:'해발과 수심',temperature:'기온',humidity:'상대습도',wind:'지표풍',
  rain:'강수',salinity:'염분',soil:'토양수분',snow:'적설 수량',perennial:'눈의 잔존 연수',flow:'하천 유량',cloud:'구름량',seaTemp:'표층 수온',tide:'조위',current:'해류',front:'전선 지수',bedChange:'침식과 퇴적'
}
export function fieldAt<K extends string>(samples:ReadonlyArray<Record<K,Float32Array>>|undefined,key:K,i:number,hour:number){
  if(!samples?.length)return 0
  const pos=clamp(hour/3,0,samples.length-1),k=Math.floor(pos),t=pos-k
  return samples[k][key][i]*(1-t)+samples[Math.min(k+1,samples.length-1)][key][i]*t
}
export type EnvLayer=keyof typeof envLayers
export const envLegends:Record<EnvLayer,string>={
  potential:'숲은 녹색, 건조지는 황토색, 노출 암반은 회갈색입니다. 한 지점의 후보들이 함께 색을 냅니다. 파란 물길을 포함한 세부 기질과 수심은 지점의 식생 단면에서 볼 수 있습니다.',
  habitats:'황토는 건조지, 녹색은 숲·강변, 회백색은 한랭지·고산, 청록은 연안, 남색은 외해입니다. 인접 환경의 비중에 따라 중간색이 나타납니다.',
  seasonal:'염습지는 청록색, 사구는 모래색, 고산 초지는 연두색입니다. 지수가 클수록 색이 짙어집니다. 회갈색은 평가 범위 밖이거나 지수가 낮은 육지입니다.',
  floodplain:'하루 마감 범람원 저류 · 격자 전체 면적당 환산 수심. 황토색 0 mm · 청록색 약 2.3 mm · 남색 10 mm 이상',
  lithology:'육지의 기반암 분포 · 지점을 눌러 암종과 피복 깊이 확인',fog:'짙은 녹회색은 맑은 지표 · 회백색은 짙은 안개',swell:'청록에서 황백색으로 갈수록 높은 너울 (0–4 m)',spring:'황토에서 청록으로 갈수록 많은 하루 용출량 (로그 눈금)',
  front:'회갈색에서 연보라로 갈수록 기온·습도 차이와 저층 수렴이 큰 구역',cloud:'짙은 남색은 맑은 하늘, 밝은 회색은 많은 구름',seaTemp:'남색 −3 °C　·　회백색 15 °C　·　주황 35 °C',
  tide:'갈색 저조 −1 m　·　모래색 평균 해면　·　청록 고조 +1 m',current:'화살표는 표층 해류의 방향 · 진한 청록일수록 빠른 흐름',
  bedChange:'주황 침식　·　회백색 초기 높이　·　청록 퇴적 (±10 cm 범위)',
  surface:'모래 · 노출 암반 · 적설 · 얕은 물 · 외해',elevation:'남색 해저 −5,500 m　·　모래색 해안 0 m　·　밝은 산지 +4,800 m',
  temperature:'남색 −30 °C　·　회백색 0 °C　·　주황 +35 °C',humidity:'황토 0%　·　연두 50%　·　청록 100%',
  wind:'화살표는 이동 방향 · 진한 청록일수록 빠른 바람 (0–18 m/s)',rain:'회갈색 0　·　청록 2　·　남색 8 mm/일 이상 (비와 눈의 물 환산량)',
  salinity:'강물 0　·　민트색 기수 15　·　남색 외해 35 g/kg · 보라색은 모형 범위 밖 농축 · 회색은 액체 부족',soil:'모래색 건조　·　짙은 청록 포화 (0–100%)',
  perennial:'무설·계절설은 갈색, 여름을 넘긴 잔설은 연청색, 세 번 이상 연속 확인된 다년설은 밝은 흰색 · 바다는 남색',
  snow:'회갈색 0　·　하늘색 30　·　흰색 100 mm 이상 (눈 속 물의 양)',flow:'회갈색 0　·　청록 지류　·　남색 본류 (유량의 로그 눈금)'
}
const earth=[[88,107,104],[172,160,127],[224,214,185]],water=[[22,53,79],[55,124,137],[156,201,177]]
const dryWet=[[186,152,109],[196,197,153],[62,146,144],[32,77,98]]
const tempColors=[[55,72,117],[105,157,186],[209,214,188],[218,160,102],[173,81,61]]
const saltColors=[[153,206,173],[112,179,166],[66,138,155],[34,79,116]]
const snowColors=[[132,122,109],[133,168,179],[216,230,221],[245,243,224]]
const unsampledWater=[[91,137,151],[49,88,111]]
function ramp(palette:number[][],value:number){
  const v=clamp(value,0,.999999)*(palette.length-1),k=Math.floor(v),f=v-k
  return palette[k].map((c,j)=>Math.round(c+(palette[k+1][j]-c)*f))
}
export type PlanetMaterial={color:ImageData;normals:Int8Array;waterKind:Uint8Array;heightM?:Int16Array}
export function environmentTexture(a:ContinentalAtlas,t:SurfaceFields,f:EnvironmentFrame,layer:EnvLayer,material:PlanetMaterial,route:Uint8Array|null,hour=12){
  const base=material.color
  const seaIce=layer==='surface'?oceanIceAt(f.planet?.oceanHours,hour,f.ice):f.ice
  const w=a.width,h=a.height,n=w*h
  const palette=new Uint8ClampedArray(n*3)
  let size=layer==='surface'||layer==='habitats'||layer==='seasonal'||layer==='potential'?base.width:Math.max(768,w*3)
  size=Math.min(2048,size);const rows=Math.round(size*h/w)
  const image=new ImageData(size,rows),out=image.data
  const dec=.4091*Math.sin(TAU*f.day/360),sunEast=new Float32Array(size),sunMeridian=new Float32Array(size)
  for(let x=0;x<size;x++){
    const delta=-.7-TAU*((x+.5)/size-.5)
    sunEast[x]=Math.cos(dec)*Math.sin(delta);sunMeridian[x]=Math.cos(dec)*Math.cos(delta)
  }
  const habitat=layer==='potential'?potentialFlora(a):layer==='seasonal'?{colors:seasonalPalette(a,f)}:layer==='habitats'?connectedHabitats(a):null
  if(habitat){
    const {colors}=habitat
    const domains=Uint8Array.from({length:n},(_,i)=>waterDomain(a,i))
    const columns=(shift:number)=>Int32Array.from({length:size},(_,x)=>
      mod(Math.floor((x+.5)*w/size-.5)+Math.floor(shift),w))
    const ordinary=columns(0),polar=columns(w/2)
    const ids=new Int32Array(4)
    const shores=layer==='habitats'&&a.margin?globeShores.get(material.waterKind):undefined
    const marineWeights=new Float64Array(habitats.length)
    for(let y=0;y<rows;y++){
      const gy=(y+.5)*h/rows-.5,iy=Math.floor(gy),fy=gy-iy
      const top=regionRow(a,iy),bottom=regionRow(a,iy+1)
      const topCol=top.shift?polar:ordinary,bottomCol=bottom.shift?polar:ordinary
      const texY=Math.floor((y+.5)*base.height/rows)
      for(let x=0;x<size;x++){
        const gx=(x+.5)*w/size-.5,ix=Math.floor(gx),fx=gx-ix,pixel=4*(y*size+x)
        const tex=texY*base.width+Math.floor((x+.5)*base.width/size),kind=material.waterKind[tex]
        const domain=kind===1?2:kind===2||(kind===3&&layer==='potential')?1:0
        ids[0]=top.y*w+topCol[x];ids[1]=top.y*w+(topCol[x]+1)%w
        ids[2]=bottom.y*w+bottomCol[x];ids[3]=bottom.y*w+(bottomCol[x]+1)%w
        let total=0,red=0,green=0,blue=0
        let coast=0,inflow=0,marine=0
        for(let k=0;k<4;k++){
          const id=ids[k]
          const weight=(k%2?fx:1-fx)*(k<2?1-fy:fy)
          if(domain===2&&shores&&a.marine[id]){
            marine+=weight
            if(a.margin!.land[id]>=0)coast+=weight
            if(a.rivers.active[id])inflow+=weight*a.runoff[id]
          }
          if(domains[id]!==domain)continue
          red+=weight*colors[3*id];green+=weight*colors[3*id+1];blue+=weight*colors[3*id+2];total+=weight
        }
        if(shores&&domain===2&&shores.source[tex]>=0&&marine>0&&marine<1){
          const depth=-shores.bed[tex]
          marineHabitatWeights(marineWeights,depth,coast/marine,inflow/marine)
          // 해저 단면이 놓인 물가에서만 실제 바닥을 강조한다. 혼합 격자의 양 끝은
          // 원래 기후 지도와 이어져 해안 단면의 끝이 외해의 수직 색띠로 남지 않는다.
          const shoreWeight=4*marine*(1-marine)
          const broadWeight=(1-shoreWeight)/Math.max(total,1e-9)
          total=1;red*=broadWeight;green*=broadWeight;blue*=broadWeight
          for(let h=9;h<=12;h++){
            const color=habitats[h][1],weight=shoreWeight*marineWeights[h]
            red+=color[0]*weight;green+=color[1]*weight;blue+=color[2]*weight
          }
        }
        const fallback=layer==='potential'&&domain?unsampledWater[domain-1]
          :(layer==='seasonal'||layer==='potential')&&!domain?seasonalGround:habitats[domain===2?10:domain===1?8:7][1]
        const shade=clamp((base.data[4*tex]+base.data[4*tex+1]+base.data[4*tex+2]-365)*.055,-12,12)
        out[pixel]=(total?red/total:fallback[0])+shade;out[pixel+1]=(total?green/total:fallback[1])+shade
        out[pixel+2]=(total?blue/total:fallback[2])+shade;out[pixel+3]=255
      }
    }
    return image
  }
  for(let i=0;i<n&&layer!=='surface';i++){
    let c:number[]
    switch(layer){
      case 'habitats':case 'seasonal':case 'potential':continue
      case 'floodplain':c=a.marine[i]?[54,73,77]:ramp([[177,155,114],[69,138,139],[32,76,100]],Math.log1p(f.floodplain?.storedMm[i]??0)/Math.log(11));break
      case 'lithology':c=a.marine[i]?[53,96,111]:[...lithologies[a.geology?.lithology[i]??0].rgb];break
      case 'fog':c=ramp([[66,81,79],[153,170,162],[224,228,210]],fieldAt(f.planet?.atmosphereHours,'fog',i,hour));break
      case 'swell':c=a.marine[i]?ramp([[26,64,85],[68,142,144],[224,216,167]],fieldAt(f.planet?.oceanHours,'swellHeight',i,hour)/4):[124,120,104];break
      case 'spring':c=a.marine[i]?[53,96,111]:ramp(dryWet,Math.log1p(f.planet?.groundwater?.spring[i]??0)/3);break
      case 'front':c=ramp([[84,99,99],[151,143,160],[225,189,209]],f.planet?.front[i]??0);break
      case 'cloud':c=ramp([[30,53,75],[120,145,158],[235,235,218]],f.planet?hourValue(f.planet.hours,'cloud',i,hour):0);break
      case 'seaTemp':c=a.marine[i]&&f.planet?ramp(tempColors,(hourValue(f.planet.hours,'seaTemp',i,hour)+3)/38):[108,107,94];break
      case 'tide':c=a.marine[i]&&f.planet?ramp([[159,104,76],[197,190,157],[47,139,151]],.5+hourValue(f.planet.hours,'tide',i,hour)/2):[106,104,90];break
      case 'current':c=a.marine[i]&&f.planet?ramp(dryWet,Math.hypot(f.planet.currentEast[i],f.planet.currentNorth[i])):[112,107,92];break
      case 'bedChange':c=ramp([[178,100,67],[190,187,165],[45,131,137]],.5+(f.planet?.bedChange[i]??0)*5);break
      case 'elevation':c=t.elevation[i]<0?ramp(water,(t.elevation[i]+5500)/5500):ramp(earth,.46+t.elevation[i]/9000);break
      case 'temperature':c=ramp(tempColors,(f.temperature[i]+32)/70);break
      case 'humidity':c=ramp(dryWet,f.humidity[i]/100);break
      case 'wind':c=ramp(dryWet,Math.hypot(f.east[i],f.north[i])/18);break
      case 'rain':c=ramp(dryWet,Math.sqrt((f.rain[i]+f.snowfall[i])/8));break
      case 'salinity':{
        const sample=waterSample(f,i,hour),salt=sample.salinity
        c=!a.water[i]&&!a.rivers.active[i]?[114,111,94]:!sample.valid?[127,121,118]:salt>44?[178,100,142]:ramp(saltColors,salt/35);break
      }
      case 'soil':c=a.marine[i]||a.water[i]===2?[54,82,93]:ramp(dryWet,f.soil[i]/100);break
      case 'perennial':{
        const years=f.planet?.alpineSnow?.years[i]??0
        c=a.marine[i]?[45,74,85]:years>=3?[234,239,227]:years>0?[133,188,196]:[132,122,109];break
      }
      case 'snow':c=ramp(snowColors,Math.sqrt(f.snow[i]/100));break
      case 'flow':c=a.marine[i]&&!a.rivers.active[i]?[64,92,104]:f.flow[i]>0?ramp(dryWet,Math.log1p(f.flow[i])/6):[129,121,98];break
    }
    palette.set(c,3*i)
  }
  for(let y=0;y<rows;y++){
    const ay=Math.min(h-1,Math.floor((y+.5)*h/rows))*w,by=Math.floor(y*base.height/rows)*base.width
    const lat=Math.PI*(.5-(y+.5)/rows),northA=Math.cos(lat)*Math.sin(dec),northB=Math.sin(lat)
    for(let x=0;x<size;x++){
      const j=(y*size+x)*4,i=ay+Math.floor((x+.5)*w/size),b=4*(by+Math.floor(x*base.width/size))
      const r=base.data[b],g=base.data[b+1],blue=base.data[b+2]
      if(layer==='surface'){
        const marine=material.waterKind[b/4]!==0
        const frost=marine?seaIce[i]:clamp((f.snow[i]-3)/72,0,.92)
        const plume=marine?f.sediment[i]:0,wet=marine?0:clamp(f.soil[i]/200,0,.4)
        const shade=marine?0:clamp(Math.round((material.normals[b/2]*sunEast[x]+material.normals[b/2+1]*(northA-northB*sunMeridian[x]))*.68/2)*2,-40,42)
        const rawR=marine?r+plume*50:r+12-wet*21
        const rawG=marine?g+plume*24:g-6-wet*18
        out[j]=rawR+(216-rawR)*frost+shade;out[j+1]=rawG+(226-rawG)*frost+shade;out[j+2]=blue+(222-blue)*frost+shade
      }else{
        const shade=clamp((r+g+blue-365)*.055,-12,12)
        out[j]=palette[3*i]+shade;out[j+1]=palette[3*i+1]+shade;out[j+2]=palette[3*i+2]+shade
      }
      out[j+3]=255
    }
  }
  if(layer!=='wind'&&layer!=='flow'&&layer!=='current')return image
  const canvas=document.createElement('canvas');canvas.width=size;canvas.height=rows
  const ctx=canvas.getContext('2d')!;ctx.putImageData(image,0,0);ctx.strokeStyle='#f2efcc';ctx.lineWidth=2
  if(layer==='flow'){
    paintRivers(ctx,a,route,false,f.flow)
    return ctx.getImageData(0,0,size,rows)
  }
  for(let y=14;y<rows;y+=26)for(let x=13;x<size;x+=28){
    const i=Math.floor(y/rows*h)*w+Math.floor(x/size*w),u=layer==='current'?(f.planet?.currentEast[i]??0)*18:f.east[i],v=layer==='current'?-(f.planet?.currentNorth[i]??0)*18:-f.north[i],length=Math.hypot(u,v)
    if(length<.4)continue
    const dx=u/length,dy=v/length,l=Math.min(12,3+length*.7),ex=x+dx*l,ey=y+dy*l
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(ex,ey);ctx.lineTo(ex-4*dx+3*dy,ey-4*dy-3*dx)
    ctx.moveTo(ex,ey);ctx.lineTo(ex-4*dx-3*dy,ey-4*dy+3*dx);ctx.stroke()
  }
  return ctx.getImageData(0,0,size,rows)
}

import { broadRelief,blend4,cloudField,shadowOffset,beamThroughCloud } from './surface-light.ts'
import { materialGrain } from './material-grain.ts'
import { rockTile } from './rock-surface.ts'
import { facetLight,freshwaterRGB } from './land-water-light.ts'
import { coastalOptics,coastalSample,bedTransmission,marineTransmission } from './coastal-optics.ts'
import { coastMaterial } from '../core/continental-margin.ts'
import { riverWater } from '../core/river-surface.ts'
import { vegetationPalette,vegetationRelief } from './region-vegetation.ts'
import { bayer4,stylizeWeatherWater } from './region-pixel-art.ts'

type Patch=ReturnType<typeof import('../core/region.ts').regionPatch>
const foliageCover=new WeakMap<Patch['rgba'],Uint8ClampedArray>()
function coverForTile(a:ContinentalAtlas,p:Patch){
  let mask=foliageCover.get(p.rgba)
  if(!mask){
    const flora=regionFloraSampler(a,p)
    mask=Uint8ClampedArray.from(p.waterKind,(water,i)=>{
      if(water||p.shoreLevel[i]<=vegetationPalette.coastStartM)return 0
      const {canopy,shrub,herb}=flora(i)
      const cover=canopy+shrub+herb
      const shore=clamp((p.shoreLevel[i]-vegetationPalette.coastStartM)/vegetationPalette.coastEdgeM,0,1)
      const bank=clamp(p.proximity[i]/(p.grid.density*vegetationPalette.bankFadeCells),0,1)
      // 암석 틈의 성긴 초본은 넓은 암면을 가리지 않는다.
      return 255*cover*clamp((cover-.20)/.35,0,1)*shore*bank
    })
    foliageCover.set(p.rgba,mask)
  }
  return mask
}

export function regionWeather(a:ContinentalAtlas,t:SurfaceFields,f:EnvironmentFrame,p:Patch,left:number,top:number,size:number,d:number,hour=12,factor=1,seaHour=hour,sediment?:number,clouds=true){
  const rows=p.waterKind.length/size,img=new ImageData(size,rows),out=img.data
  const dx=1/d,phase=f.day*.83+a.detailSeed%125+(f.planet?hour*.64:0)
  const ids=new Int32Array(4),weights=new Float64Array(4)
  const sky=f.planet?skyAt(f.day,hour):null
  const freshColor=new Float64Array(3)
  const optics=viewAtmosphere(f.planet?.atmosphereHours,hour),air=newAirLight()
  const physical=(a.settings.terrainVersion??0)>=8
  const detailedSurface=(a.settings.terrainVersion??0)>=9
  const landform=broadRelief(a),field=detailedSurface&&clouds?cloudField(a,f,hour):null
  const coastal=detailedSurface?coastalOptics(a,f,hour):null
  const dots=detailedSurface&&f.planet?materialGrain(a,p,left,top,size,rows,d):null
  const outcrop=dots&&a.geology?rockTile(a,p,dots):null
  const detailWeight=clamp(d/96,.32,1)
  const velocity=surfaceVelocity(a,f,hour)
  const hydraulic=p.bank&&f.planet?.sections?riverWater(a,f,hour,factor,seaHour):null
  const seaIce=oceanIceAt(f.planet?.oceanHours,hour,f.ice)
  const bakedRelief=vegetationRelief.get(p.rgba)
  const vegetation=bakedRelief&&a.geology?coverForTile(a,p):null
  const foliage=vegetation?potentialFlora(a).colors:null
  const grains=f.planet?.grains,sections=f.planet?.sections,pos=clamp(hour/3,0,8),k0=Math.floor(pos),k1=Math.min(k0+1,8),blend=pos-k0
  const sunNorth=Math.sin(.4091*Math.sin(TAU*f.day/360))
  for(let y=0;y<rows;y++){
    const gy=(top+y+.5)*dx
    const latitude=Math.PI*(.5-gy/a.height),latDistance=Math.sin(latitude)*a.height/Math.PI
    const sinLat=Math.sin(latitude),cosLat=Math.cos(latitude),circle=cosLat*a.width/TAU
    const by=Math.floor(gy-.5),fy=gy-.5-by,lightNorth=clamp(sunNorth-Math.sin(latitude)*.82,-.95,.95)
    for(let x=0;x<size;x++){
      const j=y*size+x,k=4*j,gx=(left+x+.5)*dx
      const cell=regionCell(a,gx,gy),local=hydraulic?.pixel(p,j,cell),water=local?.kind??p.waterKind[j]
      let opticalDepth=local?Math.min(1,local.depth/(water===1?6:water===2?3:.66)):p.waterDepth[j]
      const channelOwner=local?.owner??p.owner[j]
      const i=water===3&&channelOwner>=0?channelOwner:cell
      const bx=Math.floor(gx-.5),fx=gx-.5-bx
      ids[0]=regionCell(a,bx,by);ids[1]=regionCell(a,bx+1,by);ids[2]=regionCell(a,bx,by+1);ids[3]=regionCell(a,bx+1,by+1)
      weights[0]=(1-fx)*(1-fy);weights[1]=fx*(1-fy);weights[2]=(1-fx)*fy;weights[3]=fx*fy
      let snow=0,wet=0,u=0,v=0,ice=0,plume=0,domain=0,coverSoil=0
      for(let m=0;m<4;m++){
        const k=ids[m],q=weights[m];u+=q*f.east[k];v+=q*f.north[k]
        if(water===1?!a.marine[k]:a.marine[k])continue
        domain+=q;snow+=q*f.snow[k];wet+=q*f.soil[k];ice+=q*seaIce[k];plume+=q*f.sediment[k];coverSoil+=q*t.regolith[k]
      }
      if(domain>.001){snow/=domain;wet/=domain;ice/=domain;plume/=domain;coverSoil/=domain}
      if(water===3){plume=f.sediment[i]}
      if(coastal&&water===1){
        const neighbor=p.bank?.neighbor[j]??cell
        const home=a.marine[neighbor]?neighbor:a.marine[cell]?cell:-1
        const tint=coastalSample(a,coastal,home,ids,weights)
        plume=1-(1-plume)*(1-tint)
      }
      if(sediment!==undefined&&water)plume=sediment
      if(detailedSurface&&local&&water)opticalDepth=1-(a.margin&&water===1?marineTransmission(local.depth,plume):bedTransmission(local.depth,plume))
      const lon=(mod(gx,a.width)/a.width-.5)*TAU
      const sunUp=sky?cosLat*(Math.cos(lon)*sky.sun[0]+Math.sin(lon)*sky.sun[2])+sinLat*sky.sun[1]:1
      if(optics&&sky){
        const wx=Math.cos(latitude)*Math.cos(lon),wy=Math.sin(latitude),wz=Math.cos(latitude)*Math.sin(lon)
        const sun=wx*sky.sun[0]+wy*sky.sun[1]+wz*sky.sun[2]
        const moon=Math.max(0,wx*sky.moon[0]+wy*sky.moon[1]+wz*sky.moon[2])*sky.illuminated
        let transmission=1
        if(field&&sun>0){
          const reflected=cosLat<0,canonicalY=mod(gy,2*a.height)
          const cx=(mod(gx+(reflected?a.width/2:0),a.width)/a.width)*field.width-.5
          const cy=(canonicalY>a.height?2*a.height-canonicalY:canonicalY)/a.height*field.height-.5
          const at=(values:Float32Array)=>blend4(values,ids[0],ids[1],ids[2],ids[3],fx,fy)
          const east=(-Math.sin(lon)*sky.sun[0]+Math.cos(lon)*sky.sun[2])*(reflected?-1:1)
          const north=Math.abs(cosLat)*sky.sun[1]-sinLat*(Math.cos(lon)*sky.sun[0]+Math.sin(lon)*sky.sun[2])*(reflected?-1:1)
          const shift=shadowOffset(sun),vapor=at(field.cover)
          const disk=field.density(cx+shift*east/Math.max(.14,Math.abs(cosLat)),cy-shift*north)
          transmission=beamThroughCloud(disk,vapor)
        }
        sampleAirLight(air,optics,ids[0],ids[1],ids[2],ids[3],fx,fy,sun,moon,transmission)
      }
      const sx=circle*Math.cos(lon),sz=circle*Math.sin(lon)
      const bankNoise=dots?dots.bank[j]:sky&&f.planet?regionNoise(sx*3.4,latDistance*3.4,sz*3.4,a.detailSeed+137):0
      const grit=dots?dots.chips[j]:sky&&f.planet?regionNoise(sx*20,latDistance*20,sz*20,a.detailSeed+198):0
      // 파면·광물 띠는 세계 좌표에서 표본화해 인접 타일과 극점에서 이어진다.
      const grain=Math.sin(sx*37+latDistance*17+sz*28)+.6*Math.sin(sz*43-latDistance*23)
      let r=p.rgba[k],g=p.rgba[k+1],b=p.rgba[k+2]
      if(bakedRelief&&!p.waterKind[j]){const s=bakedRelief[j];r-=s*(s>0?1.04:.98);g-=s;b-=s*.84}
      let waterGlint=0,iceCover=0,sandShare=.45,gravelShare=.25,bedTexture=grit*11+bankNoise*8
      if(local&&water){const q=Math.min(1,opticalDepth);r=83-38*q;g=144-41*q;b=139-24*q}
      else if(local&&!water&&p.waterKind[j]){
        const shore=p.bank?.neighbor[j]??-1
        if(a.margin&&p.waterKind[j]===1&&shore>=0){
          const color=coastMaterial(a.margin.rock[shore],a.margin.gravel[shore],a.margin.mud[shore],bankNoise,grit)
          r=color[0];g=color[1];b=color[2]
        }else{r=154+grain*5;g=143+grain*5;b=116+grain*4}
      }
      if(water){
        const wind=Math.hypot(u,v),depth=opticalDepth,clear=Math.exp(-depth*3.2)*(1-plume*.75)
        const pattern=Math.sin(sx*4.2+sz*2.9+latDistance*3.1)+.66*Math.cos(sz*5.1-latDistance*2.5)
        // 바람의 동서·남북 성분에 따라 두 방향 파군이 받는 에너지를 배분한다.
        const eastShare=Math.abs(u)/(wind+.1)
        const waves=(.64+.53*eastShare)*Math.sin(28*(.5*sx+.36*sz+.15*latDistance)+Math.sign(u)*phase+2.6*pattern)+(.47+.44*(1-eastShare))*Math.cos(36*(.36*sx-.18*sz+.39*latDistance)-Math.sign(v)*.83*phase-pattern)
        const cross=Math.sin(17*sz+22*latDistance-phase*.6+pattern)
        const crest=waves+.2*cross+clamp((u-v)*.035,-.4,.4)
        let glint=crest>1.36&&pattern>-.4?(5+wind*.75)*(1-.55*clear):crest< -1.30?-3:0
        if(physical&&sky){
          // 고정 사선 카메라에서 태양과 시선의 이등분 방향에 맞는 잔물결만 밝게 반사한다.
          const cosLon=Math.cos(lon),sinLon=Math.sin(lon),cosLat=Math.cos(latitude),sinLat=Math.sin(latitude)
          const east=-sinLon*sky.sun[0]+cosLon*sky.sun[2]
          const radial=cosLon*sky.sun[0]+sinLon*sky.sun[2]
          const north=cosLat*sky.sun[1]-sinLat*radial,up=cosLat*radial+sinLat*sky.sun[1]
          const hx=east,hy=north-.42,hz=up+.9075
          const nx=.09*crest,ny=.07*cross,den=Math.sqrt((hx*hx+hy*hy+hz*hz)*(1+nx*nx+ny*ny))
          const spec=up>0&&den>0?Math.max(0,(hx*nx+hy*ny+hz)/den)**38:0
          glint=(glint>0?glint*.30:glint)+Math.round(9*spec)/9*(optics?air.beam:Math.max(0,up))*26
        }
        if(water===3&&local&&p.bank&&physical){
          const speed=velocity(i,local.depth),lateral=p.bank.lateral[j],along=p.bank.along[j]
          const lane=Math.sin(lateral*310+1.4*Math.sin(along*14+i)),offset=hour*speed*6
          const fleck=Math.cos(along*113-offset+Math.sin(lateral*70+i))>.957&&lane>.43
          const riffle=local.depth<.32&&grain>.82&&Math.sin(along*173+lateral*51)>.72
          if(detailedSurface){
            // 잔물결의 원점은 강 구간마다 다시 시작하지 않는다. 고인 물에는 바람 반사만 남는다.
            const mobility=local.flood===2?0:clamp(speed*4,0,1)
            const ripple=Math.cos(sx*72+sz*47+latDistance*55-offset+pattern)
            const run=clamp((ripple-.79)*5,0,1)*clamp((bankNoise+.1)*3,0,1)
            glint=glint*.60+mobility*run*(local.depth<.30?14:6)*(optics?air.beam:1)
          }else glint=glint*.48+(speed>0&&fleck?11:0)+(speed>.11&&riffle?8:0)
        }
        if(detailedSurface&&water===2&&local){
          const fetch=clamp(local.depth/3,0,1)*clamp(wind/9,0,1)
          const patch=clamp(.4+.8*pattern+bankNoise,.05,1)
          const skyReflection=optics?Math.min(1,air.green):1
          glint+=fetch*patch*skyReflection*(crest>1.05?9:crest<-.8?-5:1)
        }
        if(water===1&&f.planet?.oceanHours){
          const sea=p.bank&&p.bank.neighbor[j]>=0?p.bank.neighbor[j]:cell
          const h=fieldAt(f.planet.oceanHours,'swellHeight',sea,hour),period=fieldAt(f.planet.oceanHours,'swellPeriod',sea,hour)
          const east=fieldAt(f.planet.oceanHours,'swellEast',sea,hour),north=fieldAt(f.planet.oceanHours,'swellNorth',sea,hour)
          if(h>.012&&period>0){
            // 정수 파수의 경도 위상은 날짜변경선에서 이어진다. 동서 성분은 극점에서 사라진다.
            const count=Math.max(1,Math.round(a.width*3/(1+.12*period)))
            const ex=Math.abs(east)*Math.max(0,Math.cos(latitude)),ny=Math.abs(north),time=phase*6/period
            const wave=(ex*Math.cos(count*lon-Math.sign(east)*time)+ny*Math.cos(count*latitude-Math.sign(north)*time))/Math.max(.001,ex+ny)
            const breaking=breakingFraction(h,local?.depth??depth*6)
            glint+=Math.max(0,wave-.60)*(5+42*breaking)*Math.min(1,h)*(1-clear*.2)
          }
        }
        const gravel=detailedSurface?(bankNoise>.10&&grit>.12?8:grit<-.2?-3:1)*detailWeight:grain>1.02?14:grain<-.8?-6:2
        r+=clear*(38+gravel)+plume*54+glint;g+=clear*(17+gravel)+plume*19+glint;b+=clear*(1+gravel)-plume*18+glint
        if(water!==1)ice=clamp((-4-f.temperature[i])*.035,0,.75)
        let cover=ice<=0?0:clamp(ice*1.45+(grain-1)*.22,0,.92)
        if(detailedSurface&&ice>0){
          // 해빙 피복의 중간 범위에만 판 사이의 틈과 불규칙한 가장자리를 낸다.
          const floe=regionNoise(sx*6.2,latDistance*6.2,sz*6.2,a.detailSeed+603)+.36*bankNoise+.14*grit
          const edge=clamp(.48+1.45*floe,.06,.94)
          const plate=clamp((ice-edge)*10+.5,0,1)
          const lip=(1-Math.abs(plate*2-1))*ice*(1-ice)*detailWeight
          r+=lip*13;g+=lip*17;b+=lip*18
          cover=.94*(ice*.30+plate*.70)
        }
        waterGlint=glint;iceCover=cover
        r+=(200-r)*cover;g+=(219-g)*cover;b+=(218-b)*cover
      }else{
        const rockFace=outcrop?.bare[j]??0
        if(a.geology){
          const geo=a.geology
          let rockR=0,rockG=0,rockB=0,share=0,dark=0
          let leafR=0,leafG=0,leafB=0
          for(let n=0;n<4;n++){
            const id=ids[n];if(a.marine[id])continue
            const weight=weights[n]/Math.max(.001,domain)
            const bare=outcrop?rockFace:surfaceExposure(geo.coverDepthM[id])
            if(foliage){
              leafR+=weight*foliage[3*id];leafG+=weight*foliage[3*id+1];leafB+=weight*foliage[3*id+2]
            }
            if(!outcrop){
              const rock=lithologies[geo.lithology[id]],q=bare*.8*weight
              rockR+=rock.rgb[0]*q;rockG+=rock.rgb[1]*q;rockB+=rock.rgb[2]*q;share+=q
            }
            dark+=surfaceWetness(wet/100,f.rain[id],bare)*(8+12*bare)*weight
          }
          if(outcrop){
            rockR=outcrop.color[k];rockG=outcrop.color[k+1];rockB=outcrop.color[k+2];share=outcrop.color[k+3]
          }
          // 암종색은 수관·관목·초본 사이로 보이는 면적에만 얹고 젖음 감광은 그대로 적용한다.
          const hidden=vegetation?vegetation[j]/255:0,visible=1-hidden
          // 식생 피복에는 해당 길드의 색도만 쓰고 기존 도트의 명암과 결은 남긴다.
          const gain=hidden?(r*.2126+g*.7152+b*.0722)/Math.max(1,leafR*.2126+leafG*.7152+leafB*.0722):0
          r+=(rockR-r*share)*visible+(leafR*gain-r)*hidden-dark
          g+=(rockG-g*share)*visible+(leafG*gain-g)*hidden-dark*.93
          b+=(rockB-b*share)*visible+(leafB*gain-b)*hidden-dark*.70
        }
        const exposed=1-coverSoil
        const bedding=p.height[j]*46+.27*Math.sin(sx*3.1+sz*2.3+latDistance*2)
        let joint=p.rock[j]===1&&bedding-Math.floor(bedding)<.18?12*exposed:
          exposed>.45&&grain>1.06?(p.rock[j]===3?18:10)*exposed:0
        if(outcrop)joint=0
        else if(detailedSurface){
          const outcrop=clamp((bankNoise-.02)*3,0,1)*exposed
          const fracture=Math.max(0,1-Math.abs(grit+.35*bankNoise)*13)
          const layer=bedding+.48*bankNoise
          joint=outcrop*(p.rock[j]===1&&layer-Math.floor(layer)<.13?8:6*fracture*fracture)
        }
        let deposit=snow<.1?0:clamp((snow/38-.14)+(grain*.24)+(p.height[j]-a.elevation[cell])*1.1,0,1)
        if(physical&&snow>.01){
          const reference=weights[0]*a.elevation[ids[0]]+weights[1]*a.elevation[ids[1]]+weights[2]*a.elevation[ids[2]]+weights[3]*a.elevation[ids[3]]
          const pocket=regionNoise(sx*2.7,latDistance*2.7,sz*2.7,a.detailSeed+244)
          const texture=regionNoise(sx*8.2,latDistance*8.2,sz*8.2,a.detailSeed+252)
          const retention=clamp(.58+pocket*.65+texture*.22+(p.height[j]-reference)*.70,.15,.95)
          const settled=clamp((1-Math.exp(-snow/30))*retention*1.42,0,1)
          deposit=detailedSurface?.72*settled+.28*Math.round(12*clamp(settled+grit*.055,0,1))/12:Math.round(12*settled)/12
        }
        const side=sky?sky.sun[0]*-Math.sin(lon)+sky.sun[2]*Math.cos(lon):.54
        const north=sky?Math.cos(latitude)*sky.sun[1]-Math.sin(latitude)*(sky.sun[0]*Math.cos(lon)+sky.sun[2]*Math.sin(lon)):-lightNorth
        const eastSlope=p.normalEast[j]/(detailedSurface?Math.max(.2,Math.abs(cosLat)):1)
        let slopeLight=eastSlope*side+p.normalNorth[j]*north
        if(detailedSurface&&p.bank&&p.owner[j]>=0){
          // 하천 단면에서 대륙 사면으로 넘어가는 곳은 실제 가로·세로 축척으로 음영을 계산한다.
          const apron=clamp((Math.abs(p.bank.lateral[j])-.35)/.20,0,1)*clamp((.78-p.proximity[j]/d)/.08,0,1)
          const cellM=Math.PI*6371000/a.height,heightM=p.height[j]<0?5500:4800
          const east=p.normalEast[j]*side/Math.max(.10,Math.abs(Math.cos(latitude)))
          const metric=(east+p.normalNorth[j]*north)*heightM/cellM*3
          slopeLight+=(metric-slopeLight)*apron
        }
        let light=Math.round(clamp(slopeLight*135,-44,38)*(optics?air.beam:1)/3)*3
        if(detailedSurface){
          const broad=blend4(landform.east,ids[0],ids[1],ids[2],ids[3],fx,fy)*side+blend4(landform.north,ids[0],ids[1],ids[2],ids[3],fx,fy)*north
          const grade=Math.hypot(eastSlope,p.normalNorth[j]),sign=cosLat<0?-1:1,beam=optics?air.beam:1
          const rawLight=facetLight(-slopeLight*sign,broad*sign,grade,beam,sunUp)+
            (outcrop?Math.round((outcrop.normal[2*j]*side+outcrop.normal[2*j+1]*north)*beam*sign*16/2)*2:0)
          // 양자화 빛·그늘 면 (좁은 정렬 베이어 경계)
          const bStep=(bayer4(left+x,top+y)-.5)*4
          const ql=rawLight+bStep
          light=ql<-24?-30:ql<-14?-20:ql<-5?-10:ql<=5?0:ql<=14?10:ql<=24?20:30
          // 드러난 암벽의 가파른 면에는 눈이 적게 붙고, 바람을 등진 턱에는 더 오래 남는다.
          const wind=Math.hypot(u,v)
          const lee=wind>0&&grade>.02?clamp(-(p.normalEast[j]*u+p.normalNorth[j]*v)/(wind*grade),-1,1):0
          if(f.planet?.alpineSnow){
            let localCover=0
            const facingNorth=grade>.001?-p.normalNorth[j]/grade:0
            for(let k=0;k<4;k++)if(!a.marine[ids[k]]){
              localCover+=weights[k]*slopeSnowCover(f.planet.alpineSnow,ids[k],p.height[j]*4800-t.elevation[ids[k]],facingNorth,sinLat,f.temperature[ids[k]])
            }
            const cover=domain>.001?localCover/domain:0
            deposit=clamp(cover+cover*(1-cover)*(1.8*bankNoise+.48*grit),0,1)
          }
          const ledge=f.planet?.alpineSnow
            ?clamp((grade-.16)/(.34+grade),0,1)*clamp(1.65*rockFace,0,1)
            :clamp((grade-.15)*1.4,0,.65)*rockFace
          deposit=clamp(deposit*(1-ledge)+deposit*(1-deposit)*ledge*(.6*lee+.45*(bankNoise+.38*grit)),0,1)
        }
        r+=light*(detailedSurface?1.06:1)-wet*.15-joint;g+=light-wet*.13-joint;b+=light*(detailedSurface?.84:1)-wet*.06-joint
        // 눈도 같은 사면의 직달광을 받는다. 덮인 비율만큼 눈 표면의 음영을 남긴다.
        const snowLight=detailedSurface?light*.85:0
        const skyShade=f.planet?.alpineSnow?clamp(-light/34,0,1):0
        r+=(222+snowLight-15*skyShade-r)*deposit;g+=(229+snowLight-5*skyShade-g)*deposit;b+=(216+snowLight+7*skyShade-b)*deposit
      }
      if(sky&&f.planet){
        if(local&&p.bank&&grains&&p.owner[j]>=0&&Number.isFinite(p.bank.access[j])&&(water===3||(!water&&p.waterKind[j]!==1&&p.waterKind[j]!==2))){
          const at=3*p.owner[j],layers=grains.thickness,total=layers[at]+layers[at+1]+layers[at+2]
          const sand=layers[at+1]/Math.max(.00001,total),gravel=layers[at]/Math.max(.00001,total)
          const owner=p.owner[j],stage=sections?.[k0].depth[owner]??0
          const previous=f.planet.wetStage?.[owner]??0
          let earlier=previous*.86
          if(physical&&sections)for(let h=0;h<=k0;h++)earlier=Math.max(earlier,sections[h].depth[owner])
          const textureDepth=physical?.035+.19*sand+.10*(1-gravel):.24
          const exposedHeight=Math.max(0,local.bed-local.level)
          let damp=clamp(1-Math.max(0,exposedHeight-(physical?Math.max(0,earlier-stage):0))/textureDepth,0,1)
          if(detailedSurface&&!water){
            const reached=clamp((earlier-p.bank.access[j]+.025)/.05,0,1)
            damp=Math.max(local.recentlyWet??0,damp*reached*(1-.47*gravel))
          }
          const fleck=detailedSurface?(grit>.12&&bankNoise>.01?11:grit<-.19?-7:0)*gravel*detailWeight:grit>.24-gravel*.24?10:grit<-.16?-6:0
          const mineral=grit*14+bankNoise*13+fleck-damp*(physical?18:9)
          const transmission=detailedSurface?bedTransmission(local.depth,plume):Math.exp(-local.depth*(1.2+4.8*plume))
          const share=physical?(water?transmission*.87:clamp((.95-p.bank.floor[j])/.46,0,1)):water?clamp(1-local.depth/.65,0,1)*.36*(1-plume*.72):clamp((.95-p.bank.floor[j])/.46,0,1)
          if(detailedSurface){
            sandShare=sand;gravelShare=gravel;bedTexture=grit*13+bankNoise*11+fleck
          }
          if(!detailedSurface||!water){
            r+=(142+29*sand+mineral-r)*share;g+=(129+20*sand+mineral-g)*share;b+=(103+12*gravel+mineral-b)*share
          }
        }
        if(water){
          const bed=clamp(1-opticalDepth*2.6,0,1)*(1-plume*.85)
          const bar=bankNoise+grit*.30>.11&&bed>.24?bed*(detailedSurface?14*detailWeight:21):0
          r=r*.81+bar;g=g*1.03+bar*.65;b=b*.99+bar*.28
          const seabed=p.bank?.neighbor[j]??-1
          if(a.margin&&local&&water===1&&seabed>=0&&local.depth<65&&iceCover<1){
            const m=a.margin,transmit=marineTransmission(local.depth,plume)*.56*(1-iceCover)
            let rock=0,gravel=0,mud=0
            for(let n=0;n<4;n++)if(a.marine[ids[n]]){
              rock+=weights[n]*m.rock[ids[n]];gravel+=weights[n]*m.gravel[ids[n]];mud+=weights[n]*m.mud[ids[n]]
            }
            const scale=1/Math.max(1e-6,domain),color=coastMaterial(rock*scale,gravel*scale,mud*scale,bankNoise,grit)
            r+=transmit*(color[0]*.80-r);g+=transmit*(color[1]*.94-g);b+=transmit*(color[2]*.91-b)
          }
          if(detailedSurface&&local&&local.marineShare<1){
            freshwaterRGB(freshColor,local.depth,plume,sunUp,optics?air.beam:1,sandShare,gravelShare,bedTexture,waterGlint,iceCover)
            const fresh=1-local.marineShare
            r+=(freshColor[0]-r)*fresh;g+=(freshColor[1]-g)*fresh;b+=(freshColor[2]-b)*fresh
          }
          // 기상 모드 수면도 4단계 픽셀 팔레트와 물가 1도트 밝은 테로 통일한다.
          const rim=(x>0&&!p.waterKind[j-1])||(x+1<size&&!p.waterKind[j+1])||(y>0&&!p.waterKind[j-size])||(y+1<rows&&!p.waterKind[j+size])||
            (water===1?p.shoreLevel[j]>-2.2:water===2?opticalDepth<.08:p.proximity[j]>-1.1)
          stylizeWeatherWater(freshColor,opticalDepth,water,rim,left+x,top+y,plume,waterGlint,iceCover)
          r=freshColor[0];g=freshColor[1];b=freshColor[2]
        }else{
          if(detailedSurface&&local&&local.recentlyWet>0){
            const damp=local.recentlyWet
            r-=damp*13;g-=damp*9;b-=damp*3
          }
          const stone=bankNoise>.18&&grit>-.06?10:bankNoise<-.13?-6:0
          const scatter=detailedSurface?clamp((bankNoise+.06)*2.7,0,1)*(1-(outcrop?.bare[j]??0)):1
          r+=scatter*(stone+grit*6);g+=scatter*(stone*.88+grit*6);b+=scatter*(stone*.68+grit*5)
        }
        if(detailedSurface&&local&&p.bank&&!water&&p.bank.neighbor[j]>=0&&a.marine[p.bank.neighbor[j]]&&(a.marine[cell]||grains?.tidalConnected[cell]||a.margin?.land[p.bank.neighbor[j]]===cell)&&!a.closed[a.outlet[cell]]){
          const sea=p.bank.neighbor[j],records=f.planet.hours
          let high=-Infinity
          for(let n=0;n<=k0;n++)high=Math.max(high,records[n].tide[sea])
          const tide=hourValue(records,'tide',sea,seaHour)
          const lowBank=clamp(1-Math.hypot(p.normalEast[j],p.normalNorth[j])*7,0,1)
          const damp=clamp((high-local.bed)/.35,0,1)*clamp((local.bed-tide+.08)/.12,0,1)*lowBank
          r-=damp*15;g-=damp*11;b-=damp*6
        }
        const owner=p.owner[j]
        if(!hydraulic&&grains&&sections&&owner>=0&&(water===3||!water)&&p.radius[j]>0){
          const depth=sections[k0].depth[owner]*(1-blend)+sections[k1].depth[owner]*blend
          const change=sections[k0].deposit[owner]*(1-blend)+sections[k1].deposit[owner]*blend
          const edge=1+p.proximity[j]/p.radius[j]
          const wetWidth=clamp(.12+Math.sqrt(Math.max(0,depth))*.94-change*.14,.10,1.32)
          if(edge>wetWidth&&water===3){
            const k=3*owner,coarse=grains.thickness[k]/Math.max(.00001,grains.thickness[k]+grains.thickness[k+1]+grains.thickness[k+2])
            const pebble=grit>.33-coarse*.4?11:grit<-.16?-7:0;r=148+pebble+grain*4;g=136+pebble;b=109+pebble
          }else if(!water&&edge<wetWidth){r=84+grit*8;g=140+grit*8;b=136+grit*6}
        }
        const shore=p.shoreLevel[j]
        if(!hydraulic&&Math.abs(shore)<2.4&&!a.closed[a.outlet[cell]]&&(!grains||a.marine[cell]||grains.tidalConnected[cell])){
          let level=0,weight=0
          for(let m=0;m<4;m++)if(a.marine[ids[m]]){level+=weights[m]*hourValue(f.planet.hours,'tide',ids[m],hour);weight+=weights[m]}
          if(weight>0){
            const depth=grains&&!a.marine[cell]?hourValue(f.planet.hours,'tide',cell,hour)-Math.max(0,shore):level/weight-shore
            if(depth>0&&!water){const wet=clamp(depth*2.5,0,1);r+=(83-r)*wet;g+=(148-g)*wet;b+=(145-b)*wet}
            else if(depth<0&&water===1){const exposed=clamp(-depth*2.5,0,1);r+=(155+grit*17-r)*exposed;g+=(147+grit*11-g)*exposed;b+=(117+grit*8-b)*exposed}
          }
        }
        if(optics){
          let aboveFloor=0
          if(water!==1){
            const floor=!water&&(a.settings.terrainVersion??0)>=10?landform.valleyFloor:a.elevation
            const coarse=weights[0]*floor[ids[0]]+weights[1]*floor[ids[1]]+weights[2]*floor[ids[2]]+weights[3]*floor[ids[3]]
            aboveFloor=(p.height[j]-coarse)*4800
          }
          const veil=airVeil(air,aboveFloor,1.2)
          r=r*air.red*(1-veil)+air.hazeRed*veil
          g=g*air.green*(1-veil)+air.hazeGreen*veil
          b=b*air.blue*(1-veil)+air.hazeBlue*veil
        }else{
          const sun=Math.cos(latitude)*(sky.sun[0]*Math.cos(lon)+sky.sun[2]*Math.sin(lon))+Math.sin(latitude)*sky.sun[1]
          const moon=Math.max(0,Math.cos(latitude)*(sky.moon[0]*Math.cos(lon)+sky.moon[2]*Math.sin(lon))+Math.sin(latitude)*sky.moon[1])*sky.illuminated
          let cover=hourValue(f.planet.hours,'cloud',cell,hour)
          if(physical){
            cover=0
            for(let k=0;k<4;k++)cover+=weights[k]*hourValue(f.planet.hours,'cloud',ids[k],hour)
          }
          const light=.16+.48*clamp((sun+.12)/.25,0,1)+.45*Math.max(0,sun)*(1-.56*cover)+moon*.14
          r*=light;g=g*light+4*(1-Math.max(0,sun));b=b*light+10*(1-Math.max(0,sun))
        }
      }
      out[k]=Math.round(r/2)*2;out[k+1]=Math.round(g/2)*2;out[k+2]=Math.round(b/2)*2;out[k+3]=255
    }
  }
  return img
}

