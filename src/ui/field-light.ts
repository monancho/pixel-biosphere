import type {FieldAtmosphere,FieldGround,FieldLight,FieldPlants,FieldSite} from './field-types.ts'
import {bedCover,softenCanopy} from './field-bed-light.ts'
import {wakeRipple} from './field-wake.ts'
import {currentSurface,advectSurface} from './field-current.ts'
import {canopyGaps} from './field-canopy-gap.ts'
import {baseRiverOpticalColumn,causticDepthEnvelope,causticSurface,coastalSwashLace,fordAbsorption,radToLut,riverOpticalColumn,sampleCausticDual,sinLut,sinLutMask,waterBacklightFactor,waterSpecularGlint} from './field-river-optics.ts'
import {groundHalfVector,groundIncidence,groundSpecular} from './field-sun.ts'
import {renderCanvas,renderContext} from './render-canvas.ts'
export {fieldSun} from './field-sun.ts'

const unit=(v:number)=>Math.max(0,Math.min(1,v))
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const skyTint:[number,number,number]=[156,182,175],fordSkyTint:[number,number,number]=[166,192,189]
const fordCausticTint:[number,number,number]=[.92,1.24,1.12],seaCausticTint:[number,number,number]=[.88,1.08,1.00]
const foamTint:[number,number,number]=[232,240,236],glintTint:[number,number,number]=[244,238,208]
const ambientTint:[number,number,number]=[.68,.71,.74],sunTint:[number,number,number]=[.72,.67,.56],siltTint=[121,111,78]
const seaAbsorption=[1.27,1,.9]
const highlightKnee=(v:number)=>v<=188?v:188+46*(v-188)/(46+v-188)
function sameAtmosphere(a:FieldAtmosphere|undefined,b:FieldAtmosphere|undefined){
  if(a===b)return true
  if(!a||!b)return false
  return a.direct===b.direct&&a.diffuse===b.diffuse&&a.directShare===b.directShare&&a.warmth===b.warmth&&
    a.cloud===b.cloud&&a.fog===b.fog&&a.extinction===b.extinction&&a.rain===b.rain&&
    a.haze[0]===b.haze[0]&&a.haze[1]===b.haze[1]&&a.haze[2]===b.haze[2]
}
export type FieldFrame={x:number;y:number;width:number;height:number}
function surface(w:number,h:number){
  const c=renderCanvas(w,h)
  const ctx=renderContext(c,{willReadFrequently:true});ctx.imageSmoothingEnabled=false
  return {c,ctx}
}
/** 바닥 → 잠긴 잎 → 굴절·흡수·반사 → 물 밖의 식생을 같은 장면에 합성한다. */
export function fieldRenderer(site:FieldSite,ground:FieldGround,plants:FieldPlants,w:number,h:number){
  const {c,ctx}=surface(w,h),bed=surface(w,h),mirror=surface(w,h)
  const base=ctx.createImageData(w,h),final=ctx.createImageData(w,h)
  const size=w*h,water:number[]=[],bedDepth:number[]=[],tones=new Uint8Array(size),structure=new Float32Array(size),frondRise=new Float32Array(size)
  const p1=new Float32Array(size),p2=new Float32Array(size),p3=new Float32Array(size),p4=new Float32Array(size)
  const diffuse=new Float32Array(size*3)
  const soft=new Uint8ClampedArray(size),sums=new Uint16Array(size)
  const driftU=new Float32Array(size),driftV=new Float32Array(size)
  const river=new Float32Array(size),facets=new Float64Array(4),otherFacets=new Float64Array(4)
  const estuaryWaves=new Map<number,number[]>()
  let riverSurface:Int8Array|undefined,causticMap:Uint8Array|undefined
  const sin=Math.sin,cos=Math.cos,tau=2*Math.PI
  const rowStart=new Uint32Array(h+1)
  const wrapped=(k:number)=>Math.round(k*site.worldWidth/tau)*tau/site.worldWidth
  const f=[.032,.012,.107,.047,.037,.014,.097,.23,.16,.027,.028,.033,.067,.019].map(wrapped)
  const fineFreq=[.53,.39,.072,.094].map(wrapped)
  const mistFreq=[.011,.018,.029,.008].map(wrapped)
  // 세계 좌표 기준 국지 골짜기·저지대 고임 계수(안개가 있는 관측 프레임에서만 지연 계산).
  const basinStep=16,basinCols=Math.ceil(w/basinStep)+2,basinRows=Math.ceil(h/basinStep)+2
  let basinGrid:Float32Array|undefined
  function ensureBasin(){
    if(basinGrid)return basinGrid
    basinGrid=new Float32Array(basinCols*basinRows)
    for(let gy=0;gy<basinRows;gy++){
      const wy=Math.max(0,Math.min(site.worldHeight-1,site.originY+gy*basinStep))
      for(let gx=0;gx<basinCols;gx++){
        const wx=site.wrapX(site.originX+gx*basinStep)
        const e0=site.sample(wx,wy).elevation??0
        const wyN=Math.max(0,wy-96),wyS=Math.min(site.worldHeight-1,wy+96)
        const eBroad=.25*((site.sample(site.wrapX(wx-96),wy).elevation??0)+(site.sample(site.wrapX(wx+96),wy).elevation??0)+
          (site.sample(wx,wyN).elevation??0)+(site.sample(wx,wyS).elevation??0))
        const wyN2=Math.max(0,wy-32),wyS2=Math.min(site.worldHeight-1,wy+32)
        const eLocal=.25*((site.sample(site.wrapX(wx-32),wy).elevation??0)+(site.sample(site.wrapX(wx+32),wy).elevation??0)+
          (site.sample(wx,wyN2).elevation??0)+(site.sample(wx,wyS2).elevation??0))
        // 주변보다 낮은 골짜기·오목지는 양수(안개 고임), 높은 능선은 음수(안개 옅음).
        basinGrid[gy*basinCols+gx]=unit(.5+.36*Math.tanh((eBroad-e0)*.14)+.22*Math.tanh((eLocal-e0)*.35))
      }
    }
    return basinGrid
  }
  const texScale=256*Math.max(1,Math.round(site.worldWidth/256))/site.worldWidth
  const bankGrades:number[]=[],bankCuts:number[]=[],waterEnergies:number[]=[]
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(x===0)rowStart[y]=water.length
    const i=y*w+x
    if(ground.depth[i]<=0)continue
    const gx=site.wrapX(site.originX+x),gy=site.originY+y
    const b=site.sample(gx,gy)
    const phase=site.seed%173
    water.push(i)
    bedDepth.push(Math.max(ground.depth[i],unit(b.depth??0)))
    const stream=b.estuarySeaShare===undefined?Number(b.water==='stream'):1-b.estuarySeaShare
    river[i]=stream
    tones[i]=stream===0&&b.water==='sea'?2:b.biomeBlend.some(e=>e.env==='bog'&&e.weight>.38)?1:0
    // 잠긴 식물의 수광면은 바닥보다 높다. 긴 띠엽은 짧은 담수 초본보다 광로가 짧다.
    const kelp=b.biomeBlend.find(m=>m.env==='kelp')?.weight??0
    frondRise[i]=.16+(.10+.35*kelp)*(1-stream)
    const vx=ground.flowX[i],vy=ground.flowY[i]
    const energy=b.flowEnergy??0
    structure[i]=Math.min(1,.25+.51*energy+.14*ground.rock[i])
    bankGrades.push(b.riverBank?.grade??0)
    bankCuts.push(b.riverBank?.cut??0)
    waterEnergies.push(unit(energy))
    if(stream>0){
      riverSurface??=currentSurface()
      // 큰 무늬가 바둑판처럼 되풀이되지 않게 좌표를 약간 굽히고, 흐름에도 같은 변환을 적용한다.
      const bendX=gy*.009+phase,bendY=gx*f[1]-phase
      p1[i]=(gx*texScale+(site.seed&255)+4*sin(bendX))%256
      p2[i]=(gy+((site.seed>>>8)&255)+4*sin(bendY))%256
      p3[i]=.31*sin(gx*f[1]+gy*.013+phase)+.23*cos(gx*f[5]-gy*.016)
      const speed=2.8+6*unit(energy)
      driftU[i]=speed*(vx*texScale+vy*.036*cos(bendX))
      driftV[i]=speed*(vy+vx*4*f[1]*cos(bendY))
      if(stream===1)continue
    }
    const offset=phase+sin(gx*f[4]+gy*.041)*1.55+cos(gx*f[5]-gy*.055)*1.42
    const px=gx*f[6]+gy*.157+offset,py=gx*f[7]-gy*.077+offset*.85+1.8*sin(gy*.041+phase)
    const cross=gx*f[12]+gy*.47+offset+2.1*sin(gy*.12+gx*f[8])+1.8*cos(gx*f[11]-gy*.04)
    const crest=gx*f[10]+gy*.049+phase+.57*sin(gx*f[11]+gy*.032)
    const dx=.30+energy*(vx*.78+vy*1.24),dy=.36+energy*(vx*1.31-vy*.51)
    if(stream>0){
      estuaryWaves.set(i,[px,py,cross,crest,dx,dy])
      continue
    }
    p1[i]=px;p2[i]=py;p3[i]=cross;p4[i]=crest;driftU[i]=dx;driftV[i]=dy
  }
  rowStart[h]=water.length
  if(water.length)causticMap=causticSurface()
  const waterTones=[[35,126,130],[71,85,61],[40,107,125]]
  // 수심과 탁도는 프레임 사이에 일정하다. 채널별 투과량은 광원·물결과 독립적으로 캐시한다.
  const nw=water.length
  const clear=new Float32Array(nw*3),leafClear=new Float32Array(nw*3)
  const waterTint=new Float32Array(nw*3),columnLight=new Float32Array(nw)
  const bedBeam=new Float32Array(nw),leafBeam=new Float32Array(nw),edgeSheen=new Float32Array(nw)
  // 수면 보조 물리 속성을 2개의 연속 버퍼로 묶어 프레임 렌더의 캐시 미스를 줄인다.
  // waterMeta[n*8+...]: 0=causticEnv, 1=bankShade, 2=shoreEdge, 3=rockCollar, 4=riffleBase, 5=energy, 6=cuspWave, 7=sqrtDepthPhase
  const waterMeta=new Float32Array(nw*8)
  // causticData[n*7+...]: 0=cx, 1=cy, 2=vx, 3=vy, 4=stagger, 5=fx, 6=fy (얕은 물에서만 읽는다)
  const causticData=new Float32Array(nw*7)
  const finePhase=new Uint8Array(nw*2)
  const seedPhase=site.seed%173,seedOx=site.seed&255,seedOy=(site.seed>>>8)&255
  for(let n=0;n<nw;n++){
    const i=water[n],x=i%w,y=Math.floor(i/w),depth=ground.depth[i],silt=unit(ground.turbidity[i]),fraction=river[i],peat=tones[i]===1
    const gx=site.wrapX(site.originX+x),gy=site.originY+y
    // 하구에서도 담수 성분은 같은 여울 광로를 지난다. 해수 성분과의 비율만 물가를 따라 달라진다.
    const ford=fraction>0&&!peat
    const column=ford?riverOpticalColumn(depth):baseRiverOpticalColumn(depth)*(peat?1.15:1)
    const channelColumn=ford?riverOpticalColumn(bedDepth[n]):column
    const deepT=unit((channelColumn-24)/38),deep=ford?deepT*deepT*(3-2*deepT):unit(column/26)
    const shallowT=unit(1-bedDepth[n]/.20),shallow=shallowT*shallowT*(3-2*shallowT)
    const openTone=waterTones[fraction>0&&fraction<1?2:tones[i]]
    const riverTone=peat?[61-9*deep,90-11*deep,64-5*deep]
      :[20-20*deep-18*shallow,146-54*deep+66*shallow,154-42*deep+62*shallow]
    edgeSheen[n]=ford?fraction*.050*unit(depth/.022)*Math.exp(-bedDepth[n]/.048):0
    // 이탄 하천과 만나는 해수도 바다의 소광률을 쓴다. 이탄 호소 자체의 소광률은 유지한다.
    const extinction=2.75+(peat&&fraction===0?.56:0)+.34*structure[i]
    for(let ch=0;ch<3;ch++){
      const j=n*3+ch
      // 같은 수주에서 입자가 늘면 시선과 태양 양쪽 광로가 짧아지고 산란광의 색이 달라진다.
      const openOptical=extinction*depth*seaAbsorption[ch]
      const optical=mix(openOptical,column*fordAbsorption[ch],fraction)*(1+1.30*silt)
      clear[j]=Math.exp(-optical)
      leafClear[j]=Math.exp(-optical*(1-frondRise[i]))
      waterTint[j]=mix(mix(openTone[ch],riverTone[ch],fraction),siltTint[ch],silt*silt*.65)
      if(ch===1){
        const columnOptical=ford?mix(openOptical,channelColumn*fordAbsorption[1],fraction)*(1+1.30*silt):optical
        columnLight[n]=columnOptical>1e-6?-Math.expm1(-columnOptical)/columnOptical:1
        bedBeam[n]=Math.exp(-.58*optical)
        leafBeam[n]=Math.exp(-.58*optical*(1-frondRise[i]))
      }
    }
    const fLen=Math.hypot(ground.flowX[i],ground.flowY[i])
    const fx=fLen>.02?ground.flowX[i]/fLen:0,fy=fLen>.02?ground.flowY[i]/fLen:0
    const energy=waterEnergies[n]
    const bendX=gy*.009+seedPhase,bendY=gx*f[1]-seedPhase
    const cOff=n*7
    causticData[cOff]=fraction>0?p1[i]:(gx*texScale+seedOx+4*sin(bendX))%256
    causticData[cOff+1]=fraction>0?p2[i]:(gy+seedOy+4*sin(bendY))%256
    const rDu=fraction>0?driftU[i]:0,rDv=fraction>0?driftV[i]:0
    causticData[cOff+2]=mix(1.35,rDu*.44,fraction)
    causticData[cOff+3]=mix(.95,rDv*.44,fraction)
    causticData[cOff+4]=fraction>0?p3[i]:.31*sin(gx*f[1]+gy*.013+seedPhase)+.23*cos(gx*f[5]-gy*.016)
    causticData[cOff+5]=fx*fraction;causticData[cOff+6]=fy*fraction
    const cusp=sin(gx*fineFreq[2]+gy*.082+seedPhase)+.52*cos(gx*fineFreq[3]-gy*.108-seedPhase*.7)
    const faLut=(((gx*fineFreq[0]-gy*.41+seedPhase)*radToLut+65536)|0)&sinLutMask
    const fbLut=(((gx*fineFreq[1]+gy*.57-seedPhase*.6)*radToLut+65536+64)|0)&sinLutMask
    finePhase[n<<1]=faLut;finePhase[(n<<1)|1]=fbLut
    // 얕은 물 커스틱 감쇠: 깊은 소와 탁한 물·이탄 담수에서는 약해지고 해수 비율을 따라 연속 수렴한다.
    const mediumScale=mix(.74,peat?.22:1,fraction)
    const cEnv=causticDepthEnvelope(depth,bedDepth[n],peat?0:fraction)*(1-.85*silt)*(1-.35*silt)*mediumScale
    // 얕고 빠른 여울·자갈톱 꼬리에만 흐름 방향 리플 대시를 올린다.
    const shallowRiffle=unit((depth-.008)/.026)*(1-unit((depth-.09)/.08))
    const riffle=fraction*shallowRiffle*unit((energy-.16)/.45)
    // 물선 접촉과 바위 둘레 포말, 급한 둑 아래 그늘선(둑 턱)을 물리 값으로 계산한다.
    let dryContact=0,rockHit=0
    const checkNeighbor=(nx:number,ny:number,dx:number,dy:number)=>{
      if(nx<0||nx>=w||ny<0||ny>=h)return
      const nb=ny*w+nx
      if(ground.depth[nb]>0)return
      dryContact=1
      if(ground.rock[nb]>.68){
        // 바위 뒤(하류) 면이 가장 밝은 백수·거품, 바위 해안은 둘레 포말.
        const lee=fLen>.02?unit((dx*fx+dy*fy)+.30):.55
        const riverRock=unit(energy*1.9)*(.32+.68*lee)
        rockHit=Math.max(rockHit,mix(.62,riverRock,fraction))
      }
    }
    checkNeighbor(x-1,y,1,0);checkNeighbor(x+1,y,-1,0);checkNeighbor(x,y-1,0,1);checkNeighbor(x,y+1,0,-1)
    const sEdge=dryContact?1:unit(1-depth/.015)*.45
    // 급한 둑 아래(북쪽 1~4px 또는 측면 급경사 1~2px) 어두운 둑 턱 그늘선.
    const grade=bankGrades[n],cut=bankCuts[n]
    const steepT=unit((grade-.0026)/.0048),steep=Math.max(steepT*steepT*(3-2*steepT),unit(Math.sqrt(cut)*1.3))
    let shade=0
    const isSolidBank=(nb:number)=>{
      if(ground.depth[nb]>0)return false
      if(cut>.012||ground.rock[nb]<.74)return true
      return nb>=w&&ground.depth[nb-w]<=0
    }
    if(steep>.02){
      if(y>=1&&isSolidBank(i-w))shade=Math.max(shade,steep*.82)
      else if(y>=2&&isSolidBank(i-2*w))shade=Math.max(shade,steep*.58)
      else if(y>=3&&isSolidBank(i-3*w))shade=Math.max(shade,steep*.34)
      else if(y>=4&&isSolidBank(i-4*w))shade=Math.max(shade,steep*.14)
      if((x>=1&&isSolidBank(i-1))||(x+1<w&&isSolidBank(i+1)))shade=Math.max(shade,steep*.48)
      else if((x>=2&&isSolidBank(i-2))||(x+2<w&&isSolidBank(i+2)))shade=Math.max(shade,steep*.22)
    }else if(fraction<.5&&y>=1&&ground.depth[i-w]<=0&&ground.rock[i-w]>.56){
      const slope=Math.hypot(ground.normalX[i-w],ground.normalY[i-w])
      // 완만한 평지 둑(자갈 띠)에서는 턱 그늘이 평행한 어두운 줄이 되므로 단면 경사(급한 둑)에만 남긴다.
      shade=Math.max(shade,(1-fraction)*unit((slope-.13)/.22)*.34*unit((grade-.0012)/.0026))
    }
    const mOff=n*8
    waterMeta[mOff]=cEnv
    waterMeta[mOff+1]=shade>0?unit(shade*(.56+.44*sinLut[(faLut+((cusp*53+65536)|0))&sinLutMask])):0
    waterMeta[mOff+2]=sEdge
    waterMeta[mOff+3]=rockHit
    waterMeta[mOff+4]=riffle
    waterMeta[mOff+5]=energy
    waterMeta[mOff+6]=cusp
    waterMeta[mOff+7]=(16*Math.sqrt(depth)*radToLut)|0
  }
  let light:FieldLight,half:ReturnType<typeof groundHalfVector>,refractedSun:FieldLight,ambient=1,shade:Uint8ClampedArray,refreshBed=true
  let reflected:Uint8ClampedArray|undefined,snowSky=0
  let activeSun:readonly [number,number,number]=sunTint,activeAmb:readonly [number,number,number]=ambientTint
  let activeSky:readonly [number,number,number]=skyTint,activeFordSky:readonly [number,number,number]=fordSkyTint
  let activeGlint:readonly [number,number,number]=glintTint
  let shadowSoftness=0
  const skyCover=plants.canopy({x:0,y:1,z:0,power:1}).ground.slice()
  // 천정 투영 그림자는 나무·관목·풀 밑동 바로 아래의 접지 그림자(AO)다.
  const contactAO=plants.shadow({x:0,y:1,z:0,power:1},0).slice()
  const canopyCover=new Uint8ClampedArray(size)
  const sharp=new Uint8ClampedArray(size),softExtra=new Uint8ClampedArray(size)
  const gaps=canopyGaps(site.worldWidth,site.seed)
  function relight(next:FieldLight){
    // 태양이 꺼지거나 지평선 아래로 내려가면 남은 조명은 태양 방위와 독립적이다.
    if(next.power<=0||next.y<=0)next={x:0,y:1,z:0,power:0,ambient:next.ambient,...(next.atmosphere?{atmosphere:next.atmosphere}:{})}
    const sky=unit(next.ambient??1)
    if(light&&light.x===next.x&&light.y===next.y&&light.z===next.z&&light.power===next.power&&ambient===sky&&
      sameAtmosphere(light.atmosphere,next.atmosphere))return
    if(!light||light.x!==next.x||light.y!==next.y||light.z!==next.z){
      const canopy=plants.canopy(next).ground
      for(let i=0;i<size;i++){
        canopyCover[i]=gaps(canopy[i],site.originX+i%w,site.originY+Math.floor(i/w),next)
      }
    }
    light=next;half=groundHalfVector(light);ambient=sky;refreshBed=true
    const atmos=light.atmosphere
    activeSun=atmos?atmos.sunTint:sunTint
    activeAmb=atmos?atmos.ambientTint:ambientTint
    activeSky=atmos?atmos.skyTint:skyTint
    activeFordSky=atmos?atmos.fordSkyTint:fordSkyTint
    activeGlint=atmos?atmos.glintTint:glintTint
    shadowSoftness=atmos?Math.max(unit((.74-atmos.directShare)/.42),unit((atmos.cloud-.30)/.55)):0
    // 낮은 태양 아래의 눈은 밝은 하늘과 주변 적설에서 들어오는 산란광의 비중이 크다. 짙은 안개에서는 직달·산란 눈부심이 줄어든다.
    const fogSnowDamp=atmos?1-.92*unit((atmos.fog-.18)/.22):1
    snowSky=ground.observedSnow&&light.power>0
      ?211*fogSnowDamp*Math.max(0,.96-(.71*ambient+.68*light.power*light.y))*unit((light.y-.06)/.10):0
    // 공기에서 물로 들어온 직달광은 수직 쪽으로 굴절한다(공기/물의 굴절률 비 약 0.75).
    const rx=.75*light.x,rz=.75*light.z
    refractedSun={x:rx,y:Math.sqrt(Math.max(0,1-rx*rx-rz*rz)),z:rz,power:light.power}
    const wetHalf=groundHalfVector(refractedSun)
    const lowAngle=atmos&&light.power>0?unit((.35-light.y)/.30):0
    const grazingPower=1-.45*lowAngle
    for(let i=0;i<size;i++){
      const k=i*4,nx=ground.normalX[i],ny=ground.normalY[i],direct=light.power
      const wet=ground.depth[i]>0
      let incidence=groundIncidence(nx,ny,wet?refractedSun:light)
      const shine=groundSpecular(nx,ny,ground.roughness[i],ground.reflectance[i],wet?wetHalf:half)*incidence*(1-.55*lowAngle)
      // 관측 저각에서는 거친 마른 지면·사면이 스치는 햇빛을 더 또렷하게 받는다(등진 사면 0은 유지).
      if(lowAngle>0&&!wet&&incidence>0)incidence=incidence**grazingPower
      const wetPigment=1-.07*ground.wetness[i]
      for(let ch=0;ch<3;ch++)diffuse[i*3+ch]=direct*(ground.rgb[k+ch]*wetPigment*activeSun[ch]*incidence+shine*activeGlint[ch])
    }
  }
  function colorBed(i:number){
    const k=i*4,l=i*3
    // 수중 바닥은 나중에 굴절된 시선의 도착점에서 직사광만 감쇠시킨다. 여울 수중 광학은 그대로 유지한다.
    const submerged=ground.depth[i]>0
    if(submerged){
      const sky=ambient*(1-.20*skyCover[i]/255)*(1-.07*ground.wetness[i])
      base.data[k]=ground.rgb[k]*activeAmb[0]*sky+diffuse[l]
      base.data[k+1]=ground.rgb[k+1]*activeAmb[1]*sky+diffuse[l+1]
      base.data[k+2]=ground.rgb[k+2]*activeAmb[2]*sky+diffuse[l+2]
      base.data[k+3]=255
      return
    }
    const cover=shadowSoftness>0?mix(sharp[i],softExtra[i],shadowSoftness):Math.max(shade[i],canopyCover[i])
    const cast=cover/255
    const baseAO=contactAO[i]/255
    const sunStrength=unit(light.power/.75)*(1-.75*shadowSoftness)
    const shadowDepth=shadowSoftness>0?mix(.95,.50,shadowSoftness):.95
    const exposure=1-shadowDepth*cast
    // 밑동 접지 그림자(contactAO)는 흐린 날에도 물체를 바닥에 붙이고, 맑은 날엔 드리운 그림자(cast)가 하늘광도 함께 줄인다.
    const aoShade=Math.max(.34,1-mix(.24,.30,shadowSoftness)*skyCover[i]/255-.40*baseAO)
    const castAmbient=1-.38*cast*sunStrength
    const sky=ambient*aoShade*castAmbient*(1-.07*ground.wetness[i])
    // 맑은 날 그늘은 푸른 기가 돌고, 트인 양지와 수관 틈(dapple)은 원화처럼 따뜻한 빛웅덩이로 대비된다.
    const coolCast=cast*sunStrength
    const snowMask=ground.observedSnow?ground.observedSnow[i]:0
    const soilSun=sunStrength*ground.soil[i]*(1-snowMask)
    const sunBoost=1+.34*soilSun
    const ambR=activeAmb[0]*(1-.09*coolCast)
    const ambG=activeAmb[1]*(1-.02*coolCast)
    const ambB=activeAmb[2]*(1+.09*coolCast)
    let r=ground.rgb[k]*ambR*sky+diffuse[l]*exposure*sunBoost*(1+.04*soilSun)
    let g=ground.rgb[k+1]*ambG*sky+diffuse[l+1]*exposure*sunBoost*(1+.05*soilSun)
    let b=ground.rgb[k+2]*ambB*sky+diffuse[l+2]*exposure*sunBoost*(1-.05*soilSun)
    if(snowSky>0){
      const scattered=snowSky*ground.observedSnow![i]*(.36+.64*exposure)*(1-.60*skyCover[i]/255)
      const blueShade=.11*(1-exposure)
      r+=scattered*(1-blueShade)
      g+=scattered
      b+=scattered*(1+blueShade)
    }
    if(light.atmosphere){
      const Y=.2126*r+.7152*g+.0722*b
      if(Y>188){
        const scale=highlightKnee(Y)/Y
        r*=scale;g*=scale;b*=scale
      }
    }
    base.data[k]=r;base.data[k+1]=g;base.data[k+2]=b
    base.data[k+3]=255
  }
  function applyAtmosphere(view:FieldFrame,time:number,pre:Uint8ClampedArray){
    const atmos=light.atmosphere
    if(!atmos)return
    const vw=view.width,vh=view.height
    const frame=ctx.getImageData(view.x,view.y,vw,vh),data=frame.data
    const lowSun=light.power>0?unit((.28-light.y)/.25)*unit((light.y+.02)/.05):0
    const sceneExposure=1+.44*lowSun*(.45+.55*unit((.15-light.y)/.10))
    const sunWarm=atmos.warmth*(1-.68*atmos.cloud)*unit((light.y+.03)/.07)
    const overcast=unit((atmos.cloud-.25)/.65)
    // 식물(over) 픽셀은 고정 중립 광색으로 그려지므로 관측 대기광의 양지/그늘 색비를 맞춘다.
    const sunRatioR=activeSun[0]/sunTint[0],sunRatioG=activeSun[1]/sunTint[1],sunRatioB=activeSun[2]/sunTint[2]
    const ambRatioR=activeAmb[0]/ambientTint[0],ambRatioG=activeAmb[1]/ambientTint[1],ambRatioB=activeAmb[2]/ambientTint[2]
    const tintPlants=Math.abs(sunRatioR-1)+Math.abs(sunRatioB-1)+Math.abs(ambRatioR-1)+Math.abs(ambRatioB-1)>.005
    // 근경 사선 시선 거리(수십~백여 m)에 맞춘 소산: 시정 650m 전후는 장면이 읽히는 고르지 않은 베일, 200m 이하에서 짙게 덮는다.
    const excessExt=Math.max(0,atmos.extinction-.0018)
    const denseFog=unit((atmos.extinction-.0031)/.0020)
    const fogK=excessExt*(1+7.6*denseFog*denseFog)
    // 시정에 따른 점근 상한: 650m에서는 먼 수관 윤곽이 남고(최대 ~0.79), 200m 이하 짙은 안개에서 0.99까지 덮인다.
    const fogCap=1-Math.exp(-atmos.extinction*340)
    const invCap=fogCap>.05?1/fogCap:0
    const basin=fogK>0?ensureBasin():undefined
    const [hazeR,hazeG,hazeB]=atmos.haze
    // 맑은 저각(새벽·저녁)에는 수면과 장면 전반에 따뜻한 산란 잔광을 약하게 더한다.
    const goldenAir=sunWarm*unit(light.power/.25)*.11
    const rainStrength=unit((atmos.rain-4)/3)
    const invH=1/Math.max(1,vh-1)
    const seedPhase=(site.seed%997)*.13
    const mistDrift=time*1.4
    const rainShift=Math.floor(time*38)
    for(let py=0;py<vh;py++){
      const wy=view.y+py,row=wy*w
      const rowFrac=1-py*invH
      const basePath=62+96*rowFrac*(.68+.32*rowFrac)
      const worldY=site.originY+wy
      const by=wy/basinStep,by0=Math.min(basinRows-2,Math.floor(by)),bfy=by-by0,bRow0=by0*basinCols,bRow1=bRow0+basinCols
      for(let px=0;px<vw;px++){
        const wx=view.x+px,gi=row+wx,pi=(py*vw+px)*4,ti=gi*4
        let r=data[pi],g=data[pi+1],b=data[pi+2]
        const isPlant=r!==pre[ti]||g!==pre[ti+1]||b!==pre[ti+2]
        if(isPlant&&tintPlants){
          const yNorm=(.2126*r+.7152*g+.0722*b)/255
          const litFrac=light.power>0?unit((yNorm-.13*ambient)/Math.max(.08,.26*ambient+.20*light.power)):0
          r*=mix(ambRatioR,sunRatioR,litFrac)
          g*=mix(ambRatioG,sunRatioG,litFrac)
          b*=mix(ambRatioB,sunRatioB,litFrac)
        }else if(!isPlant&&ground.depth[gi]>0&&goldenAir>0){
          // 여울 수중 광학식은 유지하되 저각 저녁·새벽 수면 위 공기층의 따뜻한 반사·산란만 얹는다.
          const Y=.2126*r+.7152*g+.0722*b
          r+=Y*goldenAir*1.15;g+=Y*goldenAir*.18;b-=Y*goldenAir*.42
        }
        if(sceneExposure!==1){r*=sceneExposure;g*=sceneExposure;b*=sceneExposure}
        const Y=.2126*r+.7152*g+.0722*b
        if(Y>188){
          const scale=highlightKnee(Y)/Y
          r*=scale;g*=scale;b*=scale
        }
        if(fogK>0){
          const bx=wx/basinStep,bx0=Math.min(basinCols-2,Math.floor(bx)),bfx=bx-bx0
          const bTop=basin![bRow0+bx0]+(basin![bRow0+bx0+1]-basin![bRow0+bx0])*bfx
          const bBot=basin![bRow1+bx0]+(basin![bRow1+bx0+1]-basin![bRow1+bx0])*bfx
          const wet=ground.depth[gi]>0?1:0
          const lowland=unit(bTop+(bBot-bTop)*bfy+.32*wet+.22*ground.wetness[gi]*(1-wet))
          // 세계 좌표에 고정된 큰 스케일 안개 띠·덩어리(경도 경계와 창 이동에서 연속).
          const u=site.originX+wx+mistDrift
          const warpX=28*sin(worldY*.015+u*mistFreq[3]+seedPhase)
          const warpY=24*cos(u*mistFreq[0]-worldY*.018+seedPhase*1.3)
          const band1=.5+.5*sin((u+warpX)*mistFreq[1]+(worldY+warpY)*.022+seedPhase)
          const band2=.5+.5*cos((u-warpX*.6)*mistFreq[2]-(worldY+warpY*.8)*.016-seedPhase*.7)
          const ribbon=.46+1.12*(.62*band1+.38*band2)
          // 골짜기·물 위·습지에 고이고, 높은 곳과 앞쪽 수관 꼭대기는 덜 덮인다.
          const terrainFactor=.58+.92*lowland
          const canopyClear=isPlant?mix(.66,.92,rowFrac):1
          const pathM=basePath*terrainFactor*ribbon*canopyClear
          const veil=fogCap*(1-Math.exp(-fogK*pathM*invCap))
          r=r*(1-veil)+hazeR*veil
          g=g*(1-veil)+hazeG*veil
          b=b*(1-veil)+hazeB*veil
        }
        if(rainStrength>0){
          // 강수일에는 아주 옅은 사선 빗결만 얹어 화면의 픽셀 결을 가리지 않는다.
          const u=Math.floor(px+py*.26+rainShift*.3),v=Math.floor(py-rainShift)
          let hBits=Math.imul(u^site.seed,374761393)^Math.imul(v>>3,668265263)
          hBits=Math.imul(hBits^(hBits>>>13),1274126177)
          if(((hBits^(hBits>>>16))>>>0)%193===0&&(v&7)<5){
            const alpha=.085*rainStrength*(1-.3*overcast)
            r=r*(1-alpha)+196*alpha;g=g*(1-alpha)+202*alpha;b=b*(1-alpha)+208*alpha
          }
        }
        data[pi]=r;data[pi+1]=g;data[pi+2]=b
      }
    }
    ctx.putImageData(frame,view.x,view.y)
  }
  function render(time:number,windTime:number,view:FieldFrame){
    shade=plants.shadow(light,windTime)
    const changes=plants.shadowChanges
    const needSoft=(water.length>0||shadowSoftness>0)&&(refreshBed||!changes||changes.length>0)
    if(needSoft){
      // 같은 줄기에서 온 부드러운 수관과 날카로운 잎 그림자가 겹쳐도 직광은 한 번만 줄인다.
      if(refreshBed||!changes){
        for(let i=0;i<size;i++)sharp[i]=Math.max(shade[i],canopyCover[i])
      }else for(const i of changes)sharp[i]=Math.max(shade[i],canopyCover[i])
      softenCanopy(sharp,soft,sums,w,h)
      if(shadowSoftness>0){
        softenCanopy(soft,softExtra,sums,w,h)
        if(shadowSoftness>.6){
          softenCanopy(softExtra,soft,sums,w,h)
          softenCanopy(soft,softExtra,sums,w,h)
        }
      }
    }
    if(refreshBed||!changes||(shadowSoftness>0&&changes.length>0)){
      for(let i=0;i<size;i++)colorBed(i)
      bed.ctx.putImageData(base,0,0)
    }else if(changes.length){
      let minX=w,minY=h,maxX=-1,maxY=-1
      for(const i of changes){
        if(ground.depth[i]>0)continue
        colorBed(i)
        const x=i%w,y=Math.floor(i/w)
        minX=Math.min(x,minX);maxX=Math.max(x,maxX);minY=Math.min(y,minY);maxY=Math.max(y,maxY)
      }
      if(maxX>=minX)bed.ctx.putImageData(base,0,0,minX,minY,maxX-minX+1,maxY-minY+1)
    }
    refreshBed=false
    ctx.drawImage(bed.c,0,0)
    if(water.length){
      let src=base.data
      if(plants.hasSubmerged){
        plants.draw(ctx,'under',light,windTime,time)
        src=ctx.getImageData(0,0,w,h).data
      }
      const dst=final.data;dst.set(src)
      if(plants.drawReflection?.(mirror.ctx,light,windTime)){
        reflected=mirror.ctx.getImageData(0,0,w,h).data
      }
      const a=time*1.28,b=time*.81,c=time*1.85,d=time*.52
      // 배경광에는 고정 카메라의 입사각을, 태양 광택에는 같은 파면과 태양의 반벡터를 쓴다.
      const plantDirect=.43*light.power/(.43*light.power+.71*ambient+.0001)
      const backFactor=waterBacklightFactor(half.y,half.z)
      const sunCaustic=light.power*unit(light.y/.30)
      const tFineA=(time*2.6*radToLut+65536)|0,tFineB=(time*1.9*radToLut+65536)|0,tSwash=(time*1.32*radToLut+65536)|0
      const right=view.x+view.width
      // 굴절·그림자가 참조하는 주변 지형은 유지하고, 최종 물색은 카메라에 보이는 픽셀만 계산한다.
      for(let n=rowStart[view.y];n<rowStart[view.y+view.height];n++){
        const i=water[n]
        const x=i%w
        if(x<view.x||x>=right)continue
        const y=Math.floor(i/w),k=i*4,depth=ground.depth[i],movement=structure[i]
        let u:number,v:number,r:number,s:number
        if(river[i]){
          advectSurface(riverSurface!,p1[i],p2[i],driftU[i],driftV[i],p3[i],time,facets,otherFacets)
          u=facets[0];v=facets[1];r=facets[2];s=facets[3]
          if(river[i]<1){
            const m=estuaryWaves.get(i)!
            u=mix(sin(m[0]-a*m[4]),u,river[i]);v=mix(sin(m[1]-b*m[5]),v,river[i])
            r=mix(sin(m[2]-c),r,river[i]);s=mix(sin(m[3]+d),s,river[i])
          }
        }else{
          u=sin(p1[i]-a*driftU[i]);v=sin(p2[i]-b*driftV[i]);r=sin(p3[i]-c);s=sin(p4[i]+d)
        }
        const wakeWeight=ground.wakeWeight[i]
        const wake=wakeWeight?wakeRipple(wakeWeight,ground.wakePhase[i],time):0
        const sx=(.49*v-.25*u+.13*s)*(.73+.27*movement)+ground.flowX[i]*wake*.23
        const sz=-(.48*u+.29*v+.12*r)*(.73+.27*movement)+ground.flowY[i]*wake*.23
        const normalScale=1/Math.sqrt(1+sx*sx+sz*sz)
        const nx=sx*normalScale,ny=normalScale,nz=sz*normalScale
        const rx=Math.max(0,Math.min(w-1,x+Math.round(nx*depth*2.4)))
        const ry=Math.max(0,Math.min(h-1,y+Math.round(nz*depth*2.1)))
        const j=ground.depth[ry*w+rx]>0?(ry*w+rx)*4:k
        const mOff=n*8
        const receiver=j/4,fraction=river[i],cEnv=waterMeta[mOff],ledge=waterMeta[mOff+1]
        const surfaceCover=(shadowSoftness>0?mix(sharp[i],softExtra[i],shadowSoftness):sharp[i])/255
        const sunlit=(1-.93*surfaceCover)*light.power
        const cover=light.power>0?bedCover(sharp,soft,w,h,j===k?x:rx,j===k?y:ry,depth,
          6*light.x+nx*2.7,5*light.z+nz*2.4):0
        const plant=src[j]!==base.data[j]||src[j+1]!==base.data[j+1]||src[j+2]!==base.data[j+2]
        const transmission=plant?leafClear:clear,beam=plant?leafBeam[n]:bedBeam[n]
        const directToBed=beam*(1-.93*cover)
        // 얕은 물 바닥에 흐름을 따라 천천히 움직이는 셀 커스틱 빛 띠·그물 무늬.
        let focus=0
        if(sunCaustic>0&&cEnv>.07&&directToBed>.03){
          const cOff=n*7
          const cell=sampleCausticDual(causticMap!,causticData[cOff],causticData[cOff+1],causticData[cOff+2],causticData[cOff+3],
            causticData[cOff+4],time,causticData[cOff+5],causticData[cOff+6],mix(.84,1,fraction))
          if(cell>0){
            const receiverFacing=plant?.78:groundIncidence(ground.normalX[receiver],ground.normalY[receiver],refractedSun)
            focus=cell*cEnv*directToBed*sunCaustic*receiverFacing*(1-.82*ledge)
          }
        }
        const ndh=nx*half.x+ny*half.y+nz*half.z,ndl=nx*light.x+ny*light.y+nz*light.z
        const sEdge=waterMeta[mOff+2],rCollar=waterMeta[mOff+3],rBase=waterMeta[mOff+4]
        const needGlint=ndh>.80&&ndl>0&&sunlit>0
        const needFoam=wakeWeight>.02||rCollar>.02||rBase>.02||sEdge>.05||(fraction<.98&&depth<.20)
        let fineWave=.5
        if(needGlint||needFoam){
          const fOff=n<<1
          fineWave=.5+.5*sinLut[(finePhase[fOff]+((r*106)|0)-tFineA)&sinLutMask]*sinLut[(finePhase[fOff|1]+((s*94)|0)+tFineB)&sinLutMask]
        }
        const gleam=needGlint
          ?waterSpecularGlint(ndh>1?1:ndh,ndl>1?1:ndl,backFactor,u,v,r,s,fineWave,wake,depth,sunlit*(1-.82*ledge)):0
        // 물선 거품 레이스, 바위 뒤 백수 V꼬리, 얕고 빠른 여울 리플, 연안 스워시 파도선.
        let foam=0
        if(needFoam){
          const cusp=waterMeta[mOff+6]
          const laceNoise=.5+.32*r+.24*s+.22*(fineWave-.5)
          if(fraction>0){
            let riverFoam=0
            if(wakeWeight>.02&&wake>0){
              const wb=(laceNoise+.36*wakeWeight-.38)*3.2
              const wv=wake*2.1
              riverFoam=Math.max(riverFoam,(wv>1?1:wv)*(wb<=0?0:wb>=1?1:wb)*.82)
            }
            if(rCollar>.02){
              const cb=(laceNoise+.28*rCollar-.44)*3.1
              riverFoam=Math.max(riverFoam,rCollar*(cb<=0?0:cb>=1?1:cb)*.62)
            }
            if(rBase>.02){
              const d1=(.58*r+.42*s-.54)*3.6,d2=(fineWave-.35)*2.4
              if(d1>0&&d2>0)riverFoam=Math.max(riverFoam,rBase*(d1>1?1:d1)*(d2>1?1:d2)*.34)
            }
            if(sEdge>.05&&ledge<.38){
              const mb=(laceNoise+.14*cusp-.60)*3.6
              if(mb>0)riverFoam=Math.max(riverFoam,sEdge*(1-ledge*2.0)*(.22+.64*waterMeta[mOff+5])*(mb>1?1:mb)*.44)
            }
            foam=fraction*riverFoam
          }
          if(fraction<1&&(depth<.20||rCollar>0)){
            foam+=(1-fraction)*coastalSwashLace(depth,waterMeta[mOff+7],cusp,tSwash,laceNoise,rCollar)
          }
        }
        const skyAccess=1-.47*skyCover[i]/255
        const viewDot=unit(ny*.682+nz*.731)
        const grazing=(1-viewDot)**4,wetSurface=depth*22<1?depth*22:1
        // 고른 하늘에서 오는 넓은 반사는 기울기가 달라도 색 차가 작다. 나무 실루엣은 국소적인 대비를 남긴다.
        const skyReflection=(.020+.047*grazing)*wetSurface+edgeSheen[n]*(1-ledge)
        const mx=Math.min(w-1,Math.max(0,x+Math.round(nx*3.6))),my=Math.min(h-1,Math.max(0,y+Math.round(nz*3.0)))
        const mi=4*(my*w+mx),mirrorAlpha=reflected?reflected[mi+3]/255:0
        const treeReflection=(.052+.18*grazing)*wetSurface*mirrorAlpha
        const skyShare=skyReflection*(1-mirrorAlpha)
        const surfaceKeep=1-skyShare-treeReflection
        // 급한 둑 아래 그늘선과 바위 상류 매끈한 융기(pillow)는 국소 명도를 낮춘다.
        const pillowDim=wake<0?1+.22*wake:1
        const ledgeDim=(1-.36*ledge)*pillowDim
        const ndlPos=ndl<=0?0:ndl>=1?1:ndl
        const lit=(.62*ambient*skyAccess+sunlit*(.10+.42*columnLight[n])*(.73+.49*ndlPos))*ledgeDim
        const foamLight=foam>0?Math.min(1.08,.56*ambient*skyAccess+.58*sunlit):0
        const foamMix=foam>0?Math.min(.78,foam*(.45+.55*foamLight)):0
        const foamKeep=1-foamMix,foamScale=foamLight*foamMix
        const source=receiver*3,n3=n*3,skyGain=skyAccess*ambient*skyShare
        const bedDrop=1-directToBed,plantScale=1-plantDirect*(1-beam)
        for(let ch=0;ch<3;ch++){
          const t=transmission[n3+ch]
          // 식생은 개별 잎 높이의 수관 차폐를 이미 반영한다. 내려오는 빛의 물속 감쇠만 추가한다.
          const incoming=plant?src[j+ch]*plantScale:src[j+ch]-diffuse[source+ch]*bedDrop
          let out=incoming>0?incoming:0
          if(focus>0){
            const receiverColor=plant?src[j+ch]:ground.rgb[j+ch]
            out+=focus*receiverColor*(seaCausticTint[ch]+(fordCausticTint[ch]-seaCausticTint[ch])*fraction)
          }
          const column=out*ledgeDim*t+waterTint[n3+ch]*lit*(1-t)
          const sky=(activeSky[ch]+(activeFordSky[ch]-activeSky[ch])*fraction)*skyGain
          let pixel=column*surfaceKeep+sky+(reflected?reflected[mi+ch]*treeReflection:0)
          if(foamMix>0)pixel=pixel*foamKeep+foamTint[ch]*foamScale
          dst[k+ch]=gleam>0?pixel+gleam*activeGlint[ch]:pixel
        }
      }
      ctx.putImageData(final,0,0,view.x,view.y,view.width,view.height)
    }
    plants.draw(ctx,'over',light,windTime,time)
    if(light.atmosphere)applyAtmosphere(view,time,water.length?final.data:base.data)
    return c
  }
  return {render,relight}
}
