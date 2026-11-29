import type {FieldBiome, FieldGround, FieldSite} from './field-types.ts'
import {cobbleSamples, surfaceSamples, type GroundSwatch} from '../assets/field-ground/material-samples.ts'
import {stampRockWake,type RockWakeSource} from './field-wake.ts'
import {fieldEcotone} from './field-ecotone.ts'
import {highlandShare,outcropField,type Outcrop} from './field-outcrop.ts'
import {maxDryApronPx,normalRiverStageM,riverApronField,type ApronBank} from '../core/field-bank.ts'
import {mireShare,sharedMire} from './field-mire.ts'
import {deciduousShare,groundSeason} from './field-leaf-season.ts'

export {riverApronField}

const unit = (n:number) => Math.min(1, Math.max(0, n))
const mix = (a:number, b:number, t:number) => a + (b - a) * t
const mod = (x:number, size:number) => (x % size + size) % size
const smooth = (t:number) => t*t*(3-2*t)
const rise = (x:number, a:number, b:number) => smooth(unit((x-a)/(b-a)))
const bedDepth = (b:Pick<FieldBiome,'riverBank'|'referenceDepth'|'depth'>) => (b.riverBank as ApronBank|undefined)?.shelf?.baseNormalDepth??b.referenceDepth??b.depth

type PaintSampler=(x:number,y:number)=>Omit<FieldBiome,'elevation'>
type GroundSampler=FieldSite['sample'] & {cachedSurfaceSample?:PaintSampler;surfaceSample?:PaintSampler
  bedSample?:(x:number,y:number)=>{depth:number;elevation:number}}

function random(x:number, y:number, seed:number) {
  let n = Math.imul(x ^ seed, 1597334677) ^ Math.imul(y, 3812015801)
  n = Math.imul(n ^ n >>> 16, 2246822519)
  n = Math.imul(n ^ n >>> 13, 3266489917)
  return ((n ^ n >>> 16) >>> 0) / 4294967296
}

// 경도 한 바퀴 안에 정수 개의 격자를 둔다. 관측창 왼쪽 끝은 지형의 기준점이 아니다.
export function noiseGrid(period:number, cell:number, seed:number, stretch=1) {
  const cols = Math.max(1, Math.round(period/cell))
  let lastX=NaN,lastY=NaN,rowY=NaN,iy=0,v=0,a=0,b=0,c=0,d=0
  return (x:number, y:number) => {
    const gx=x*cols/period, ix=Math.floor(gx), u=smooth(gx-ix)
    if(y!==rowY){
      const gy=y*stretch/cell
      iy=Math.floor(gy);v=smooth(gy-iy);rowY=y
    }
    if(ix!==lastX||iy!==lastY){
      const j=mod(ix,cols),k=(j+1)%cols
      a=random(j,iy,seed);b=random(k,iy,seed);c=random(j,iy+1,seed);d=random(k,iy+1,seed)
      lastX=ix;lastY=iy
    }
    return mix(mix(a,b,u),mix(c,d,u),v)
  }
}

// 정렬된 지면 행은 같은 x 보간을 여러 번 읽는다. y 칸이 바뀔 때만 네 꼭짓점을 갱신한다.
function noiseRows(xs:Float64Array,period:number,cell:number,seed:number,stretch=1){
  const cols=Math.max(1,Math.round(period/cell)),n=xs.length
  const columns=new Int32Array(n),weights=new Float64Array(n),lo=new Float64Array(n),hi=new Float64Array(n),row=new Float64Array(n)
  for(let i=0;i<n;i++){
    const gx=xs[i]*cols/period,ix=Math.floor(gx)
    columns[i]=mod(ix,cols);weights[i]=smooth(gx-ix)
  }
  let lastY=NaN
  return (y:number)=>{
    const gy=y*stretch/cell,iy=Math.floor(gy),v=smooth(gy-iy)
    if(iy!==lastY){
      let lastX=-1,a=0,b=0,c=0,d=0
      for(let i=0;i<n;i++){
        const j=columns[i]
        if(j!==lastX){
          const k=(j+1)%cols
          a=random(j,iy,seed);b=random(k,iy,seed);c=random(j,iy+1,seed);d=random(k,iy+1,seed)
          lastX=j
        }
        lo[i]=mix(a,b,weights[i]);hi[i]=mix(c,d,weights[i])
      }
      lastY=iy
    }
    for(let i=0;i<n;i++)row[i]=mix(lo[i],hi[i],v)
    return row
  }
}

function decode(spec:GroundSwatch, stride:number) {
  const [width,height,p,pixels]=spec
  const bytes=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
  const palette=bytes(p), data=bytes(pixels), n=width*height
  // 색, 법선 XY, 돌의 높이. 아트의 원래 픽셀 단위를 유지한다.
  const rgba=new Uint8Array(n*3), nx=new Float32Array(n), ny=new Float32Array(n), relief=new Uint8Array(n)
  const binsX=new Uint32Array(16),binsY=new Uint32Array(16)
  // 중립 법선 주위의 두 양자화 구간은 수평으로 복원한다.
  const unpack=(k:number)=>k===7||k===8 ? 0 : (k*17-127.5)/127.5
  for(let i=0;i<n;i++){
    const at=data[i*stride]*3, normal=data[i*stride+1]
    rgba[i*3]=palette[at]; rgba[i*3+1]=palette[at+1]; rgba[i*3+2]=palette[at+2]
    nx[i]=unpack(normal>>4); ny[i]=unpack(normal&15)
    binsX[normal>>4]++;binsY[normal&15]++
    relief[i]=stride===3?data[i*stride+2]:0
  }
  if(stride===2){
    // 원본 사선 화면에서 가져온 표본은 흙까지 같은 방향으로 기울어 있다.
    // 표본의 공통 경사만 빼야 반사 반복한 타일 전체가 번갈아 햇빛을 받지 않는다.
    const median=(bins:Uint32Array)=>{
      let count=0
      for(let k=0;k<bins.length;k++){count+=bins[k];if(count*2>=n)return unpack(k)}
      return 0
    }
    const flatX=median(binsX),flatY=median(binsY)
    for(let i=0;i<n;i++){nx[i]-=flatX;ny[i]-=flatY}
  }
  let peak=0
  for(const heightByte of relief)peak=Math.max(peak,heightByte)
  const repeat=new Float32Array(stride===2?4*width*height*5:0)
  if(stride===2)for(let v=0,i=0;v<2*height;v++)for(let u=0;u<2*width;u++,i+=5){
    const a=u>=width,b=v>=height,k=(b?2*height-1-v:v)*width+(a?2*width-1-u:u)
    repeat[i]=rgba[3*k];repeat[i+1]=rgba[3*k+1];repeat[i+2]=rgba[3*k+2]
    repeat[i+3]=nx[k]*(a?-1:1);repeat[i+4]=ny[k]*(b?-1:1)
  }
  return {width,height,rgba,nx,ny,relief,peak:peak/255,repeat}
}
type Sample=ReturnType<typeof decode>
const surfaces=Object.fromEntries(Object.entries(surfaceSamples).map(([k,s])=>[k,decode(s,2)]))
const stones=cobbleSamples.map(s=>decode(s,3))
const karstLuma=(()=>{const k=surfaces.karst;let sum=0;for(let i=0;i<k.width*k.height*3;i++)sum+=k.rgba[i];return sum/(k.width*k.height)})()
const wood:Record<string,number>={olympic:.88,taiga:.67,danum:.51,patagonia:.57,bog:.18}
const forestCover:Record<string,number>={olympic:1,taiga:1,danum:1,patagonia:.95,mangrove:.55}
const turfCover:Record<string,number>={meadow:1,upo:.96,rainier:.90,saltmarsh:.72,bog:.65}
const plainCover:Record<string,number>={satara:.92,fynbos:.94}
const bedrock:Record<string,number>={karst:.88,lava:.88,rocky:.82,kelp:.77,svalbard:.56,rainier:.32,mojave:.30,fynbos:.28,deep:.25}
const fine:Record<string,number>={mangrove:.84,bog:.74,upo:.70,saltmarsh:.82,foredune:.75,seagrass:.65,saltflat:.76}

export type GroundCoverSample={grove:number;glade:number;trail:number;mosaic:number;mosaicKind:number}
const coverFields=new Map<string,(x:number,y:number,out?:GroundCoverSample)=>GroundCoverSample>()

/**
 * 세계 좌표 기준 큰 스케일(화면 1/4~1/3, ~118px) 수관·덤불 군락(grove)과 양지 빈터(glade),
 * 드문 자연 색 모자이크(꽃밭·붉은 이끼·황금 풀) 및 좁은 흙길 틈(trail)을 지면과 식생이 공유한다.
 */
export function sharedGroundCover(worldWidth:number,seed:number){
  const key=worldWidth+'/'+seed
  let field=coverFields.get(key)
  if(!field){
    if(coverFields.size>=8)coverFields.delete(coverFields.keys().next().value!)
    const warpX=noiseGrid(worldWidth,52,seed+2111,1.12)
    const edge=noiseGrid(worldWidth,42,seed+2143,1.15)
    const macro=noiseGrid(worldWidth,98,seed+2129,1.20)
    const mosaicN=noiseGrid(worldWidth,136,seed+2161,1.16)
    const species=noiseGrid(worldWidth,224,seed+2179,1.10)
    const scratch:GroundCoverSample={grove:0,glade:1,trail:0,mosaic:0,mosaicKind:0}
    field=(x:number,y:number,out:GroundCoverSample=scratch)=>{
      const w0=warpX(x,y)-.5,e0=edge(x,y)
      const wx=mod(x+26*w0,worldWidth),wy=y+20*(e0-.5)
      const m0=macro(wx,wy)
      const raw=.72*m0+.28*e0
      const grove=rise(raw,.36,.68)
      const mos=mosaicN(wx,wy)
      // 접힌 능선으로 아주 드물고 가느다란 맨땅 틈(짐승길·마른 실개울)만 남긴다.
      const ribbon=1-Math.abs(2*mos-1)
      out.grove=grove
      out.glade=1-grove
      out.trail=rise(ribbon,.93,.988)*rise(e0,.38,.80)
      out.mosaic=rise(.74*mos+.26*edge(mod(wx+31,worldWidth),wy-19),.56,.74)
      out.mosaicKind=species(x,y)
      return out
    }
    coverFields.set(key,field)
  }
  return field
}
// 자갈 원화의 명암·법선에 서늘한 광물색과 드문 이끼·지의류 반점을 입힌다.
const polarGravel=['gravel-0','gravel-1'].map(key=>{
  const source=surfaces[key],rgba=new Uint8Array(source.rgba.length)
  for(let i=0;i<rgba.length;i+=3){
    const r=source.rgba[i],g=source.rgba[i+1],b=source.rgba[i+2],l=(r+2*g+b)/4
    const lichen=rise(g-b,10,23)*(1-rise(l,112,159)),frost=rise(l,133,175)
    const gray=37+.69*l
    rgba[i]=Math.round(gray-9*lichen+17*frost)
    rgba[i+1]=Math.round(gray+3+6*lichen+21*frost)
    rgba[i+2]=Math.round(gray+8-23*lichen+23*frost)
  }
  // samplePaint는 반사 반복 표본(repeat)을 읽으므로 변색한 색으로 다시 만든다.
  const width=source.width,height=source.height,repeat=new Float32Array(4*width*height*5)
  for(let v=0,i=0;v<2*height;v++)for(let u=0;u<2*width;u++,i+=5){
    const a=u>=width,b=v>=height,k=(b?2*height-1-v:v)*width+(a?2*width-1-u:u)
    repeat[i]=rgba[3*k];repeat[i+1]=rgba[3*k+1];repeat[i+2]=rgba[3*k+2]
    repeat[i+3]=source.nx[k]*(a?-1:1);repeat[i+4]=source.ny[k]*(b?-1:1)
  }
  return {...source,rgba,repeat}
})
const stoneTypes:Record<string,readonly [number,number,number]>={
  '화강암':[144,141,124],'현무암':[97,97,94],'석회암':[170,166,141],
  '대리암':[189,181,168],'사암':[170,135,102],'이암':[129,117,101],'편마암':[144,136,132],
}

// 등록색은 바닥의 고유색이다. 실제 수면·태양·수관 그림자는 별도 패스로 합성한다.
function material(env:string) {
  if(env==='meadow')return surfaces.rainier
  if(env==='inlandsand')return surfaces.foredune
  if(env==='rocky')return surfaces.patagonia
  if(env==='kelp')return surfaces['gravel-0']
  if(env==='snow')return surfaces.svalbard
  if(env==='deep')return surfaces.silt
  return surfaces[env]??surfaces.olympic
}
type Paint={r:number;g:number;b:number;nx:number;ny:number}
function clear(p:Paint){ p.r=p.g=p.b=p.nx=p.ny=0 }
// 표본 네 변을 반사 연결하고 화소 단위로 읽는다.
function samplePaint(p:Paint, s:Sample, x:number, y:number, weight:number){
  if(weight<=0)return
  const width=2*s.width,height=2*s.height
  const px=Math.floor(x)%width,py=Math.floor(y)%height
  const u=px<0?px+width:px,v=py<0?py+height:py
  const i=(v*width+u)*5,r=s.repeat
  p.r+=r[i]*weight;p.g+=r[i+1]*weight;p.b+=r[i+2]*weight
  p.nx+=r[i+3]*weight;p.ny+=r[i+4]*weight
}
function texLongitude(world:number,width:number) {
  // 32px 자갈과 63px 이끼 등 폭이 다른 표본을 경도 경계에서도 연속으로 읽는다.
  return Math.max(1,Math.round(world/(width*2)))*width*2/world
}
const rockFallback:readonly [number,number,number]=[147,137,117]
// 여울 원화의 숲 바닥과 잘린 둑 팔레트. 수관 아래 서늘한 청녹 그늘에서 햇빛 든 밝은 연두·쑥빛 빈터까지 단계로 끊는다.
const forestCarpet:readonly (readonly [number,number,number])[]=[
  [34,52,50],[44,64,57],[57,78,64],[72,94,71],[90,111,80],[111,130,90],[134,150,101],[157,170,114],[179,189,129]
]
// 초지·물가 풀 카펫 팔레트. 덤불 아래 짙은 올리브청녹에서 햇빛 웅덩이의 따뜻한 연두·쑥빛까지.
const grassCarpet:readonly (readonly [number,number,number])[]=[
  [42,60,50],[54,74,56],[68,90,63],[85,107,71],[104,125,79],[125,144,90],[146,162,101],[166,179,113],[185,194,128]
]
// 드문 자연 모자이크 팔레트: 습지 붉은 물이끼, 따뜻한 황금·적갈 풀 군락, 숲가 낙엽, 야생화 군락.
const redSphagnum:readonly (readonly [number,number,number])[]=[[116,62,48],[138,74,52],[158,88,58],[174,104,66]]
const goldenGrass:readonly (readonly [number,number,number])[]=[[132,126,70],[150,143,78],[168,159,88],[184,174,98]]
const russetGrass:readonly (readonly [number,number,number])[]=[[124,88,58],[144,104,64],[162,118,72],[176,132,80]]
const leafLitter:readonly (readonly [number,number,number])[]=[[70,58,45],[92,72,49],[114,86,54],[134,100,60]]
const flowerSpecies:readonly (readonly [number,number,number])[]=[
  [218,194,84], // 노란 미나리아재비·민들레 군락
  [226,226,204], // 흰 토끼풀·데이지 군락
  [168,180,214], // 연하늘·보라 들꽃 군락
  [206,136,120], // 분홍·적갈 헤더 군락
]
// 계절 카펫 팔레트(그늘 → 양지 4단). 가을·겨울 활엽 낙엽층, 마른 풀, 건기 황토 풀, 봄 새 풀.
const fallenLeaves:readonly (readonly [number,number,number])[]=[[72,50,36],[104,68,42],[140,92,50],[170,120,64]]
const dormantGrass:readonly (readonly [number,number,number])[]=[[82,74,54],[112,100,68],[146,130,86],[176,160,108]]
const dryGrass:readonly (readonly [number,number,number])[]=[[96,80,50],[132,108,62],[166,138,78],[192,166,100]]
const freshGrass:readonly (readonly [number,number,number])[]=[[58,88,48],[86,122,56],[120,158,66],[156,190,90]]
const cutSoil=[[92,85,84],[109,96,91],[135,113,100],[162,137,114]]
// 비침수 습지의 젖은 골 바닥(고인 물기가 남은 이탄 → 물이끼)과 마른 둔덕의 흙.
// 원화 숲바닥의 어두운 유기질 명도대에서 몇 단계로 끊어 픽셀 덩어리가 남게 한다.
const hollowFloor=[[44,50,39],[53,60,44],[62,70,48],[72,81,53],[84,92,58],[97,104,64],[112,116,72]]
const hummockSoil=[[132,121,92],[145,134,101],[157,146,109],[168,156,117]]

function materialWeights(blend:FieldBiome['biomeBlend'],scales:Map<Sample,number>){
  let moss=0,cliff=0,silt=0,snow=0,salt=0,karst=0,lava=0
  let forestW=0,turfW=0,plainW=0,bogW=0,fynbosW=0
  const layers=[]
  for(const {env,weight:t} of blend){
    moss+=(wood[env]??0)*t;cliff+=(bedrock[env]??0)*t;silt+=(fine[env]??0)*t
    forestW+=(forestCover[env]??0)*t;turfW+=(turfCover[env]??0)*t;plainW+=(plainCover[env]??0)*t
    if(env==='bog')bogW+=t
    if(env==='fynbos')fynbosW+=t
    if(env==='snow')snow+=t
    if(env==='saltflat')salt+=t
    if(env==='karst')karst+=t
    if(env==='lava')lava+=t
    const sample=material(env)
    const polar=env==='polarbare',warp=env==='svalbard'||env==='rocky'||env==='mojave'
    const rotated=env==='karst'||env==='saltflat'||env==='lava'
    layers.push({sample,polar,warp,rotated,scale:scales.get(sample)??1,weight:t})
  }
  return {moss,cliff,silt,snow,salt,karst,lava,forestW,turfW,plainW,bogW,fynbosW,layers}
}

// 세계 격자의 세 꼭짓점에서 서로 다른 방향과 오프셋으로 표본을 읽고 겹치는 가장자리를 섞는다.
// 원본을 일정한 배율로 읽으므로 회전과 혼합 사이에서도 돌알 크기가 유지된다.
function stonePatches(site:FieldSite) {
  const cols=Math.max(1,Math.round(site.worldWidth/42)), cw=site.worldWidth/cols, ch=37
  type Orientation={a:number;b:number;u:number;v:number}
  const cache=new Map<number,Orientation>()
  const orient=(cx:number,cy:number)=>{
    const col=mod(cx,cols), key=cy*cols+col
    let o=cache.get(key)
    if(!o){
      const angle=Math.floor(random(col,cy,site.seed+863)*8)*Math.PI/4
      o={a:Math.cos(angle),b:Math.sin(angle),u:random(col,cy,site.seed+889)*127,v:random(col,cy,site.seed+997)*113}
      cache.set(key,o)
    }
    return o
  }
  return (p:Paint,sample:Sample,x:number,y:number,weight:number,alternate?:Sample)=>{
    const cx=Math.floor(x/cw),cy=Math.floor(y/ch),fx=x/cw-cx,fy=y/ch-cy
    const upper=fx+fy>1, t0=upper?fx+fy-1:1-fx-fy, t1=upper?1-fy:fx, t2=upper?1-fx:fy
    const w0=t0*t0*t0,w1=t1*t1*t1,w2=t2*t2*t2, factor=weight/(w0+w1+w2)
    const vertex=(vx:number,vy:number,f:number)=>{
      if(f<.0001)return
      const o=orient(vx,vy),dx=x-vx*cw,dy=y-vy*ch
      const s=alternate&&o.u%2<1?alternate:sample
      const u=mod(Math.floor(dx*o.a+dy*o.b+o.u),2*s.width)
      const v=mod(Math.floor(-dx*o.b+dy*o.a+o.v),2*s.height)
      const flipU=u>=s.width,flipV=v>=s.height
      const i=(flipV?2*s.height-1-v:v)*s.width+(flipU?2*s.width-1-u:u)
      const nx=s.nx[i]*(flipU?-1:1),ny=s.ny[i]*(flipV?-1:1)
      p.r+=s.rgba[i*3]*f;p.g+=s.rgba[i*3+1]*f;p.b+=s.rgba[i*3+2]*f
      p.nx+=(nx*o.a+ny*o.b)*f;p.ny+=(-nx*o.b+ny*o.a)*f
    }
    vertex(cx+Number(upper),cy+Number(upper),w0*factor)
    vertex(cx+1,cy,w1*factor);vertex(cx,cy+1,w2*factor)
  }
}

// 화면 주변까지 같은 세계 지점을 읽어 경계까지의 거리를 만든다. 지면 쪽 얕은 자갈턱에도 사용한다.
function shoreField(site:FieldSite,w:number,h:number) {
  const bed=(site.sample as GroundSampler).bedSample
  const step=4, cols=Math.max(1,Math.round(site.worldWidth/step)), dx=site.worldWidth/cols, margin=9
  const left=Math.floor(site.originX/dx)-margin, top=Math.floor(site.originY/step)-margin
  const sw=Math.ceil(w/dx)+2*margin+3, sh=Math.ceil(h/step)+2*margin+3
  const water=new Uint8Array(sw*sh), dist=new Float32Array(sw*sh), elev=new Float32Array(sw*sh)
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
    const i=y*sw+x,gx=site.wrapX(Math.round((left+x)*dx)),gy=Math.round((top+y)*step)
    if(bed){
      const b=bed(gx,gy)
      water[i]=Number(b.depth>.002);elev[i]=b.elevation
    }else{
      const b=site.sample(gx,gy)
      water[i]=Number(bedDepth(b)>.002);elev[i]=b.elevation
    }
  }
  dist.fill(9)
  for(let y=1;y<sh-1;y++)for(let x=1;x<sw-1;x++){
    const i=y*sw+x
    if(water[i]!==water[i-1]||water[i]!==water[i+1]||water[i]!==water[i-sw]||water[i]!==water[i+sw]) dist[i]=.5
  }
  for(let y=1;y<sh-1;y++)for(let x=1;x<sw-1;x++){
    const i=y*sw+x
    dist[i]=Math.min(dist[i],dist[i-1]+1,dist[i-sw]+1,dist[i-sw-1]+1.414,dist[i-sw+1]+1.414)
  }
  for(let y=sh-2;y>=1;y--)for(let x=sw-2;x>=1;x--){
    const i=y*sw+x
    dist[i]=Math.min(dist[i],dist[i+1]+1,dist[i+sw]+1,dist[i+sw+1]+1.414,dist[i+sw-1]+1.414)
  }
  let observed:SlopeGrid|undefined,thickness:Float32Array|undefined
  return {sw,dx,step,left,top,dist,elev,
    /** 육지 칸에서 반경 6칸(≈24 px) 안의 최대 물가 거리. 좁은 하중도·둑은 작고 넓은 땅은 크다. */
    landThickness:()=>thickness??=landThicknessGrid(water,dist,sw,sh),
    /**
     * 관측 모드의 사면·오목 판정용 고도와 격자점 기울기. 16 px 노드의 겹선형 고도는 노드 경계마다 기울기가 꺾이고,
     * 칸 사이 차분은 4 px 칸 안에서 일정해 사각 블록 법선(직사광에서 가로 띠)이 된다. 부드럽게 한 고도에서 중앙 차분을
     * 격자점에 두어 두 방향으로 이어 붙인다.
     */
    observed:()=>observed??=smoothSlopes(elev,sw,Math.round(elev.length/sw))}
}
/** 땅의 반폭 대용값: 물이 아닌 칸의 물가 거리를 상자 모양(반경 6칸)으로 최대 평활한다. */
export function landThicknessGrid(water:Uint8Array,dist:Float32Array,sw:number,sh:number){
  const radius=6,land=new Float32Array(dist.length),across=new Float32Array(dist.length),result=new Float32Array(dist.length)
  for(let i=0;i<land.length;i++)land[i]=water[i]?0:dist[i]
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
    let best=0
    for(let k=Math.max(0,x-radius);k<=Math.min(sw-1,x+radius);k++)best=Math.max(best,land[y*sw+k])
    across[y*sw+x]=best
  }
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
    let best=0
    for(let k=Math.max(0,y-radius);k<=Math.min(sh-1,y+radius);k++)best=Math.max(best,across[k*sw+x])
    result[y*sw+x]=best
  }
  return result
}
type SlopeGrid={elev:Float32Array;gx:Float32Array;gy:Float32Array}
function smoothSlopes(source:Float32Array,sw:number,sh:number):SlopeGrid{
  const elev=smoothElevation(source,sw,sh),gx=new Float32Array(elev.length),gy=new Float32Array(elev.length)
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
    const i=y*sw+x
    gx[i]=(elev[y*sw+Math.min(sw-1,x+1)]-elev[y*sw+Math.max(0,x-1)])/2
    gy[i]=(elev[Math.min(sh-1,y+1)*sw+x]-elev[Math.max(0,y-1)*sw+x])/2
  }
  return {elev,gx,gy}
}
/** 4칸(≈16 px, 노드 간격) 상자 평균을 반 칸씩 엇갈려 두 번 적용해 기울기가 노드 경계에서 이어지게 한다. */
function smoothElevation(source:Float32Array,sw:number,sh:number){
  const width=4
  const box=(src:Float32Array,dst:Float32Array,horizontal:boolean,first:number)=>{
    for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
      let sum=0
      for(let k=first;k<first+width;k++){
        const xx=horizontal?Math.max(0,Math.min(sw-1,x+k)):x,yy=horizontal?y:Math.max(0,Math.min(sh-1,y+k))
        sum+=src[yy*sw+xx]
      }
      dst[y*sw+x]=sum/width
    }
  }
  const a=new Float32Array(source.length),b=new Float32Array(source.length)
  box(source,a,true,-1);box(a,b,false,-1)
  box(b,a,true,-2);box(a,b,false,-2)
  return b
}

function weatherLayer(n:number){
  return {snow:new Float32Array(n),stage:new Float32Array(n),tone:new Uint8Array(n),wet:new Float32Array(n)}
}
/** 바람그늘과 오목한 곳에 눈을 모으고, 얇은 눈 사이로 풀끝과 흙알을 드러낸다. */
function observedSnow(b:Pick<FieldBiome,'windEast'|'windNorth'|'snowMm'>,cover:number,drift:number,scour:number,hollow:number,
  topoX:number,topoY:number,canopy:number,rock:number,shoreDistance:number){
  const tilt=Math.hypot(topoX,topoY),grade=tilt/.19
  const windEast=b.windEast??0,windNorth=b.windNorth??0,wind=Math.hypot(windEast,windNorth)
  // 법선이 바람이 불어 가는 쪽을 향하면 바람그늘이다.
  const lee=wind>.5&&tilt>.004?rise(grade,.05,.60)*(topoX*windEast+topoY*windNorth)/(wind*tilt):0
  const steep=rise(grade,.35,1.1),intercepted=canopy*rise(scour,.43,.80)
  const local=cover+Math.min(1,2*cover)*(.82*drift+.16*lee+.10*hollow-.24*steep-.26*intercepted-.09*rock)
  const hold=1+.48*drift+.25*lee+.19*hollow-.45*steep-.40*intercepted-.22*rock
  const stage=rise((b.snowMm??0)*Math.max(0,hold),4,22)
  const exposed=rise(scour,.44,.83)
  const alpha=rise(local,.12,.51)*(1-(1-stage)*.69*exposed)*rise(shoreDistance,1.5,7)
  return {alpha,stage}
}
/** 돌 윗면에 눈을 얹고, 비 온 날의 마른 흙·돌을 어둡고 매끈하게 적신다. 물속 픽셀은 바꾸지 않는다. */
function weatherGround(g:FieldGround,weather:ReturnType<typeof weatherLayer>,n:number){
  for(let i=0;i<n;i++){
    if(g.depth[i]>0)continue
    const k=4*i,snow=weather.snow[i],stage=weather.stage[i]
    if(snow>0&&g.rock[i]>=.74){
      // 평평한 윗면부터 덮이고 두꺼운 눈에서는 작은 돌의 옆면까지 묻힌다.
      const top=1-rise(Math.hypot(g.normalX[i],g.normalY[i]),.18,.55)
      const cap=snow*(.35+.55*top)*stage,tone=weather.tone[i]
      g.rgb[k]=mix(g.rgb[k],198+tone,cap);g.rgb[k+1]=mix(g.rgb[k+1],203+tone,cap);g.rgb[k+2]=mix(g.rgb[k+2],199+tone,cap)
      g.normalX[i]*=1-.6*cap;g.normalY[i]*=1-.6*cap
      g.rock[i]*=1-.8*cap
      g.roughness[i]=mix(g.roughness[i],.78,cap);g.reflectance[i]=mix(g.reflectance[i],.063,cap)
      weather.snow[i]=cap
    }
    const wet=weather.wet[i]
    if(wet>0){
      const dark=wet*(.17+.08*g.soil[i])
      g.rgb[k]*=1-dark;g.rgb[k+1]*=1-dark;g.rgb[k+2]*=1-.9*dark
      g.wetness[i]=Math.max(g.wetness[i],.73*wet)
    }
  }
}

export function makeFieldGround(site:FieldSite,w:number,h:number): FieldGround {
  const seed=site.seed, world=site.worldWidth, n=w*h, field=()=>new Float32Array(n)
  const result:FieldGround={rgb:new Uint8ClampedArray(n*4),depth:field(),soil:field(),rock:field(),
    roughness:field(),reflectance:field(),wetness:field(),turbidity:field(),
    flowX:field(),flowY:field(),normalX:field(),normalY:field(),wakeWeight:field(),wakePhase:field(),wakeSources:new Map()}
  const shore=shoreField(site,w,h), stonePatch=stonePatches(site), outcrops=outcropField(site)
  outcrops?.prime(shore.left,shore.top,shore.sw,Math.round(shore.elev.length/shore.sw),shore.step,shore.elev)
  let riverApron:ReturnType<typeof riverApronField>|undefined,thickness:Float32Array|undefined
  // 관측 프레임이 있을 때만 만든다. 수동 비교 화면의 지면 값은 그대로다.
  let weather:ReturnType<typeof weatherLayer>|undefined
  const materialEast=noiseGrid(world,181,seed+797,1.37), materialSouth=noiseGrid(world,147,seed+809,1.12)
  let polarDrift:ReturnType<typeof noiseGrid>|undefined
  let snowDrift:ReturnType<typeof noiseGrid>|undefined,snowScour:ReturnType<typeof noiseGrid>|undefined
  const textureScale=new Map([...Object.values(surfaces),...polarGravel].map(s=>[s,texLongitude(world,s.width)]))
  const materialMixes=new Map<FieldBiome['biomeBlend'],ReturnType<typeof materialWeights>>()
  const singleMaterials=new Map<string,FieldBiome['biomeBlend']>()
  let lastBlend:FieldBiome['biomeBlend']|undefined,lastWeights:ReturnType<typeof materialWeights>|undefined
  const paint:Paint={r:0,g:0,b:0,nx:0,ny:0},rockPaint:Paint={r:0,g:0,b:0,nx:0,ny:0},mirePaint:Paint={r:0,g:0,b:0,nx:0,ny:0}
  const mireAt=sharedMire(world,seed)
  const mossTex=surfaces.moss,rainierTex=surfaces.rainier
  const mossW=2*mossTex.width,mossH=2*mossTex.height,mossRep=mossTex.repeat
  const rainW=2*rainierTex.width,rainH=2*rainierTex.height,rainRep=rainierTex.repeat
  const mossScale=textureScale.get(mossTex)??1,rainierScale=textureScale.get(rainierTex)??1
  // 큰 명암·모자이크 장은 shore와 동일한 세계 정렬 4px 격자에서 지연 계산해 타일 이음매와 속도를 모두 지킨다.
  let coverGrid:{grove:Float32Array;trail:Float32Array;mosaic:Float32Array;kind:Float32Array}|undefined
  const ensureCoverGrid=()=>{
    if(coverGrid)return coverGrid
    const sh=Math.round(shore.elev.length/shore.sw),len=shore.sw*sh
    const grove=new Float32Array(len),trail=new Float32Array(len),mosaic=new Float32Array(len),kind=new Float32Array(len)
    const coverAt=sharedGroundCover(world,seed),cell:GroundCoverSample={grove:0,glade:1,trail:0,mosaic:0,mosaicKind:0}
    for(let gy=0;gy<sh;gy++){
      const wy=Math.round((shore.top+gy)*shore.step)
      for(let gx=0;gx<shore.sw;gx++){
        const idx=gy*shore.sw+gx,wx=site.wrapX(Math.round((shore.left+gx)*shore.dx))
        coverAt(wx,wy,cell)
        grove[idx]=cell.grove;trail[idx]=cell.trail;mosaic[idx]=cell.mosaic;kind[idx]=cell.mosaicKind
      }
    }
    return coverGrid={grove,trail,mosaic,kind}
  }
  // 계절 낙엽층·마른 풀 비중은 세계 정렬 16 px 격자에서 한 번 읽고 보간한다. 계절 입력이 없거나 하지 무렵이면 건너뛴다.
  type SeasonGrid={x0:number;y0:number;cols:number;active:boolean;litter:Float32Array;straw:Float32Array;dry:Float32Array;flush:Float32Array;broadleaf:Float32Array}
  let seasonGrid:SeasonGrid|undefined
  const ensureSeasonGrid=():SeasonGrid=>{
    if(seasonGrid)return seasonGrid
    const x0=Math.floor(site.originX/16),y0=Math.floor(site.originY/16)
    const cols=Math.floor((site.originX+w-1)/16)-x0+2,rows=Math.floor((site.originY+h-1)/16)-y0+2,len=cols*rows
    const litter=new Float32Array(len),straw=new Float32Array(len),dry=new Float32Array(len),flush=new Float32Array(len),broadleaf=new Float32Array(len)
    let active=false
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      const idx=j*cols+i,wx=site.wrapX((x0+i)*16),wy=Math.min(site.worldHeight-1,Math.max(0,(y0+j)*16))
      const g=groundSeason(site.seasonAt!(wx,wy))
      if(g.litter+g.straw+g.dry+g.flush<=0)continue
      active=true
      const b=site.sample(wx,wy)
      let share=0,weight=0
      for(const e of b.biomeBlend){share+=deciduousShare(e.env,b.site)*e.weight;weight+=e.weight}
      litter[idx]=g.litter;straw[idx]=g.straw;dry[idx]=g.dry;flush[idx]=g.flush;broadleaf[idx]=weight>0?share/weight:0
    }
    return seasonGrid={x0,y0,cols,active,litter,straw,dry,flush,broadleaf}
  }
  const seedX=random(14,3,seed)*191, seedY=random(13,7,seed)*149
  const {sw,dist,elev}=shore
  let observedSlopes:SlopeGrid|undefined
  // 지면은 수심·물 종류를 FieldBiome에서 읽는다. 기후의 domain과 depthM은 참조하지 않는다.
  const sample=(site.sample as GroundSampler).surfaceSample??site.sample
  const wrappedX=new Float64Array(w),shoreX=new Int32Array(w),shoreFracX=new Float64Array(w)
  for(let px=0;px<w;px++){
    const wx=site.originX+px,ux=wx/shore.dx-shore.left,gx=Math.floor(ux)
    wrappedX[px]=site.wrapX(wx);shoreX[px]=gx;shoreFracX[px]=ux-gx
  }
  const broad=noiseRows(wrappedX,world,91,seed+613),bend=noiseRows(wrappedX,world,43,seed+733,1.16)
  const grain=noiseRows(wrappedX,world,17,seed+739,1.40),detail=noiseRows(wrappedX,world,6,seed+751,1.2)
  let x=0,warpX=0,warpY=0
  // 표본을 회전하지 않고 세계 좌표에서 연속인 두 위상을 섞는다.
  // 완만한 좌표 변화에 작은 굴곡을 더해 돌알의 크기와 픽셀 모서리를 살린다.
  let east=0,south=0,phase=-1
  const warpPhase=(turn:number,patch:number)=>{
    east=104*(materialEast(x,y)-.5)
    south=93*(materialSouth(x,y)-.5)
    phase=.17+.66*rise(.67*turn+.33*patch,.24,.76)
  }
  const art=(sample:Sample, frac:number, offset=0)=>{
    if(frac<=0)return
    samplePaint(paint,sample,x*(textureScale.get(sample)??1)+warpX+offset,warpY+offset*.67,frac)
  }
  let y=site.originY,shoreRow=0,fy=0
  let masses=broad(y),turns=bend(y),patches=grain(y),fleckRow=detail(y)
  for(let py=0;py<h;py++)for(let px=0;px<w;px++){
    if(px===0){
      y=site.originY+py
      const uy=y/shore.step-shore.top,gy=Math.floor(uy)
      shoreRow=gy*sw;fy=uy-gy
      masses=broad(y);turns=bend(y);patches=grain(y);fleckRow=detail(y)
    }
    x=wrappedX[px]
    const i=py*w+px, b=sample(x,y), s=b.site
    const d=unit(bedDepth(b)),gi=shoreX[px]+shoreRow,fx=shoreFracX[px]
    // 가장 넓은 자갈 띠와 바깥 전이 2px까지 측정한다.
    const section:ApronBank|undefined=b.riverBank,shelf=section?.shelf?.cover??0
    const dryField=section?.normalDepth===0?(riverApron??=riverApronField(site,w,h,maxDryApronPx+2,2)):undefined
    const shoreDistance=4*mix(mix(dist[gi],dist[gi+1],fx),mix(dist[gi+sw],dist[gi+sw+1],fx),fy)
    const bankDistance=dryField?dryField.distance[i]:shoreDistance
    const mass=masses[px],turn=turns[px],patch=patches[px],flecks=fleckRow[px]
    // 좁은 땅(하중도·폭 좁은 둑): 양쪽 물가의 같은 폭 자갈 띠와 짙은 카펫이 평행한 세 줄 '트랙'이 되지 않게,
    // 땅 폭에 비례해 자갈 띠를 좁히고 따라가며 폭을 흔들며, 카펫은 가운데에서 성기게 한다.
    let narrow=0
    if(dryField){
      thickness??=shore.landThickness()
      const thick=4*mix(mix(thickness[gi],thickness[gi+1],fx),mix(thickness[gi+sw],thickness[gi+sw+1],fx),fy)
      narrow=1-rise(thick,9,24)
    }
    let dryApron:number|undefined
    if(dryField){
      const gap=dryField.gap[i]
      if(gap>=1.9)dryApron=0
      else{
        // 인접 선분의 띠 폭을 물가를 따라 느리게 바꾸고(평균은 유지) 안쪽 가장자리를 자갈알 크기로 거칠게 끊는다.
        const width=Math.max(0,dryField.distance[i]-gap)
        const scale=(.38+1.25*mix(mass,turn,.4))*(1-.58*narrow)
        const ragged=(patch-.5)*4.4+(flecks-.5)*2.4+(random(x,y,seed+5003)-.5)*2
        dryApron=1-rise(gap+width*(1-scale)+ragged,-2,2)
      }
    }
    const apron=1-rise(bankDistance,2,14+17*mass), bed=rise(d,0,.12)
    const deposit=rise(.57*mass+.29*turn+.14*patch,.33,.67)
    const bank=dryApron??(section?mix(unit(bed+section.gravel*(.51+.49*deposit)),1,shelf):unit(apron*(.56+.44*deposit)+bed))
    warpX=seedX+18*turn+8*patch+2.4*flecks;warpY=y+seedY+12*mass+8*turn+3*flecks
    let blend=b.biomeBlend
    if(!blend?.length){
      blend=singleMaterials.get(b.env)??[{env:b.env,weight:1}]
      singleMaterials.set(b.env,blend)
    }
    if(blend!==lastBlend){
      lastWeights=materialMixes.get(blend)
      if(!lastWeights){lastWeights=materialWeights(blend,textureScale);materialMixes.set(blend,lastWeights)}
      lastBlend=blend
    }
    const {moss,cliff,silt,snow,salt,karst,lava,forestW,turfW,plainW,bogW,fynbosW,layers}=lastWeights!
    const bedShare=dryApron??mix(unit(bank*(.83+.17*apron)),1,shelf)
    const transition=bedShare<1?fieldEcotone(site,b,x,y):undefined
    const transitionShare=(1-bedShare)*(transition?.weight??0)*.70
    const landShare=1-bedShare-transitionShare
    const mossCover=rise(.60*mass+.25*turn+.15*patch+.20*(s.moisture-.5)-.17*s.exposure,.34,.65)
    const mossShare=landShare*moss*(.27+.72*mossCover)
    const envShare=landShare-mossShare
    clear(paint)
    const dryInterior=!section&&b.depth===0&&landShare>0
    phase=-1
    for(const e of layers){
      const {sample,scale}=e,weight=e.weight*envShare
      if(weight<=0)continue
      if(e.polar){
        // 회전 블록(stonePatch)은 거울 반복과 겹쳐 X자 무늬를 만든다. 다른 건조 재질과 같이
        // 회전 없이 연속 좌표 워프로 읽고, 서로 다른 두 자갈 표본(위상)을 부드럽게 섞는다.
        if(phase<0)warpPhase(turn,patch)
        // 32 px 자갈은 변형이 크면 사선으로 늘어나므로 워프 진폭을 낮춘다(두 위상의 오프셋이 거울 주기를 깬다).
        const [first,second]=polarGravel,u=x*(textureScale.get(first)??1)+seedX,v=y+seedY,e0=.65*east,s0=.65*south
        samplePaint(paint,first,u+e0+5*turn+2*patch,v+s0+5*mass+3*patch,weight*(1-phase))
        samplePaint(paint,second,u+second.width*.68-.88*e0+4*mass+3*patch,
          v+second.height*.91-.88*s0+5*turn+2*flecks,weight*phase)
        continue
      }
      if(dryInterior&&e.warp){
        if(b.env==='polarbare'||b.env==='snow'){
          stonePatch(paint,sample,x,y,weight)
          continue
        }
        if(phase<0)warpPhase(turn,patch)
        const u=x*scale+seedX,v=y+seedY
        samplePaint(paint,sample,u+east+8*turn+3*patch,v+south+8*mass+4*patch,weight*(1-phase))
        samplePaint(paint,sample,u+sample.width*.68-.88*east+6*mass+4*patch,
          v+sample.height*.91-.88*south+7*turn+3*flecks,weight*phase)
      }else if(e.rotated)stonePatch(paint,sample,x,y,weight)
      else samplePaint(paint,sample,x*scale+warpX+0,warpY+0,weight)
    }
    if(transition&&transitionShare>0){
      const trees=transition.woodland*transitionShare,open=transitionShare-trees
      if(transition.kind==='alpine'){
        const moss=rise(patch,.2,.77)
        art(surfaces.loam,trees*(1-moss),37);art(surfaces.moss,trees*moss,3)
        art(surfaces.rainier,open,0)
      }else{
        art(surfaces.mangrove,trees,0)
        art(surfaces.upo,open,0)
      }
    }
    art(surfaces.moss,mossShare*mossCover,3)
    art(surfaces.loam,mossShare*(1-mossCover),37)
    const gravel=unit(.24+.46*s.gravel+.13*s.fracture+.43*(patch-.39)+.25*(1-d*(1-shelf))*apron-.48*silt)
    const alluvial=dryApron===undefined?bedShare*(1-.72*silt*(1-shelf)):bedShare
    const bars=deposit*(.40+.54*(section?.gravel??1))
    art(surfaces.silt,bedShare-alluvial,19)
    art(surfaces.gravelbar,alluvial*bars,5)
    art(surfaces[turn>.50?'gravel-0':'gravel-1'],alluvial*(1-bars)*gravel,17)
    art(surfaces[mass>.5?'sand-0':'sand-1'],alluvial*(1-bars)*(1-gravel),71)
    const exposure=unit(.59*s.exposure+.22*s.rockBed+.61*cliff+.25*karst-.28*silt+
      (turn-.50)*.8+(patch-.48)*.30-.29*bank)
    const materialRock=rise(exposure,.36,.86)
    let r=paint.r,g=paint.g,blue=paint.b
    const forest=landShare*unit(moss*1.8)*(.65+.25*mossCover)*(1-.65*s.lava)
    // 습지 미세지형은 여기서 한 번만 계산해 카펫과 습지 골 패스가 공유한다.
    const mire=mireAt(x,y,b)
    // 큰 명암 덩어리(수관·덤불 그늘 vs 양지 빈터)와 풀·이끼 카펫 피복.
    // 사막·툰드라·극지·고산 암반·자갈 띠는 제외하고 숲·초지·물가의 맨땅을 카펫으로 덮는다.
    const warmEnough=rise(s.warmC,4.5,10.5)
    const forestPart=forestW*rise(s.moisture,.20,.44)*warmEnough
    const turfPart=turfW*rise(s.moisture,.16,.36)*warmEnough
    const plainPart=plainW*rise(s.moisture,.20,.42)*warmEnough
    const vegTotal=forestPart+turfPart+plainPart
    const rockOpen=1-rise(materialRock,.24,.64)
    const carpetBase=landShare*unit(vegTotal*1.12)*rockOpen*(1-.65*s.lava)*(1-snow)*(1-salt)*(1-.75*s.snow)
    let carpet=0
    if(carpetBase>.02){
      const cg0=ensureCoverGrid()
      const b00=(1-fx)*(1-fy),b10=fx*(1-fy),b01=(1-fx)*fy,b11=fx*fy
      const g0=gi,g1=gi+1,g2=gi+sw,g3=gi+sw+1
      const mcGrove=cg0.grove[g0]*b00+cg0.grove[g1]*b10+cg0.grove[g2]*b01+cg0.grove[g3]*b11
      const mcGlade=1-mcGrove
      const mcTrail=cg0.trail[g0]*b00+cg0.trail[g1]*b10+cg0.trail[g2]*b01+cg0.trail[g3]*b11
      const mcMosaic=cg0.mosaic[g0]*b00+cg0.mosaic[g1]*b10+cg0.mosaic[g2]*b01+cg0.mosaic[g3]*b11
      const mcKind=cg0.kind[g0]*b00+cg0.kind[g1]*b10+cg0.kind[g2]*b01+cg0.kind[g3]*b11
      // 원화 이끼·풀 표본에서 픽셀 덩어리와 풀결을 직접 읽어 노이즈 없이 픽셀 아트 결을 만든다.
      const mu=mod(Math.floor(x*mossScale+warpX+3),mossW),mv=mod(Math.floor(warpY+2),mossH),mi=(mv*mossW+mu)*5
      const mossClump=unit((mossRep[mi+1]-74)/90)
      let cnx=mossRep[mi+3],cny=mossRep[mi+4]
      const grassRatio=(turfPart+plainPart)/Math.max(.001,vegTotal)
      const plainRatio=plainPart/Math.max(.001,vegTotal)
      let clump=mossClump,tuftKick=0
      if(grassRatio>.15){
        const ru=mod(Math.floor(x*rainierScale+warpX*.6+19),rainW),rv=mod(Math.floor(y*1.28+seedY+7*turn+3*flecks),rainH),ri=(rv*rainW+ru)*5
        const tuft=unit((rainRep[ri+1]-80)/90)
        clump=mix(mossClump,.52*mossClump+.48*tuft,grassRatio)
        // 원화 풀잎의 밝은 끝·어두운 뿌리를 픽셀 단위 ±1 팔레트 단차로 살려 풀결 카펫을 만든다.
        tuftKick=(tuft>.66?1:tuft<.27?-1:0)*grassRatio
        cnx=mix(cnx,rainRep[ri+3],.45*grassRatio)
        cny=mix(cny,rainRep[ri+4],.45*grassRatio)
      }
      // 아주 드물고 가느다란 맨땅 틈과 암반 가장자리는 픽셀 덩어리로 또렷하게 끊어 번짐을 막는다.
      const dryBreak=mcTrail*(.22+.54*(1-rise(s.moisture,.30,.70)))*(1-.68*forestPart)
      // 좁은 땅은 카펫이 덩어리로 끊겨 관목·자갈·맨땅과 섞인다.
      const narrowBreak=narrow*(.18+.42*rise(patch+.6*(flecks-.5)+.35*(mass-.5),.34,.66))
      carpet=rise(carpetBase*(1-dryBreak)*(1-narrowBreak)+.16*(clump-.48),.14,.54)
      if(carpet>.01){
        // 습지 미세지형 위에서는 골·둔덕 명암을 보존하도록 큰 그늘 대비를 줄인다.
        const mireDamp=mire.share
        const grove=mcGrove*(1-.50*mireDamp)
        // 큰 명암 덩어리(화면 1/4~1/3) + 원화 덩어리 결(clump)을 9단계 픽셀 팔레트로 끊는다.
        const macroTone=unit(.06+.20*narrow+.64*(1-grove)+.36*(clump-.48)+.10*(patch-.5)+.06*(s.moisture-.5)-.08*dryBreak)
        const maxIdx=forestCarpet.length-1
        const stepIdx=Math.min(maxIdx,Math.max(0,Math.floor(macroTone*(maxIdx+1))+Math.round(tuftKick*.75)))
        const fC=forestCarpet[stepIdx],gC=grassCarpet[stepIdx]
        let cr=mix(fC[0],gC[0],grassRatio)
        let cg=mix(fC[1],gC[1],grassRatio)
        let cb=mix(fC[2],gC[2],grassRatio)
        // 따뜻한 초원·관목지(EI2 등)의 양지 빈터는 살짝 따뜻한 올리브·황쑥빛으로.
        if(plainRatio>.05){
          const warmSun=plainRatio*(1-grove)*(1-rise(s.moisture,.42,.80))
          cr+=6*warmSun;cg+=2*warmSun;cb-=5*warmSun
        }
        // 큰 규모 생태 색 변주 모자이크(드물게): 습지 붉은 물이끼, 꽃밭 군락, 황금·적갈 풀 군락, 숲가 낙엽.
        if(mcMosaic>.04){
          const bogMoss=unit(bogW+rise(s.ponding,.58,.86)*rise(s.moisture,.60,.82)*(1-rise(s.warmC,21,28)))*(1-rise(s.salineBasin,.2,.5))
          if(bogMoss>.22&&mcKind<.64){
            // 습지 둔덕 가장자리·물이끼 언덕의 붉은·구릿빛 물이끼 군락.
            const redW=mcMosaic*bogMoss*rise(clump,.24,.64)*(1-.45*mire.hollow)
            if(redW>.08){
              const rc=redSphagnum[Math.min(redSphagnum.length-1,Math.floor(unit(.22+.65*clump+.18*(1-grove))*redSphagnum.length))]
              const rw=rise(redW,.08,.48)*.82
              cr=mix(cr,rc[0],rw);cg=mix(cg,rc[1],rw);cb=mix(cb,rc[2],rw)
            }
          }else if(mcGlade>.36&&mcKind<.56&&s.moisture>.34&&s.warmC>8&&s.snow<.25&&mireDamp<.35){
            // 양지 빈터의 야생화 군락: 넓은 얼룩이 아니라 풀 카펫 사이에 1~2px 픽셀 꽃송이가 뭉쳐 핀다.
            const colony=mcMosaic*rise(mcGlade,.36,.70)*rise(clump,.28,.72)
            if(colony>.12){
              const cellX=Math.floor(x/2),cellY=Math.floor(y/2)
              const clusterHit=random(cellX,cellY,seed+4409)
              if(clusterHit<.34*colony){
                const petalHit=random(x,y,seed+4421)
                if(petalHit<.52){
                  // 한 군락은 한 종의 꽃색을 유지해 잡색 얼룩을 막는다.
                  const spIdx=fynbosW>.35?(mcKind<.28?3:0):s.elevationM>1100?(mcKind<.28?2:1):mcKind<.20?0:mcKind<.40?1:2
                  const fl=flowerSpecies[spIdx]
                  const dot=.55+.30*rise(colony,.15,.60)
                  cr=mix(cr,fl[0],dot);cg=mix(cg,fl[1],dot);cb=mix(cb,fl[2],dot)
                }
              }
            }
          }else if(mcGlade>.30&&mcKind>=.56&&grassRatio>.35&&s.warmC>14&&mireDamp<.3){
            // 따뜻한 초지·사바나·물가 둔덕의 황금·붉은 풀 군락: 초록 풀결 사이에 황금 풀줄기가 섞인다.
            const driftW=mcMosaic*rise(mcGlade,.30,.66)*grassRatio*rise(clump,.24,.72)
            if(driftW>.10){
              const pal=mcKind>.78?russetGrass:goldenGrass
              const gc=pal[Math.min(pal.length-1,Math.floor(unit(.15+.65*clump+.25*mcGlade)*pal.length))]
              const weave=.46+.30*(tuftKick>0?1:0)+.18*rise(clump,.42,.78)
              const dw=rise(driftW,.10,.54)*weave*.78
              cr=mix(cr,gc[0],dw);cg=mix(cg,gc[1],dw);cb=mix(cb,gc[2],dw)
            }
          }else if(forestPart>.35&&grove>.44&&mcKind>=.62&&mireDamp<.25){
            // 숲 가장자리 수관 아래의 따뜻한 낙엽·솔잎 카펫 뭉치.
            const litW=mcMosaic*rise(grove,.44,.78)*forestPart*rise(1-clump,.24,.66)
            if(litW>.08){
              const lc=leafLitter[Math.min(leafLitter.length-1,Math.floor(unit(.2+.6*clump+.2*patch)*leafLitter.length))]
              const lw=rise(litW,.08,.48)*.64
              cr=mix(cr,lc[0],lw);cg=mix(cg,lc[1],lw);cb=mix(cb,lc[2],lw)
            }
          }
        }
        const sg=site.seasonAt?ensureSeasonGrid():undefined
        if(sg?.active){
          // 계절: 숲 바닥은 가을·겨울 낙엽층, 풀 카펫은 휴면 짚빛·건기 황토, 봄에는 새 풀빛. 명암 단계와 덩어리 결은 그대로 둔다.
          const ux=(site.originX+px)/16-sg.x0,uy=y/16-sg.y0,ix=Math.floor(ux),iy=Math.floor(uy),tx=ux-ix,ty=uy-iy
          const s00=iy*sg.cols+ix,s10=s00+1,s01=s00+sg.cols,s11=s01+1
          const at=(a:Float32Array)=>(a[s00]*(1-tx)+a[s10]*tx)*(1-ty)+(a[s01]*(1-tx)+a[s11]*tx)*ty
          const tone=Math.min(3,stepIdx>>1),forestRatio=1-grassRatio
          const litter=at(sg.litter),straw=at(sg.straw),dryS=at(sg.dry),flushS=at(sg.flush)
          if(litter>.01&&forestRatio>.05){
            // 활엽·낙엽송이 섞인 곳일수록 짙고, 덩어리 결을 따라 수관 아래에 쌓인다.
            const heap=rise(.30+.45*grove+.40*(clump-.5)+.15*(patch-.5),.24,.62)
            const lw=litter*forestRatio*(.12+.80*at(sg.broadleaf))*heap*(1-.6*mireDamp)
            const lc=fallenLeaves[tone]
            cr=mix(cr,lc[0],lw);cg=mix(cg,lc[1],lw);cb=mix(cb,lc[2],lw)
          }
          if(straw>.01&&grassRatio>.05){
            const sw0=straw*grassRatio*(.55+.25*(1-grove))*(1-.5*mireDamp),dc=dormantGrass[tone]
            cr=mix(cr,dc[0],sw0);cg=mix(cg,dc[1],sw0);cb=mix(cb,dc[2],sw0)
          }
          if(dryS>.01&&grassRatio>.05){
            const dw=dryS*grassRatio*(.35+.45*plainRatio)*(1-.6*mireDamp),dc=dryGrass[tone]
            cr=mix(cr,dc[0],dw);cg=mix(cg,dc[1],dw);cb=mix(cb,dc[2],dw)
          }
          if(flushS>.01){
            const fw=flushS*(.30+.25*grassRatio)*(1-.5*grove),fc=freshGrass[tone]
            cr=mix(cr,fc[0],fw);cg=mix(cg,fc[1],fw);cb=mix(cb,fc[2],fw)
          }
        }
        r=mix(r,cr,carpet);g=mix(g,cg,carpet);blue=mix(blue,cb,carpet)
        paint.nx=mix(paint.nx,cnx,.62*carpet);paint.ny=mix(paint.ny,cny,.62*carpet)
      }
    }
    const tint=b.groundColor, regionTone=.14*(1-.7*bedShare)*(1-.6*snow)*(1-.68*carpet)
    // 바닷물 색은 수면 투과 단계에서 들어온다. 암반은 실제 지점의 암종 고유색을 사용한다.
    const stone=stoneTypes[s.rockName]??rockFallback, rockTone=materialRock*(.19+.24*(1-cliff))
    r=mix(mix(r,tint[0],regionTone),stone[0],rockTone)
    g=mix(mix(g,tint[1],regionTone),stone[1],rockTone)
    blue=mix(mix(blue,tint[2],regionTone),stone[2],rockTone)
    // 고산: 단단한 층이 사면과 만나는 암벽 띠와 그 기슭의 암설. 적설 판정에는 넣지 않는다.
    const highland=outcrops&&!section?highlandShare(b)*(1-bank)*(1-forest):0
    const crag=highland>0?outcrops!.at(x,y):undefined
    const wall=crag?highland*crag.face:0,scree=crag?highland*crag.talus:0
    if(crag&&(wall>0||scree>0||crag.shadow>0)){
      // 암벽의 갈라진 결은 석회암 포장면 원화에서 명암과 법선만 빌린다.
      clear(rockPaint)
      if(wall>0)stonePatch(rockPaint,surfaces.karst,x,y,1)
      const grain=wall>0?(rockPaint.r+rockPaint.g+rockPaint.b)/karstLuma:1
      // 여울 원화의 둑 단면처럼 햇빛 받는 밝은 윗면과 짧고 어두운 수직면, 그 아래 그늘과 낙석을 나눈다.
      const capShare=crag.face>0?crag.cap/crag.face:0,crack=1-.30*crag.joint
      const speck=random(x,y,seed+983)-.5,top=(1.12+.22*(grain-1)+.10*speck)*crack,lipLift=18*crag.lip/Math.max(.001,crag.face)
      const cliff=(.66+.12*crag.flute+.08*(grain-1))*(1-.25*crag.foot/Math.max(.001,crag.face))*crack
      // 낙석: 밝고 거친 암설. 화소마다 돌 조각의 명암이 다르다.
      const grit=(random(x,y,seed+977)-.5)*44*scree
      const debris=.82*scree,dark=1-.40*highland*crag.shadow
      for(let ch=0;ch<3;ch++){
        const base=ch===0?r:ch===1?g:blue,warm=ch===2?-3:2
        const rock=mix(stone[ch]*cliff,stone[ch]*top+12+lipLift+warm,capShare)
        const value=mix(mix(base,.45*base+.55*(stone[ch]*.96+6)+grit,debris)*dark,rock,.95*wall)
        if(ch===0)r=value;else if(ch===1)g=value;else blue=value
      }
    }
    const snowCover=unit(snow+(1-snow)*rise(s.snow,.55,.95)*(1-bed))*(1-.50*materialRock)*(1-rise(d,0,.055))
    // 관측 모드(적설 필드가 있는 표본)만 부드러운 고도를 쓴다. 수동 비교 화면의 값은 그대로다.
    const smooth=b.snowCover!==undefined?observedSlopes??=shore.observed():undefined
    const ev=smooth?smooth.elev:elev
    const gxElev=smooth?mix(mix(smooth.gx[gi],smooth.gx[gi+1],fx),mix(smooth.gx[gi+sw],smooth.gx[gi+sw+1],fx),fy)
      :mix(elev[gi+1]-elev[gi],elev[gi+sw+1]-elev[gi+sw],fy)
    const gyElev=smooth?mix(mix(smooth.gy[gi],smooth.gy[gi+1],fx),mix(smooth.gy[gi+sw],smooth.gy[gi+sw+1],fx),fy)
      :mix(elev[gi+sw]-elev[gi],elev[gi+sw+1]-elev[gi+1],fx)
    const topoX=-.19*Math.tanh(gxElev*.21)
    const topoY=.19*Math.tanh(gyElev*.21)
    let snowPatch=rise(snowCover+.22*(turn-.5)+.12*(patch-.5),.07,.85)
    const snowValue=Math.floor((mass*2+patch+flecks)*2)*2
    let snowRidges=0
    if(snow>.25&&snowPatch>.1&&b.snowCover===undefined&&b.depth===0&&!section&&Math.abs(1-2*y/site.worldHeight)>.83){
      // 정적 극지에서는 동서 방향의 긴 눈결이 이어지고 완만하게 굽는다.
      polarDrift??=noiseGrid(world,86,seed+821,6)
      const ridge=polarDrift(x,y+15*(mass-.5)+6*(turn-.5))
      snowRidges=2*Math.round(9*(ridge-.5)*snow*(.65+.35*s.wind))
    }
    if(b.depth<=0){
      const cover=b.snowCover??0
      if(cover>.05){
        snowDrift??=noiseGrid(world,19,seed+761,.86)
        snowScour??=noiseGrid(world,8,seed+773,1.38)
        // 서로 다른 크기의 눈결을 구부려 격자 축이 그대로 드러나지 않게 한다.
        const dx=x+28*(turn-.5)+15*(patch-.5),dy=y+24*(mass-.5)+18*(patch-.5)
        const snowNoise=snowDrift(dx,dy)
        const drift=.57*mass+.25*turn+.18*snowNoise-.5
        const scour=.63*snowNoise+.37*snowScour(dx+9*turn,dy-9*mass)
        const hollowAt=(j:number)=>ev[j-1]+ev[j+1]+ev[j-sw]+ev[j+sw]-4*ev[j]
        const hollow=Math.tanh(.38*mix(mix(hollowAt(gi),hollowAt(gi+1),fx),mix(hollowAt(gi+sw),hollowAt(gi+sw+1),fx),fy))
        const fresh=observedSnow(b,cover,drift,scour,hollow,topoX,topoY,forest,materialRock,shoreDistance)
        if(fresh.alpha>snowPatch){
          weather??=weatherLayer(n)
          weather.snow[i]=snowPatch=fresh.alpha;weather.stage[i]=fresh.stage;weather.tone[i]=snowValue
        }
      }
      const rain=b.rainMm??0
      if(rain>4){
        weather??=weatherLayer(n)
        weather.wet[i]=rise(rain,4,6)*(1-snowPatch)
      }
    }
    const tone=2*Math.floor(((mass-.5)*5+(patch-.5)*3+(flecks-.5)*1.5)*(1-.55*carpet))
    // 급한 둑의 관측자 쪽 흙벽에 원화의 짧은 흙·자갈 단면과 평수위 아래 어두운 돌·흙 턱을 노출한다.
    const face=Math.sqrt(section?.cut??0)*(.72+.28*patch)*(1-snowPatch)
    const bankCross=section?(section.floorM-normalRiverStageM)/Math.max(.0015,section.grade):99
    if(face>0){
      const nx=paint.nx,ny=paint.ny
      clear(paint)
      art(surfaces.loam,.64,11)
      art(surfaces['gravel-1'],.36,19)
      const toneIdx=Math.min(cutSoil.length-1,Math.floor((.72*turn+.28*flecks)*cutSoil.length))
      const cutTone=cutSoil[toneIdx]
      // 물선 바로 위(cross ~0..2.1px)는 젖은 어두운 돌·흙 턱(그늘선), 위쪽은 따뜻한 흙단면.
      const footBand=(1-rise(bankCross,-.4,1.6+1.1*patch))*(.62+.38*flecks)
      const ledgeR=mix(.38*paint.r+.62*cutTone[0],.30*paint.r+32+12*turn,footBand*.78)
      const ledgeG=mix(.38*paint.g+.62*cutTone[1],.30*paint.g+29+11*turn,footBand*.78)
      const ledgeB=mix(.38*paint.b+.62*cutTone[2],.30*paint.b+27+10*turn,footBand*.78)
      r=mix(r,ledgeR,face)
      g=mix(g,ledgeG,face)
      blue=mix(blue,ledgeB,face)
      paint.nx=mix(nx,paint.nx,face);paint.ny=mix(ny,paint.ny,face)
    }else if(d<=0&&section&&section.grade>.0046&&bankDistance<3.2&&snowPatch<.45){
      // 측면 급경사 둑도 평수위 물선 1~2px 맞닿은 자리에 유기적으로 끊긴 어두운 젖은 돌·흙 턱을 둔다.
      const steepToe=rise(section.grade,.0046,.0092)*(1-rise(bankDistance,.2,2.4+1.0*patch))*(.52+.48*flecks)*(1-snowPatch)
      if(steepToe>.04){
        const dim=1-.24*steepToe
        r*=dim*.98;g*=dim*.97;blue*=dim*.96
      }
    }
    // 완만한 모래·자갈 물가: 커스프 물결로 굴곡진 젖은 모래 띠(1~2단 어둡게)와 바깥쪽 밝은 모래 테(평수위 바닥 고정).
    if(d<=0&&snowPatch<.45&&face<.25&&alluvial>.20&&carpet<.58&&mire.share<.35){
      const isRiverRim=section!==undefined&&bankDistance<10.5&&section.grade<.0072
      const isCoastRim=section===undefined&&shoreDistance<11.5
      if(isRiverRim||isCoastRim){
        const rimDist=isRiverRim?bankDistance:shoreDistance
        const slopeMag=isRiverRim?rise(section!.grade,.0018,.0072):rise(Math.hypot(gxElev,gyElev),.22,1.15)
        const gentleness=1-slopeMag
        const sandy=1-.52*gravel
        // 수십 px 주기(turn 43px, patch 17px)의 커스프 물결로 해안선 평행 복제를 피한다.
        const cuspShift=(turn-.5)*3.2+(patch-.5)*1.5
        const wetWidth=(1.5+2.8*gentleness*sandy)+cuspShift*.72
        const rimOuter=wetWidth+2.6+3.2*gentleness*sandy
        const shoreMat=alluvial*(1-face*3)*(1-snowPatch)*(1-carpet*.75)*(1-mire.share*2.5)
        if(shoreMat>.05&&rimDist<rimOuter+1.5){
          const wetBand=(1-rise(rimDist,.2,Math.max(1.0,wetWidth)))*shoreMat*(.68+.32*flecks)
          const dryRim=rise(rimDist,Math.max(.7,wetWidth-.6),wetWidth+1.3)*(1-rise(rimDist,rimOuter-1.2,rimOuter+1.3))*shoreMat*gentleness*gentleness*(.62+.38*deposit)
          if(wetBand>.03){
            // 마른 모래보다 명도 1~2단 어둡게 적시되 물선 b-r 직선 경계를 키우지 않게 균형 있게 낮춘다.
            const wb=.82*wetBand
            r=r*(1-.13*wb);g=g*(1-.14*wb);blue=blue*(1-.15*wb)
          }
          if(dryRim>.03){
            // 원화 여울·모래사장의 햇빛 받는 밝은 모래·자갈 테두리.
            const lift=(10+9*sandy)*dryRim
            r+=lift;g+=lift*.97;blue+=lift*.82
          }
        }
      }
    }
    // 물에 잠기지 않은 습지: 미세 저점은 젖은 유기질 바닥과 고인 물기 반사, 상대 고점은 밝은 마른 흙 둔덕.
    const mireLand=mire.share>0?landShare*(1-face)*(1-snowPatch)*(1-wall)*(1-rise(d,0,.01)):0
    const hollow=mire.hollow*mireLand,soak=mire.core*mireLand,mound=mire.hummock*mireLand
    const damp=mire.damp*mireLand
    if(damp>0){
      const rim=damp*(.65+.35*flecks),dim=1-.22*rim
      r*=dim*.96;g*=dim;blue*=dim*.94
    }
    let film=0
    if(hollow>0){
      clear(mirePaint)
      samplePaint(mirePaint,surfaces.moss,x*(textureScale.get(surfaces.moss)??1)+warpX+7,warpY+4.7,1)
      // 물이끼 원화의 밝은 덩어리는 골 가장자리에, 어두운 젖은 바닥은 골 중심에 모인다.
      const leaf=unit((mirePaint.g-78)/90)
      const step=unit(.58*leaf+.22*flecks+.20*patch-.42*soak/Math.max(.001,mire.share)+.06)
      const tone=hollowFloor[Math.min(hollowFloor.length-1,Math.floor(step*hollowFloor.length))]
      r=mix(r,tone[0],hollow);g=mix(g,tone[1],hollow);blue=mix(blue,tone[2],hollow)
      paint.nx=mix(paint.nx,mirePaint.nx,.7*hollow);paint.ny=mix(paint.ny,mirePaint.ny,.7*hollow)
      if(soak>0){
        // 골 최하부의 얕은 스며든 물막: 수면이 아니라 평평한 젖은 이탄이 하늘빛과 햇빛을 반사한다.
        film=soak*rise(1-leaf,.40,.85)*(.55+.45*patch)
        r=mix(r,66,.28*film);g=mix(g,78,.28*film);blue=mix(blue,76,.28*film)
        paint.nx*=1-.65*film;paint.ny*=1-.65*film
      }
    }
    if(mound>0){
      clear(mirePaint)
      samplePaint(mirePaint,surfaces.loam,x*(textureScale.get(surfaces.loam)??1)+warpX+23,warpY+17.3,1)
      const crumb=unit(.45*unit((mirePaint.r-85)/70)+.30*flecks+.25*patch)
      const dry=hummockSoil[Math.min(hummockSoil.length-1,Math.floor(crumb*hummockSoil.length))]
      const lift=.58*mound
      r=mix(r,dry[0],lift);g=mix(g,dry[1],lift);blue=mix(blue,dry[2],lift)
      paint.nx=mix(paint.nx,mirePaint.nx,.45*mound);paint.ny=mix(paint.ny,mirePaint.ny,.45*mound)
    }
    const k=4*i
    result.rgb[k]=mix(r+tone,198+snowValue+snowRidges,snowPatch)
    result.rgb[k+1]=mix(g+tone,203+snowValue+snowRidges,snowPatch)
    result.rgb[k+2]=mix(blue+tone,199+snowValue+snowRidges,snowPatch)
    result.rgb[k+3]=255
    const mireTilt=2.4*mireLand
    // 관측 모드 마른 땅에서는 저각 사면 방향이 갈리도록 지형 법선 범위를 넓힌다. 수동·수중 바닥은 불변.
    const observedSlope=b.snowCover!==undefined&&b.depth<=0
    const reliefX=observedSlope?-.34*Math.tanh(gxElev*.42):topoX
    const reliefY=observedSlope?.34*Math.tanh(gyElev*.42):topoY
    result.normalX[i]=reliefX+paint.nx*.77*(1-.8*snowPatch)-.45*Math.tanh(mire.slopeX*mireTilt)
    result.normalY[i]=reliefY+paint.ny*.77*(1-.8*snowPatch)-.34*face-.45*Math.tanh(mire.slopeY*mireTilt)
    result.rock[i]=unit(materialRock*(1-.8*snowPatch)+gravel*bank*.18)
    if(crag&&(wall>0||scree>0))alpineFace(result,i,crag,wall*(1-snowPatch),scree*(1-snowPatch),rockPaint)
    result.soil[i]=unit((1-result.rock[i])*(.57+.30*s.moisture+.12*mass-.42*salt)*
      (1-.84*bed)*(dryApron===undefined?(section?.stable??(1-.44*apron)):1-dryApron)*(1-.89*snowPatch))
    result.depth[i]=unit(b.depth);result.flowX[i]=b.depth>0?b.flowX:0;result.flowY[i]=b.depth>0?b.flowY:0
    const mineral=unit(materialRock+.66*gravel*alluvial+.45*face)
    const mud=unit(silt*(1-mineral))
    const porous=unit(.46+.36*mossCover*moss+.25*s.lava+.15*(1-s.moisture)-.42*mineral)
    const basalt=unit(.8*lava+.2*s.lava)*materialRock
    const rough=mix(.68+.22*porous+.10*mud-.17*mineral,.24,.55*film)
    result.roughness[i]=mix(mix(rough,.87,basalt),.78,snowPatch)
    result.reflectance[i]=mix((.012+.041*mineral+.015*salt+.008*(1-porous)+.014*soak+.038*film)*(1-.47*basalt),.063,snowPatch)
    if(b.depth>0){
      result.wetness[i]=1
      let turbidity=b.turbidity
      if(turbidity==null){
        const fines=unit(1-s.gravel-s.sand)
        const estuary=b.estuarySeaShare??Number(b.water==='sea')
        const suspended=.07+.27*fines+.21*silt+.20*s.ponding+.13*(b.flowEnergy??0)*fines
        turbidity=suspended*(1-.52*estuary)
      }
      result.turbidity[i]=unit(turbidity)
    }else{
      // 수위에 가까운 토양과 썰물에 막 드러난 바닥은 지상 경사면보다 오래 젖어 있다.
      const humidity=.12*s.ponding*s.moisture
      let edgeWet=0
      if(section){
        const clearance=section.accessM-section.stageM
        edgeWet=.82*(1-rise(clearance,0,.055+.13*mud+.035*(1-mineral)))
      }else if(b.tidalBedM!==undefined){
        edgeWet=.48*(1-rise(b.tidalBedM,0,.15+.24*mud))
      }else edgeWet=.38*apron*s.moisture
      const exposed=unit(.34+.20*d)*Number(d>.002)
      const seep=.42*hollow+.48*soak
      result.wetness[i]=Math.max(humidity*(1-.75*mound),edgeWet,exposed,seep)*(1-.55*snowPatch)
    }
  }
  scatterStones(site,w,h,result,noiseGrid(world,91,seed+613),outcrops)
  if(weather){
    weatherGround(result,weather,n)
    result.observedSnow=weather.snow
  }
  for(let i=0;i<n;i++){
    const len=Math.hypot(result.normalX[i],result.normalY[i])
    if(len>.98){result.normalX[i]*=.98/len;result.normalY[i]*=.98/len}
    const wet=result.wetness[i],r=result.roughness[i],f=result.reflectance[i]
    result.roughness[i]=mix(r,.12+.39*r,wet)
    // 얇은 물막에서 반짝임이 강해지며 깊이 잠기면 수면 반사와 구별된다.
    result.reflectance[i]=mix(f,.038+2.05*f,wet)*(1-.55*rise(result.depth[i],.004,.18))
    if(!result.depth[i])result.turbidity[i]=0
  }
  // 돌몸이나 마른 둑, 하구에 인접한 정체수까지 한 픽셀짜리 물살이 걸치지 않게 한다.
  for(let i=0;i<n;i++)if(result.wakeWeight[i] &&
    (!result.depth[i] || site.sample(site.wrapX(site.originX+i%w),site.originY+Math.floor(i/w)).water!=='stream')){
    result.wakeWeight[i]=0;result.wakePhase[i]=0
  }
  return result
}

// 암벽은 사면 아래를 향해 기울고 매끈하며, 절리와 기슭선이 어둡게 끊긴다. 암설은 거친 돌 바닥이다.
function alpineFace(ground:FieldGround,i:number,crag:Outcrop,wall:number,scree:number,grain:Paint){
  // 윗면은 거의 수평(약간 사면 위쪽), 수직면은 사면 아래를 향해 크게 기운다.
  const share=crag.face>0?wall/crag.face:0,tilt=share*(.34*crag.cliff-.10*crag.cap)
  ground.normalX[i]=mix(ground.normalX[i],.40*grain.nx,.65*wall)+tilt*crag.fallX
  // 법선맵의 Y는 화면 위쪽(북)이 양수다. 화면 아래(남)로 향하는 사면 방향은 부호를 뒤집는다.
  ground.normalY[i]=mix(ground.normalY[i],.40*grain.ny,.65*wall)-tilt*crag.fallY
  ground.rock[i]=Math.max(ground.rock[i],.95*wall,.55*scree)
  ground.soil[i]*=(1-.92*wall)*(1-.45*scree)
  ground.roughness[i]=mix(ground.roughness[i],.58+.2*crag.joint,wall)
  ground.reflectance[i]=mix(ground.reflectance[i],.046,wall)
}

// 기반암 가까이의 무너진 돌무더기와 물이 골라놓은 자갈톱은 서로 다른 크기 분포를 쓴다.
function scatterStones(site:FieldSite,w:number,h:number,ground:FieldGround,broad:(x:number,y:number)=>number,
  outcrops?:ReturnType<typeof outcropField>) {
  const {originX,originY,worldWidth,seed}=site,mireAt=sharedMire(worldWidth,seed)
  const sampler=site.sample as GroundSampler,sample=sampler.cachedSurfaceSample??sampler
  const bed=sampler.bedSample
  const nearbyDepth=bed?(x:number,y:number)=>bed(x,y).depth:(x:number,y:number)=>bedDepth(sample(x,y))
  for(const [layer,spacing] of [54,25,12].entries()){
    const cols=Math.max(1,Math.round(worldWidth/spacing)), cell=worldWidth/cols
    // 최대 돌 반경 + 33픽셀 후류 + 자갈 무리의 중심 오프셋을 인접 타일에서도 읽는다.
    const pad=layer===2?45:78
    const left=Math.floor((originX-pad)/cell), right=Math.floor((originX+w+pad)/cell)
    const top=Math.floor((originY-pad)/spacing), bottom=Math.floor((originY+h+pad)/spacing)
    for(let cy=top;cy<=bottom;cy++)for(let cx=left;cx<=right;cx++){
      const cc=mod(cx,cols), hseed=seed+layer*1039
      const pick=(v:number)=>random(cc,cy,hseed+v*919)
      const anchorX=Math.round((cx+.10+.8*pick(1))*cell)
      const anchorY=Math.round((cy+.12+.76*pick(2))*spacing)
      const worldX=site.wrapX(anchorX),b=sample(worldX,anchorY),s=b.site
      const sediment=unit(.11+.42*s.gravel+.16*s.fracture+.34*s.exposure+.14*s.glacial-.29*s.sand)
      const large=layer===0, midsize=layer===1
      const count=large?1:midsize?2+Math.floor(pick(4)*4):2+Math.floor(pick(4)*4)
      let driftX=b.flowX,driftY=b.flowY
      const shapeSeed=pick(6), tint=stoneTypes[s.rockName]??rockFallback
      const d=bedDepth(b),wet=d>.002
      const near=wet?1-rise(d,.24,.71):Number(
        nearbyDepth(site.wrapX(anchorX-14),anchorY)>.002||nearbyDepth(site.wrapX(anchorX+14),anchorY)>.002||
        nearbyDepth(worldX,anchorY-12)>.002||nearbyDepth(worldX,anchorY+12)>.002)
      const lithic=unit(.50*s.exposure+.50*s.rockBed)
      const cluster=shapeSeed*.45+sediment*.4+near*.16
      const saturated=b.env==='saltflat'?.39:b.env==='lava'?.13:0
      const bar=b.riverBank?.gravel??0,cut=b.riverBank?.cut??0
      const clusters=rise(broad(worldX,anchorY)+.19*bar,.32,.66)
      const chance=unit(((large?.025:midsize?.04:.10)+sediment*(large?.52:.35)+
        lithic*.12+near*(large?.29:.56)+Number(wet)*.08-(s.ponding+s.sand)*.09-(1-lithic)*s.snow*.40-saturated)*
        (.59+.70*clusters)+bar*(large?.03:.13)-cut*.13)
      // 고산 암설: 암벽 기슭에 몰리고 사면 아래로 길게 흩어진다. 암벽 위와 암설 밖은 드물다.
      const highland=outcrops&&!near?highlandShare(b):0
      let fallen=chance
      if(highland>0){
        // 이 무더기의 돌(최대 퍼짐 32px + 돌 반폭)이 타일 여백에 닿지 않으면 판정할 필요가 없다.
        const reachPx=64+(layer===2?0:36)
        if(anchorX-originX<-reachPx||anchorX-originX>w+reachPx||anchorY-originY<-reachPx||anchorY-originY>h+reachPx)continue
        const crag=outcrops!.debris(worldX,anchorY)
        fallen=mix(chance,unit(chance*(.40+2.1*crag.talus-.85*crag.face)+(large?.10:.22)*crag.talus),highland)
        driftX=mix(driftX,crag.fallX*(1.6+2.4*crag.talus),highland)
        driftY=mix(driftY,crag.fallY*(1.6+2.4*crag.talus),highland)
      }
      if(!large&&cluster<.22&&!(highland>0&&fallen>chance))continue
      // 습지의 젖은 골에서는 돌이 이탄·물이끼에 묻힌다. 강안 자갈 띠와 고산 암설은 보존한다.
      const mireAnchor=wet||near||bar>0||highland>0?0:mireShare(b)
      // 굵은 암설은 한 자리에 덩어리로, 낱알은 퇴적 띠의 긴 축을 따라 놓인다.
      for(let j=0;j<count;j++){
        const rand=(k:number)=>pick(9+j*13+k)
        const spread=large?0:midsize?13:7
        const x=anchorX-originX+Math.round((rand(0)-.5)*spread*2+driftX*(j-count/2)*1.9)
        const y=anchorY-originY+Math.round((rand(1)-.5)*spread+driftY*(j-count/2)*1.3)
        const src=large?stones[Math.floor(rand(2)*7)]:midsize?stones[4+Math.floor(rand(2)*10)]:stones[8+Math.floor(rand(2)*(stones.length-8))]
        const scale=large?.68+.64*rand(3):midsize?.42+.38*rand(3):.23+.23*rand(3)
        const rw=Math.max(2,Math.round(src.width*scale)),rh=Math.max(1,Math.round(src.height*scale*(.88+.46*rand(4))))
        const ox=x-(rw>>1),oy=y-(rh>>1)
        const margin=layer===2?0:36
        if(ox>=w+margin||oy>=h+margin||ox+rw<=-margin||oy+rh<=-margin)continue
        // 판정은 개별 픽셀의 바닥과 공유한다. 화면 밖 중심을 다른 위치로 치환하면 창 경계에서 돌이 솟는다.
        const buried=mireAnchor>0?mireAt(site.wrapX(originX+x),originY+y,b,false).hollow:0
        if(rand(5)>fallen*(1-.94*buried))continue
        const mirror=rand(6)>.5, reliefScale=large?.37:midsize?.15:.047
        if(layer<2 && rw>=5){
          const worldX=site.wrapX(originX+x),worldY=originY+y
          const center=sample(worldX,worldY)
          if(center.water==='stream'){
            const source:RockWakeSource={x:worldX,y:worldY,width:rw,height:rh,relief:src.peak*reliefScale,
              depth:center.depth,flowX:center.flowX,flowY:center.flowY,energy:center.flowEnergy??0,phase:rand(7)}
            if(stampRockWake(site,source,x,y,ground,w,h))ground.wakeSources.set([layer,cc,cy,j].join('/'),source)
          }
        }
        for(let yy=Math.max(0,oy);yy<Math.min(h,oy+rh);yy++)for(let xx=Math.max(0,ox);xx<Math.min(w,ox+rw);xx++){
          const i=yy*w+xx
          let tx=Math.min(src.width-1,Math.floor((xx-ox)*src.width/rw))
          if(mirror)tx=src.width-1-tx
          const ty=Math.min(src.height-1,Math.floor((yy-oy)*src.height/rh)),p=ty*src.width+tx
          const height=src.relief[p]/255
          if(!height)continue
          const k=i*4, c=p*3
          // 원화의 돌 색 변이와 국부 법선은 보존하고, 주변 암종 색만 부분적으로 반영한다.
          const rockTint=.23+.42*s.exposure, embedded=.75+.24*rise(height,0,.25)
          for(let ch=0;ch<3;ch++){
            const color=mix(src.rgba[c+ch],tint[ch],rockTint)+(shapeSeed-.5)*15
            ground.rgb[k+ch]=mix(ground.rgb[k+ch],color,embedded)
          }
          const sx=src.relief[ty*src.width+Math.max(0,tx-1)]-src.relief[ty*src.width+Math.min(src.width-1,tx+1)]
          const sy=src.relief[Math.min(src.height-1,ty+1)*src.width+tx]-src.relief[Math.max(0,ty-1)*src.width+tx]
          const ax=.60*src.nx[p]+.56*Math.tanh(sx*.045), ay=.60*src.ny[p]+.56*Math.tanh(sy*.045)
          const length=Math.max(1,Math.hypot(ax,ay)/.92)
          ground.normalX[i]=mix(ground.normalX[i],ax*(mirror?-1:1)/length,embedded)
          ground.normalY[i]=mix(ground.normalY[i],ay/length,embedded)
          ground.rock[i]=Math.max(ground.rock[i],.74+.24*height);ground.soil[i]*=.14
          const rough=.63+.16*s.fracture-.16*height+.05*(shapeSeed-.5)
          ground.roughness[i]=mix(ground.roughness[i],rough,embedded)
          ground.reflectance[i]=mix(ground.reflectance[i],.036+.037*height+.012*s.carbonate,embedded)
          if(ground.depth[i]>0){
            const lift=height*reliefScale
            const freeboard=lift-ground.depth[i]
            if(freeboard>0)ground.wetness[i]=Math.max(.11,.92*(1-rise(freeboard,0,.095)))
            ground.depth[i]=Math.max(0,ground.depth[i]-lift)
            const slow=d>0?1-.45*unit(lift/Math.max(.06,d)):1
            ground.flowX[i]*=ground.depth[i]>0?slow:0;ground.flowY[i]*=ground.depth[i]>0?slow:0
          }
        }
      }
    }
  }
}
