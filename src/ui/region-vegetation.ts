import type {ContinentalAtlas} from '../core/continental.ts'
import {inlandCoastLevel} from '../core/coastal-profile.ts'
import {FIELD_CELL} from '../core/field-world.ts'
import {floraGuilds,potentialFloraAt} from '../core/potential-flora.ts'
import {DETAIL,regionPatch} from '../core/region.ts'
import {mod} from '../core/sphere.ts'
import {
  ACCENT_COLORS,
  PIXEL_RAMPS,
  bayer4,
  buildMacroGrid,
  ditherStep,
  dotHash,
  lookupMacroGrid,
  quantizeRelief,
  sampleCrownStamp,
  sampleMireHeight,
  sampleShrubStamp,
  type MacroCover,
  type MacroGrid,
  type RGB,
  type Ramp,
} from './region-pixel-art.ts'

type GuildTone={
  readonly ground:RGB
  readonly canopy:RGB
  readonly speck:RGB
  readonly tree:number
  readonly shrub:number
  readonly herb:number
}

// 지역 지표의 식생·기질 색 팔레트와 질감·경계 계수.
// 행성 구면(planet-biome.ts)이 이 표를 공유하므로 길드 기준 표를 유지한다.
export const vegetationPalette={
  coastStartM:2.5,
  coastFadeM:43.5,
  coastEdgeM:1.5,
  coastBackshoreM:6.5,
  bankFadeCells:.035,
  reliefGain:1.24,
  reliefLimit:29,
  canopyContrast:3.1,
  // 길드별 [바탕/빈터 색, 수관 짙은 색, 관목·포기 점 색, 수관·관목·초본 비중]
  guilds:{
    tropical:  {ground:[88,92,66],   canopy:[59,67,46], speck:[66,72,50],   tree:.86,shrub:.07,herb:.05},
    temperate: {ground:[107,111,80], canopy:[53,62,46], speck:[69,74,54],   tree:.40,shrub:.22,herb:.28},
    boreal:    {ground:[108,111,83], canopy:[52,61,47], speck:[67,73,55],   tree:.41,shrub:.19,herb:.25},
    riparian:  {ground:[102,106,79], canopy:[56,65,49], speck:[70,77,56],   tree:.39,shrub:.28,herb:.22},
    savanna:   {ground:[131,117,86], canopy:[64,70,49], speck:[78,74,54],   tree:.17,shrub:.11,herb:.43},
    meadow:    {ground:[125,113,88], canopy:[67,72,52], speck:[82,77,58],   tree:0,  shrub:.12,herb:.56},
    scrub:     {ground:[125,112,92], canopy:[76,77,62], speck:[84,82,68],   tree:0,  shrub:.31,herb:.09},
    sand:      {ground:[168,153,124],canopy:[94,92,71], speck:[98,95,74],   tree:0,  shrub:.07,herb:.21},
    gravel:    {ground:[125,114,96], canopy:[78,78,65], speck:[84,82,69],   tree:0,  shrub:.11,herb:.13},
    crevice:   {ground:[129,122,104],canopy:[84,84,70], speck:[90,88,73],   tree:0,  shrub:.04,herb:.09},
    carbonate: {ground:[144,138,118],canopy:[92,92,76], speck:[98,96,80],   tree:0,  shrub:.04,herb:.11},
    lava:      {ground:[94,90,83],   canopy:[66,68,58], speck:[72,71,64],   tree:0,  shrub:.09,herb:.17},
    tundra:    {ground:[116,110,93], canopy:[78,81,65], speck:[84,86,68],   tree:0,  shrub:.15,herb:.19},
    alpine:    {ground:[149,141,113],canopy:[88,89,70], speck:[96,94,73],   tree:0,  shrub:.08,herb:.52},
    wetland:   {ground:[103,106,80], canopy:[63,70,52], speck:[74,80,59],   tree:0,  shrub:.14,herb:.60},
    bog:       {ground:[125,124,96], canopy:[76,81,61], speck:[88,91,70],   tree:0,  shrub:.14,herb:.55},
    saltmarsh: {ground:[107,111,88], canopy:[74,80,62], speck:[80,84,66],   tree:0,  shrub:.10,herb:.45},
    dune:      {ground:[158,146,118],canopy:[96,94,72], speck:[98,95,74],   tree:0,  shrub:.06,herb:.18},
    mangrove:  {ground:[86,90,68],   canopy:[54,64,46], speck:[66,74,53],   tree:.52,shrub:.16,herb:.08},
    salineflat:{ground:[142,134,111],canopy:[86,85,69], speck:[94,91,74],   tree:0,  shrub:.03,herb:.08},
    bareRock:  {ground:[127,120,104],canopy:[88,87,74], speck:[96,93,80],   tree:0,  shrub:0,  herb:0},
    bareSnow:  {ground:[175,177,169],canopy:[154,156,149],speck:[138,130,118],tree:0,shrub:0,  herb:0},
    subalpine: {ground:[95,96,73],   canopy:[54,62,46], speck:[72,75,55],   tree:.44,shrub:.16,herb:.26},
  } satisfies Record<string,GuildTone>
} as const

// 기상 모드(regionWeather)가 자체 직달광을 얹기 전에 정적 법선 음영만 정확히 덜어낼 수 있도록 기록한다.
export const vegetationRelief=new WeakMap<Uint8ClampedArray,Float32Array>()

type Patch=ReturnType<typeof regionPatch>
const unit=(v:number)=>Math.min(1,Math.max(0,v))
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v))
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const rise=(x:number,lo:number,hi:number)=>{const t=unit((x-lo)/(hi-lo));return t*t*(3-2*t)}
const nodesPerCell=4
// 1× 잔무늬용 반단계 색: 제한 팔레트 두 칸 사이의 고정 중간색만 쓴다(도트마다 연속 그라데이션 아님).
const tintBuf:[number,number,number]=[0,0,0]
const tint=(c:RGB,d:RGB,t:number):RGB=>{
  tintBuf[0]=c[0]+(d[0]-c[0])*t;tintBuf[1]=c[1]+(d[1]-c[1])*t;tintBuf[2]=c[2]+(d[2]-c[2])*t
  return tintBuf
}
// 도트마다 배열을 새로 만들지 않도록 연속체 중간색을 담는 재사용 버퍼
const m3Buf:[number,number,number]=[0,0,0],grassBuf:[number,number,number]=[0,0,0]
const floorBuf:[number,number,number]=[0,0,0],baseBuf:[number,number,number]=[0,0,0]
const keep=(dst:[number,number,number],src:RGB):RGB=>{dst[0]=src[0];dst[1]=src[1];dst[2]=src[2];return dst}
const guildTones=floraGuilds.map(g=>(vegetationPalette.guilds as Record<string,GuildTone|undefined>)[g.id])

// 생물군 카테고리 ID:
// 0=forest, 1=tropical, 2=meadow, 3=dryPlain, 4=wetland, 5=rock, 6=lava, 7=sand
const BIOME_RAMPS:readonly Ramp[]=[
  PIXEL_RAMPS.forest,
  PIXEL_RAMPS.tropical,
  PIXEL_RAMPS.meadow,
  PIXEL_RAMPS.dryPlain,
  PIXEL_RAMPS.wetland,
  PIXEL_RAMPS.rock,
  PIXEL_RAMPS.lava,
  PIXEL_RAMPS.sand,
]

// [0:wForest, 1:wTropical, 2:wMeadow, 3:wDryPlain, 4:wWetland, 5:wRock, 6:wLava, 7:wSand,
//  8:tree, 9:shrub, 10:herb, 11:snow, 12:exposure, 13:moisture, 14:ponding, 15:valid,
//  16:alpine, 17:bog, 18:warmC, 19:elevM, 20:concavity, 21:coastSand, 22:coarseRelief]
const STRIDE=23
// 생물군 누적 선택 순서(습윤 → 건조): 습지·열대림·숲·초지·건조 평원·모래·암반·화산암
const WET_ORDER=[4,1,0,2,3,7,5,6] as const

function buildNode(a:ContinentalAtlas,p:Patch,index:number,concavity:number,out:Float32Array,offset:number){
  const {scores,site}=potentialFloraAt(a,0,{patch:p,index})
  if(site.domain){out[offset+15]=0;return}
  let total=0,trees=0,shrubs=0,herbs=0
  let wForest=0,wTropical=0,wMeadow=0,wDryPlain=0,wWetland=0,wRock=0,wLava=0,wSand=0
  let wAlpine=0,wBog=0
  const bareTone=site.snow>.55?vegetationPalette.guilds.bareSnow:vegetationPalette.guilds.bareRock
  const moistGrass=rise(site.moisture,.18,.38)*rise(site.warmC,4.5,10.5)
  for(let k=0;k<scores.length;k++){
    if(scores[k]<=.018)continue
    const tone=k===22?bareTone:guildTones[k]
    if(!tone)continue
    const w=scores[k]**2.5
    total+=w
    trees+=w*tone.tree;shrubs+=w*tone.shrub;herbs+=w*tone.herb
    if(k===0||k===17)wTropical+=w
    else if(k===1||k===2||k===14)wForest+=w
    else if(k===4){wMeadow+=w*moistGrass;wDryPlain+=w*(1-moistGrass)}
    else if(k===3){wMeadow+=w*moistGrass*.85;wDryPlain+=w*(1-moistGrass*.85)}
    else if(k===5){wMeadow+=w*moistGrass*.45;wDryPlain+=w*(1-moistGrass*.45)}
    else if(k===13||k===15){wWetland+=w}
    else if(k===21){wWetland+=w;wBog+=w}
    else if(k===6||k===16||k===23){wSand+=w}
    else if(k===10){wLava+=w}
    else if(k===12||k===11){wRock+=w;wAlpine+=w}
    else{wRock+=w}
  }
  if(!total){out[offset+15]=0;return}
  wForest/=total;wTropical/=total;wMeadow/=total;wDryPlain/=total
  wWetland/=total;wRock/=total;wLava/=total;wSand/=total
  wAlpine/=total;wBog/=total

  const timberline=2130+unit((site.annualC+8)/33)*1450
  const habitat=unit((site.warmC-5.5)/7)*unit((timberline+180-site.elevationM)/470)*(1-unit((site.snow-.35)/.50))
  let tree=trees*habitat/total
  const shrub=shrubs/total,herb=herbs/total

  // 수림이 우세한 곳(온대림·냉대림)은 숲 팔레트가 자체 빈터를 표현하므로 초지 침투를 줄인다.
  if(wForest+wTropical>.38&&tree>.22){
    const absorb=rise(wForest+wTropical,.38,.66)*rise(tree,.22,.36)*.78
    const move=wMeadow*absorb
    if(wForest>=wTropical)wForest+=move;else wTropical+=move
    wMeadow-=move
  }

  // 근경 field-ecotone의 아고산 수림대 전이를 함께 반영한다.
  if(site.elevationM>850&&site.warmC>1&&site.warmC<23){
    const ecoW=rise(site.elevationM,850,1450)*rise(site.warmC,1,6)*(1-rise(site.warmC,17,23))
      *rise(site.moisture,.17,.43)*rise(site.coverM,.018,.095)*(1-rise(site.snow,.32,.83))
      *(1-rise(site.lava,.28,.78))
    if(ecoW>.001){
      const shelter=1-unit(.66*site.wind+.34*site.exposure)
      const thermal=rise(site.warmC,6,15.5)
      const soil=rise(site.coverM,.038,.44)
      const forest=.55*thermal+.25*soil+.25*shelter+.09*site.aspectWarmth-.13*site.snow
      const woodland=rise(forest,.36,.78)
      const sub=vegetationPalette.guilds.subalpine
      const w=ecoW*(.35+.65*woodland)*.82
      wForest=mix(wForest,1,w)
      wRock*=1-w;wMeadow*=1-w;wDryPlain*=1-w
      tree=mix(tree,Math.max(tree,sub.tree*woodland),ecoW*.92)
    }
  }

  // 고산·노출 암반이 우세한 곳은 초지 카펫을 줄이고 각진 암반 팔레트로 보낸다.
  const rockOpen=rise(site.exposure,.45,.82)
  if(rockOpen>0&&site.elevationM>1500){
    const shift=rockOpen*(1-wForest-wTropical)*.82
    wRock+=shift*(wMeadow+wDryPlain)
    wMeadow*=1-shift;wDryPlain*=1-shift
  }

  // 근경 field-ground.ts의 적설 피복(env==='snow' + site.snow)과 일치시킨 눈 덮임 비중.
  const snowCover=rise(site.snow,.34,.64)*(1-.08*site.exposure)
  if(snowCover>0)tree*=1-snowCover

  out[offset]=wForest;out[offset+1]=wTropical;out[offset+2]=wMeadow;out[offset+3]=wDryPlain
  out[offset+4]=wWetland;out[offset+5]=wRock;out[offset+6]=wLava;out[offset+7]=wSand
  out[offset+8]=tree;out[offset+9]=shrub;out[offset+10]=herb
  out[offset+11]=snowCover;out[offset+12]=site.exposure;out[offset+13]=site.moisture;out[offset+14]=site.ponding
  out[offset+15]=1;out[offset+16]=wAlpine;out[offset+17]=wBog
  out[offset+18]=site.warmC;out[offset+19]=site.elevationM;out[offset+20]=concavity
  out[offset+21]=unit(site.sand*(1-site.rockBed))
}

function createSurfaceSampler(a:ContinentalAtlas,p:Patch){
  const {left,top,width,density}=p.grid,rows=p.waterKind.length/width,step=nodesPerCell/density
  const x0=Math.floor((left+.5)*step-.5),y0=Math.floor((top+.5)*step-.5)
  const cols=Math.floor((left+width-.5)*step-.5)-x0+2
  const height=Math.floor((top+rows-.5)*step-.5)-y0+2
  const cCols=cols+2,cHeight=height+2
  const coarse=regionPatch(a,x0-1,y0-1,cCols,cHeight,false,nodesPerCell)
  const nodes=new Float32Array(cols*height*STRIDE)
  for(let y=0;y<height;y++)for(let x=0;x<cols;x++){
    const ci=(y+1)*cCols+(x+1)
    const hC=coarse.height[ci]
    const hAvg=(coarse.height[ci-1]+coarse.height[ci+1]+coarse.height[ci-cCols]+coarse.height[ci+cCols])*.25
    const concavity=(hAvg-hC)*4800
    buildNode(a,coarse,ci,concavity,nodes,(y*cols+x)*STRIDE)
    // 약 32도트 폭 큰 사면의 법선 빛(사면 전체가 기운 정도). 도트 음영에서 일부를 덜어 능선·골 대비는 살리고 창 평균색은 근경에 맞춘다.
    nodes[(y*cols+x)*STRIDE+22]=clamp(-(coarse.normalEast[ci]*.65-coarse.normalNorth[ci])*75,-40,40)
  }
  return {nodes,cols,x0,y0,step,left,top,width,rows,density}
}

export function paintRegionVegetation(a:ContinentalAtlas,p:Patch){
  const settings=vegetationPalette
  let sampler:ReturnType<typeof createSurfaceSampler>|undefined
  let macroGrid:MacroGrid|undefined
  let reliefOut:Float32Array|undefined
  const fieldWorldW=a.width*FIELD_CELL
  const fieldWorldH=a.height*FIELD_CELL
  const seed=a.detailSeed
  const fullCoverM=settings.coastStartM+settings.coastFadeM
  const mc:MacroCover={grove:0,glade:1,mosaic:0,mosaicKind:0,patch:.5,coarseGrove:.5}
  const weights=new Float64Array(8)

  for(let i=0;i<p.waterKind.length;i++){
    if(p.waterKind[i]||p.shoreLevel[i]<=settings.coastStartM)continue
    const bank=unit(p.proximity[i]/(p.grid.density*settings.bankFadeCells))
    if(!bank)continue
    if(!sampler){
      sampler=createSurfaceSampler(a,p)
      macroGrid=buildMacroGrid(a,sampler.left,sampler.top,sampler.width,sampler.rows,sampler.density)
    }

    const {nodes,cols,x0,y0,step,left,top,width,density}=sampler
    // 배율 계수: 1×(density=64)에서는 0 → 지형 음영과 큰 숲·빈터 덩어리가 먼저 읽히고,
    // 2× 지역 확대(density=128)에서는 1 → 근경과 같은 1–3도트 수관·풀결·들꽃 디테일이 살아난다.
    const zoomT=unit((density-DETAIL)/DETAIL)
    const wrapW=a.width*density
    const worldDotH=a.height*density
    const col=i%width,row=Math.floor(i/width)
    const px=left+col+.5,py=top+row+.5
    const level=a.margin&&p.shoreLevel[i]===1000
      ? inlandCoastLevel(a,px/density,py/density,fullCoverM)
      : p.shoreLevel[i]
    const shore=unit((level-settings.coastStartM)/settings.coastFadeM)
    if(!shore)continue

    const gx=px*step-.5-x0,gy=py*step-.5-y0
    const ix=Math.floor(gx),iy=Math.floor(gy),fx=gx-ix,fy=gy-iy
    const j00=(iy*cols+ix)*STRIDE,j10=j00+STRIDE,j01=j00+cols*STRIDE,j11=j01+STRIDE
    const w00=(1-fx)*(1-fy)*nodes[j00+15],w10=fx*(1-fy)*nodes[j10+15]
    const w01=(1-fx)*fy*nodes[j01+15],w11=fx*fy*nodes[j11+15]
    const wSum=w00+w10+w01+w11
    if(wSum<=1e-6)continue
    const inv=1/wSum
    const blend=(k:number)=>(nodes[j00+k]*w00+nodes[j10+k]*w10+nodes[j01+k]*w01+nodes[j11+k]*w11)*inv

    const rawDotY=Math.floor(py)
    const wrappedDotY=a.spherical?mod(rawDotY,2*worldDotH):clamp(rawDotY,0,worldDotH-1)
    const foldDot=a.spherical&&wrappedDotY>=worldDotH
    const dotY=foldDot?2*worldDotH-1-wrappedDotY:wrappedDotY
    const dotX=mod(Math.floor(px)+(foldDot?wrapW>>1:0),wrapW)

    const tree=blend(8),shrub=blend(9)
    const snowCover=blend(11),exposure=blend(12),moisture=blend(13),ponding=blend(14)
    const alpine=blend(16),bog=blend(17),warmC=blend(18),elevM=blend(19),concavity=blend(20)
    const coastSand=blend(21)

    const backshore=1-rise(level,settings.coastStartM,settings.coastStartM+settings.coastBackshoreM)
    weights[0]=blend(0) // forest
    weights[1]=blend(1) // tropical
    weights[2]=blend(2) // meadow
    weights[3]=blend(3)+backshore*(1-coastSand)*.28*(1-snowCover) // dryPlain
    weights[4]=blend(4) // wetland
    weights[5]=blend(5) // rock
    weights[6]=blend(6) // lava
    weights[7]=blend(7)+backshore*coastSand*.62*(1-snowCover)

    // 지형 음영(능선·골): 법선 빛 방향(rawRelief)과 넓은 골 오목도(concavity)
    const rawRelief=-(p.normalEast[i]*.65-p.normalNorth[i])*75
    const coarseRelief=blend(22)
    let wAll=0
    for(let b=0;b<8;b++)wAll+=weights[b]
    const rockRaw=wAll>1e-6?(weights[5]+weights[6])/wAll:0
    const qLuma=quantizeRelief(rawRelief-coarseRelief*1.05*rise(rockRaw,.15,.50),dotX,dotY)
    const valleyAO=concavity>18?-4:concavity<-18?3:0
    // 지형 습윤도: 골·그늘 사면(+)은 숲·습지가 짙고, 햇빛 받는 능선·사면(−)은 마른 풀·빈터가 넓다.
    // 1×에서는 큰 숲·빈터 덩어리와 생물군 구획이 지형을 따라 놓여 음영을 덮지 않고 오히려 능선·골을 짚어 준다.
    const terrainWet=clamp(concavity/24,-1,1)*.45-clamp(rawRelief/9,-1,1)*.55

    // 2도트 조대 격자에서 근경 sharedGroundCover와 같은 중심을 공유하는 군락·빈터·모자이크를 읽는다.
    lookupMacroGrid(macroGrid!,px,py,mc)
    // 1×에서는 9~30도트 주기의 coarseGrove가 큰 숲·빈터 덩어리를 세우고,
    // 2× 확대에서는 근경과 동일한 mc.grove 경계가 픽셀 단위로 이어진다.
    const macroGrove=clamp(mix(mc.coarseGrove,mc.grove,zoomT)+mix(.30,.10,zoomT)*terrainWet,0,1)
    const macroGlade=1-macroGrove
    const bVal=bayer4(dotX,dotY)
    const dotR1=dotHash(dotX,dotY,seed^193)
    const dotR2=dotHash(dotX,dotY,seed^419)

    // 생물군 경계: 큰 덩어리 패치(mc.patch)에 지형 습윤도를 더해 습한 생물군은 골·그늘 사면에,
    // 마른 생물군은 능선·양지 사면에 놓는다. 1×에서는 우세 생물군을 강조해 위장무늬 같은 반점을 줄인다.
    // 1×에서는 우세 생물군을 w^2.5로 강조하고(소수 생물군 반점 억제), 2× 확대에서는 근경과 같은 원래 비율을 쓴다.
    let wTotal=0
    for(let b=0;b<8;b++){
      const w=weights[b]
      weights[b]=w<=0?0:zoomT>.5?w:w*w*Math.sqrt(w)
      wTotal+=weights[b]
    }
    // 1×에서 소수 암반(능선 노출)은 따로 굴리지 않고 식생 연속체 안의 바위 색조·노두 점으로 녹인다(초지 위 회색 얼룩 방지).
    const rockShare=wTotal>1e-6?(weights[5]+weights[6])/wTotal:0
    let biomeId=5
    if(wTotal>1e-6){
      const organicRoll=clamp(mc.patch-mix(.40,.10,zoomT)*terrainWet+(bVal-.5)*.08,0,.999999)*wTotal
      let acc=0
      for(let o=0;o<8;o++){
        const b=WET_ORDER[o]
        acc+=weights[b]
        if(organicRoll<=acc){biomeId=b;break}
      }
    }

    if(zoomT<=.5&&(biomeId===5||biomeId===6)&&rockShare<.5){
      const vw=weights[0]+weights[1]+weights[2]+weights[3]
      if(vw>1e-6)biomeId=weights[0]+weights[1]>weights[2]+weights[3]?0:2
    }
    let rgb:RGB

    // 0. 고산·극지 적설: 유기적 눈밭 덩어리 + 좁은 디더 경계 + 드문 노출 바위 점
    const snowEdge=clamp(mc.patch*.84+bVal*.16,0,1)
    const isSnow=snowCover>.08&&snowCover+(dotR1-.5)*.05>snowEdge*.50+.02

    if(isSnow){
      const snowRamp=PIXEL_RAMPS.snow
      const sTone=clamp(.38+(macroGlade-.5)*.06,0,1)
      rgb=snowRamp[ditherStep(sTone,snowRamp.length,dotX,dotY,.14)]
      const rockSpeckRate=mix(.012,.055,zoomT)
      if(exposure>.55&&dotR2<rockSpeckRate*(1-snowCover*.45)){
        rgb=PIXEL_RAMPS.rock[dotR1>.5?2:1]
      }
    }else if(zoomT<=.5&&biomeId<=3){
      // 1× 전체 화면의 숲·초지·평원 연속체 (근경을 멀리서 본 인상):
      //  ① 숲 비율 + 큰 군락 + 지형 습윤도(골·그늘 사면에 짙게) → 풀밭·숲 가장자리·숲 바닥 3단 바탕
      //  ② 근경 grove를 약 22도트로 다듬은 그늘 덩어리(shadeGrove) → 관목·수관 그늘이 모인 넓은 곳은 잔 색조로 어둡게, 빈터는 밝게
      //  ③ 수관·관목 점은 덩어리 위에 반단계로만 얹고, 숲 가장자리에서 또렷하게 → 확대할수록 드러난다.
      const wF=weights[0]+weights[1],wG=weights[2]+weights[3]
      const treeFrac=wF/Math.max(1e-6,wF+wG)
      const fT=clamp(treeFrac+(mc.coarseGrove-.5)*.34+terrainWet*.34,0,1)
      const fRamp=weights[1]>weights[0]?PIXEL_RAMPS.tropical:PIXEL_RAMPS.forest
      const sg=clamp((mc.shadeGrove??mc.grove)+terrainWet*.12,0,1)
      // 풀 바탕: 초지↔건조 평원 3단 디더 색조 × 그늘 덩어리 명암(밝은 풀밭 3 ↔ 관목 그늘 2)
      const dryFrac=weights[3]/Math.max(1e-6,wG)
      const dq=ditherStep(dryFrac,3,dotX,dotY,.30)
      // 그늘 덩어리 명암: 풀 3단↔1단 사이 5단계 잔 색조(한 단 ≈ 휘도 6)를 약 22도트 덩어리로 넓게 깔아
      // 경계선(위장무늬) 없이 창 평균만 근경에 맞춘다.
      const shadeQ=ditherStep(rise(sg,.27,.67),5,dotX,dotY,.50)*.25
      const m3c=keep(m3Buf,tint(PIXEL_RAMPS.meadow[3],PIXEL_RAMPS.dryPlain[3],dq*.5))
      const m1=tint(PIXEL_RAMPS.meadow[1],PIXEL_RAMPS.dryPlain[1],dq*.5)
      let grass:RGB=tint(m3c,m1,shadeQ*.68)
      // 사바나·목초지 나무 피복이 있는 곳은 나무 그늘만큼 풀밭이 어둡다(근경 큰 나무 그늘).
      if(tree>.06){grass=tint(grass,PIXEL_RAMPS.meadow[0],.15*ditherStep(clamp((tree-.05)*5.5*(1-fT),0,1),4,dotX,dotY,.5))}
      if(dq<2&&mc.mosaic>.30&&mc.mosaicKind>=.50&&warmC>14&&mc.glade>.40){
        const gPal=mc.mosaicKind>.78?ACCENT_COLORS.russetGrass:ACCENT_COLORS.goldenGrass
        grass=tint(grass,gPal[0],.15*ditherStep(rise(mc.mosaic,.30,.60),3,dotX,dotY,.5))
      }
      // 고산 초지는 근경처럼 바위 빛이 섞인 둔한 풀빛으로 두어 암반 위에 밝은 녹색 반점이 뜨지 않게 한다.
      if(alpine>.08)grass=tint(grass,PIXEL_RAMPS.rock[2],.25*ditherStep(rise(alpine,.08,.45),3,dotX,dotY,.5))
      if(rockShare>.04)grass=tint(grass,PIXEL_RAMPS.rock[3],.275*ditherStep(rise(rockShare,.04,.50),3,dotX,dotY,.5))
      grass=keep(grassBuf,grass)
      // 숲 바닥: 그늘 덩어리면 짙은 수관 하부(1), 빈터면 햇빛 든 수관(3)
      const floorC=keep(floorBuf,tint(fRamp[3],fRamp[1],shadeQ*.62))
      const gq=ditherStep(fT,3,dotX,dotY,.20)
      const baseC=keep(baseBuf,tint(grass,floorC,gq*.5))
      // 숲 수관 밀도(fT)와, 초지 위에 흩어진 사바나·목초지 나무(식생 tree 피복) 중 큰 쪽을 쓴다.
      const standProb=fT*.92*(.70+.45*tree)*(.55+.70*mc.grove)
      const savannaProb=clamp((tree-.05)*2.8,0,.65)*(.50+.80*mc.grove)*(1-fT)
      const crownProb=clamp(Math.max(standProb,savannaProb),0,.90)
      const stamp=crownProb>.02?sampleCrownStamp(dotX,dotY,wrapW,crownProb,seed^701):0
      // 수관 점 진폭: 숲 덩어리 안쪽에서는 약하게, 숲 가장자리·흩어진 나무에서는 또렷하게.
      const edge=Math.max(1-Math.abs(fT-.5)*2,savannaProb>standProb?.8:0)
      const cAmp=edge>.5?.60:.45
      if(stamp===3)rgb=tint(baseC,fRamp[gq>=1?4:3],cAmp)
      else if(stamp===2)rgb=tint(baseC,fRamp[1],cAmp)
      else if(stamp===1)rgb=tint(baseC,fRamp[0],cAmp+.08)
      else{
        const shrubProb=clamp((1.15*mc.grove*mc.grove+.02)*(.55+shrub*1.4+tree*1.5)*(.72+.28*shore)*(1-fT),0,.85)
        const shStamp=sampleShrubStamp(dotX,dotY,wrapW,shrubProb,seed^941)
        if(shStamp===2)rgb=tint(baseC,warmC>18&&dotR1>.32?ACCENT_COLORS.shrubWarmTop:ACCENT_COLORS.shrubGreenTop,.55)
        else if(shStamp===1)rgb=tint(baseC,PIXEL_RAMPS.meadow[0],.55)
        else if(rockShare>.06&&dotR2<.20*rockShare)rgb=tint(baseC,PIXEL_RAMPS.rock[dotR1>.5?4:1],.55)
        else rgb=baseC
      }
    }else if(biomeId===0||biomeId===1){
      // 1. 숲 (2× 지역 확대 — 1×는 위 연속체가 맡는다):
      //    근경 수준의 1–3도트 수관 대비(밝은 위·어두운 아래)와 빈터 들꽃·낙엽 디테일
      const ramp=BIOME_RAMPS[biomeId]
      const coastScale=.78+.22*shore
      const standBase=clamp(.15+.67*macroGlade,0,1)
      const baseIdx=ditherStep(standBase,ramp.length,dotX,dotY,.14)
      const crownProb=clamp((.34+.54*macroGrove)*(.60+.65*tree)*coastScale,.05,.92)
      const stamp=sampleCrownStamp(dotX,dotY,wrapW,crownProb,seed^701)
      if(stamp===3)rgb=ramp[clamp(baseIdx+1,2,3)]
      else if(stamp===2)rgb=ramp[1]
      else if(stamp===1)rgb=ramp[0]
      else{
        rgb=ramp[ditherStep(clamp(standBase+.22*macroGlade,0,1),ramp.length,dotX,dotY,.14)]
        if(mc.mosaic>.36&&macroGlade>.52&&dotR2<.048){
          rgb=mc.mosaicKind>.45?ACCENT_COLORS.leafLitter[dotR1>.5?1:0]:ACCENT_COLORS.flowers[1]
        }
      }
    }else if(biomeId===4){
      // 2. 습지·이탄지 (SW1/SW2/EW1/EW2):
      //    1×에서는 큰 습지 골/둔덕과 지형 음영이 먼저 읽히고, 확대 시 세밀한 이탄 골·붉은 물이끼·흰 사초꽃
      const ramp=PIXEL_RAMPS.wetland
      const rawFy=py*FIELD_CELL/density
      const wrappedFy=a.spherical?mod(rawFy,2*fieldWorldH):clamp(rawFy,0,fieldWorldH-1)
      const foldF=a.spherical&&wrappedFy>=fieldWorldH
      const wy=foldF?2*fieldWorldH-1-wrappedFy:wrappedFy
      const wx=mod(px*FIELD_CELL/density+(foldF?fieldWorldW*.5:0),fieldWorldW)
      const mireH=sampleMireHeight(wx,wy,fieldWorldW,seed,zoomT)
      const hollowCut=.34+.20*ponding
      const isHollow=mireH<hollowCut+(bVal-.5)*.06
      const wetTree=tree>.06?sampleCrownStamp(dotX,dotY,wrapW,clamp(tree*1.05*(.25+.80*macroGrove)*mix(rise(macroGrove,.34,.68),1,zoomT),0,.68),seed^823):0
      if(wetTree===3){
        rgb=PIXEL_RAMPS.forest[3]
      }else if(wetTree===2){
        rgb=PIXEL_RAMPS.forest[2]
      }else if(wetTree===1){
        rgb=PIXEL_RAMPS.forest[zoomT>.5?0:1]
      }else if(isHollow){
        const hT=clamp(mix(.32,.14,zoomT)+.14*(mireH/Math.max(.1,hollowCut))+bog*.20,0,.58)
        rgb=ramp[ditherStep(hT,ramp.length,dotX,dotY,.14)]
      }else{
        const mT=clamp(mix(.47,.54,zoomT)+mix(.12,.34,zoomT)*macroGlade+bog*.30,0,1)
        rgb=ramp[ditherStep(mT,ramp.length,dotX,dotY,.14)]
        if(zoomT>.25&&bog>.22&&mc.mosaic>.26&&mc.mosaicKind<.64&&dotR2<mix(0,.14,zoomT)){
          rgb=ACCENT_COLORS.redSphagnum[dotR1>.5?1:0]
        }else if(zoomT>.25&&dotR2<mix(0,.044,zoomT)&&macroGlade>.42){
          rgb=ACCENT_COLORS.flowers[1]
        }
      }
      if(zoomT>.25&&exposure>.42&&!isHollow&&dotR2>mix(1,.93,zoomT)){
        rgb=PIXEL_RAMPS.rock[4]
      }
    }else if(biomeId===2||biomeId===3){
      // 3. 초지·평원·사바나·관목지 (2× 지역 확대 — 1×는 위 연속체가 맡는다):
      //    풀결 점 + 1–2도트 관목·교목 덩어리 + 황금풀·들꽃 군락
      const ramp=BIOME_RAMPS[biomeId]
      const isDry=biomeId===3
      const treeP=((tree-.05)*2.6+weights[1]*.55)
      const tuft=(dotHash(dotX,dotY>>1,seed^1301)-.5)*.16
      const baseT=clamp(.18+.66*macroGlade+tuft,0,1)
      const baseIdx=ditherStep(baseT,ramp.length,dotX,dotY,.14)
      const treeStamp=tree>.08?sampleCrownStamp(dotX,dotY,wrapW,clamp(treeP*(.35+.75*macroGrove),0,.86),seed^701):0
      const shrubProb=clamp((.14+.48*macroGrove)*(.55+shrub*1.4+tree*1.5)*(.72+.28*shore),0,.68)
      const shStamp=treeStamp?0:sampleShrubStamp(dotX,dotY,wrapW,shrubProb,seed^941)
      if(treeStamp===3)rgb=PIXEL_RAMPS.forest[3]
      else if(treeStamp===2)rgb=PIXEL_RAMPS.forest[1]
      else if(treeStamp===1)rgb=PIXEL_RAMPS.forest[0]
      else if(shStamp===2)rgb=warmC>18&&dotR1>.32?ACCENT_COLORS.shrubWarmTop:ACCENT_COLORS.shrubGreenTop
      else if(shStamp===1)rgb=ACCENT_COLORS.shrubShadow
      else{
        rgb=ramp[baseIdx]
        if(!isDry&&mc.mosaic>.22&&macroGlade>.40){
          if(mc.mosaicKind>=.50&&warmC>14&&dotR2<.46*mc.mosaic){
            const gPal=mc.mosaicKind>.78?ACCENT_COLORS.russetGrass:ACCENT_COLORS.goldenGrass
            rgb=gPal[ditherStep(clamp(.22+.58*macroGlade,0,1),gPal.length,dotX,dotY,.14)]
          }else if(mc.mosaicKind<.50&&moisture>.32&&dotR2<.058*mc.mosaic){
            const sp=mc.mosaicKind<.20?0:mc.mosaicKind<.40?1:mc.mosaicKind<.50?2:3
            rgb=ACCENT_COLORS.flowers[sp]
          }
        }
      }
    }else if(biomeId===5||biomeId===6){
      // 4. 암반·고산·화산암 (SM2/EM1/EM2):
      //    밝은 면·어두운 면이 갈리는 각진 픽셀 덩어리 — 1×에서는 지형 능선·골 양자화 음영이 주인공!
      const ramp=BIOME_RAMPS[biomeId]
      const blkDiv=zoomT>.5?3:4
      const blkX=Math.floor(dotX/blkDiv),blkY=Math.floor(dotY/blkDiv)
      const facet=(dotHash(blkX,blkY,seed^2137)-.5)*mix(.03,.26,zoomT)
      const strataPhase=p.height[i]*32+(macroGrove-.5)*.8+facet*.20
      const strataFrac=strataPhase-Math.floor(strataPhase)
      const isLedgeLip=elevM>1600&&exposure>.50&&strataFrac<.18
      const isLedgeShadow=elevM>1600&&exposure>.50&&strataFrac>=.18&&strataFrac<.32
      let rockT=clamp(.58-.36*moisture+facet,0,1)
      // 층리 턱은 확대에서만 드러낸다(1×에서는 등고선 같은 가는 줄무늬가 되어 능선 음영을 어지럽힌다).
      const ledgeAmp=mix(0,.28,zoomT)
      if(isLedgeLip)rockT=clamp(rockT+ledgeAmp,0,1)
      else if(isLedgeShadow)rockT=clamp(rockT-ledgeAmp,0,1)
      rgb=ramp[ditherStep(rockT,ramp.length,dotX,dotY,.10)]

      if(zoomT>.25&&alpine>.18&&!isLedgeLip&&warmC>0&&dotR2<mix(0,.08,zoomT)+mix(0,.11,zoomT)*alpine*moisture*(1-exposure*.4)){
        rgb=ACCENT_COLORS.alpineTuft[dotR1>.5?1:0]
      }
    }else{
      // 5. 내륙 모래·사구·염전
      const ramp=PIXEL_RAMPS.sand
      const ripple=Math.sin(dotX*.35+dotY*.18+macroGrove*3)>.25?.06:-.04
      const sT=clamp(.52+ripple,0,1)
      rgb=ramp[ditherStep(sT,ramp.length,dotX,dotY,.14)]
      if(zoomT>.25&&shrub>.04&&dotR2<mix(0,.06,zoomT)*macroGrove){
        rgb=ACCENT_COLORS.shrubGreenTop
      }
    }

    // 양자화 지형 음영을 모든 육지 도트(식생 스탬프·암반·설면 포함) 위에 일관되게 얹어
    // 1× 전체 화면에서 능선·사면·골짜기가 변경 전 이상으로 또렷하게 읽히도록 한다.
    // 암반은 사면 전체가 한쪽으로 기운 창이 많아 진폭을 줄인다(근경 평균색 유지, 능선·골은 그대로 읽힘).
    const relScale=isSnow?.92:(biomeId===5||biomeId===6)?1.2:1.05
    const rShade=qLuma*relScale
    const rMul=rShade>0?1.04:.98
    // 해안 0~43.5m 대역은 염풍·모래 토양 영향으로 녹색 치우침(연두 띠)을 차분히 누른다.
    const coastWarm=(1-shore)*(1-snowCover)*6
    const outR=rgb[0]+rShade*rMul+valleyAO+coastWarm
    const outG=rgb[1]+rShade+valleyAO
    const outB=rgb[2]+rShade*.84+valleyAO*.85+coastWarm*.35

    const edgeFade=unit((level-settings.coastStartM)/settings.coastEdgeM)
    const strength=edgeFade*bank
    const k=4*i
    if(strength>=.999||strength>bVal){
      p.rgba[k]=outR
      p.rgba[k+1]=outG
      p.rgba[k+2]=outB
      p.rgba[k+3]=255
    }

    if(!reliefOut){
      reliefOut=new Float32Array(p.waterKind.length)
      vegetationRelief.set(p.rgba,reliefOut)
    }
    reliefOut[i]=rShade*strength
  }
}
