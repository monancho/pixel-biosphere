import type {FieldRiverBank,FieldSite} from '../ui/field-types.ts'

export const normalRiverStageM=.22
type BankNode={owner:number;floorM:number}

/** 평수면 대비 둑 높이의 축 방향 경사. 구간 경계에서는 각 구간 안에서 잰 차분을 잇는다. */
export function bankAxisSlope(center:BankNode,at:(offset:number)=>BankNode|undefined,downstream:Int32Array,step:number){
  function rise(direction:number){
    const near=at(direction)
    if(!near)return undefined
    if(near.owner===center.owner)return direction*(near.floorM-center.floorM)
    const outlet=downstream[center.owner],otherOutlet=downstream[near.owner]
    // 직접 연결된 상·하류와 같은 합류점으로 들어오는 두 지류만 이어 준다.
    if(outlet!==near.owner&&otherOutlet!==center.owner&&!(outlet>=0&&outlet===otherOutlet))return undefined
    const far=at(2*direction)
    if(far?.owner===near.owner)return direction*(far.floorM-near.floorM)
    return undefined
  }
  const left=rise(-1),right=rise(1)
  if(left!==undefined&&right!==undefined)return (left+right)/(2*step)
  return (left??right??0)/step
}

function smooth(x:number,low:number,high:number){
  const t=Math.max(0,Math.min(1,(x-low)/(high-low)))
  return t*t*(3-2*t)
}
export const maxDryApronPx=48
/** 양수는 굽이 안쪽, 음수는 바깥쪽이다. 완만하고 자갈 공급이 많은 안쪽 둑에 퇴적 폭이 붙는다. */
export function dryApronWidth(grade:number,gravelFraction:number,bend=0,supply=0,confluence=0){
  const gentle=1-smooth(grade,.003,.011)
  const base=4+2.5*gentle+1.5*gravelFraction
  const inside=smooth(bend,.055,.39),outside=smooth(-bend,.06,.40)
  const deposit=(.38+.62*gentle)*(.48+.52*gravelFraction)*(.62+.38*supply)
  return Math.min(maxDryApronPx,base*(1-.40*outside)+confluence*(1-outside)*2+
    inside*deposit*(34+9*confluence))
}
export function opticalRiverDepth(depthM:number,attenuationM:number){
  return -Math.expm1(-Math.max(0,depthM)/attenuationM)
}
export type ApronBank=FieldRiverBank & {dryWidthPx?:number;shelf?:{cover:number;baseFloorM:number;baseNormalDepth:number}}
/** 수로 단면은 로컬 기준면 위 m, 기울기는 근경 한 픽셀당 m다. */
export function fieldRiverBank(floorM:number,accessM:number,datumM:number,stageM:number,
  slopeX:number,slopeY:number,gravelFraction:number,attenuationM:number,bend=0,supply=0,confluence=0,shelfMargin=0,
  apronWidth=true):ApronBank{
  const grade=Math.hypot(slopeX,slopeY)
  const cross=(floorM-normalRiverStageM)/Math.max(.0015,grade)
  const steep=smooth(grade,.0034,.0095)
  // 강을 바라보는 카메라 쪽으로 낮아지는 침식면만 짧은 단면으로 보인다.
  const facing=smooth(-slopeY/Math.max(.001,grade),.12,.75)
  const apron=5+(1-steep)*(14+16*gravelFraction)
  const stable=smooth(cross,.55*apron,apron+7)
  const gravel=(1-stable)*smooth(cross,-24,-3)*(1-.73*steep)*(.68+.32*gravelFraction)
  const cut=steep*facing*smooth(cross,-.8,1.5)*(1-smooth(cross,2.4,4.5+3.2*steep))
  const baseDepth=normalRiverStageM-floorM
  let shelf:ApronBank['shelf']
  if(shelfMargin>0&&baseDepth>0&&accessM<normalRiverStageM){
    const cover=smooth(shelfMargin,0,18)*innerBarStrength(bend)*(1-smooth(grade,.0068,.0095))*
      smooth(gravelFraction,.06,.32)*(1-smooth(baseDepth,.23,.36))
    if(cover>0){
      // 완만한 자갈 표면에는 수 cm의 물을 남기고, 끝에 가까워지면 원래 수심으로 돌아간다.
      const lift=cover*Math.min(baseDepth,normalRiverStageM-accessM)*baseDepth/(baseDepth+.022)
      const raised=floorM+lift
      if(raised>floorM&&raised<normalRiverStageM){
        shelf={cover,baseFloorM:floorM,baseNormalDepth:opticalRiverDepth(baseDepth,attenuationM)}
        floorM=raised
      }
    }
  }
  const depthM=stageM>accessM?Math.max(0,stageM-floorM):0
  const normalDepth=normalRiverStageM>accessM?opticalRiverDepth(normalRiverStageM-floorM,attenuationM):0
  const dryWidthPx=apronWidth?dryApronWidth(grade,gravelFraction,bend,supply,confluence):undefined
  return {floorM,accessM,datumM,stageM,depthM,grade,stable,gravel,cut,normalDepth,dryWidthPx,shelf}
}

export const innerBarStrength=(bend:number)=>smooth(bend,.007,.13)

type ShorePoint={x:number;y:number;width:number}
type ShoreSegment=readonly [ShorePoint,ShorePoint]
/** baseBankSample: 퇴적 전 단면의 전체 표본. bankSection: 같은 단면만 계산하는 가벼운 표본(없으면 undefined). */
export type BankSampler=FieldSite['sample'] & {baseBankSample?:FieldSite['sample'];bankSection?:(x:number,y:number)=>ApronBank|undefined}
const contourStep=4,contourTileSize=64
const contours=new WeakMap<FieldSite['sample'],Map<number,ShoreSegment[]>>()
type ContourWorld=Pick<FieldSite,'sample'|'wrapX'|'worldWidth'>
function shoreSegments(site:ContourWorld,tx:number,ty:number){
  const rendered:BankSampler=site.sample
  const sample=rendered.baseBankSample??rendered
  let tiles=contours.get(sample)
  if(!tiles){tiles=new Map();contours.set(sample,tiles)}
  const origin=site.wrapX(tx),key=ty*site.worldWidth+origin
  const saved=tiles.get(key)
  if(saved)return saved
  const step=contourStep,stride=contourTileSize/step+1
  const segments:ShoreSegment[]=[],clearance=new Float32Array(stride*stride),width=new Float32Array(stride*stride)
  // 테 영역은 화면보다 넓다. 단면만 필요한 곳에서 기후·식생 혼합을 만들지 않는 경로를 우선 쓴다.
  const section=rendered.bankSection
  for(let j=0;j<stride;j++)for(let i=0;i<stride;i++){
    const x=site.wrapX(origin+i*step),y=ty+j*step,k=j*stride+i
    let s:ApronBank|undefined,gravel=0
    if(section)s=section(x,y)
    else{const b=sample(x,y);s=b.riverBank;gravel=b.site.gravel}
    clearance[k]=s?Math.max(s.shelf?.baseFloorM??s.floorM,s.accessM)-normalRiverStageM:NaN
    if(s)width[k]=s.dryWidthPx??dryApronWidth(s.grade,gravel)
  }
  for(let j=0;j<stride-1;j++)for(let i=0;i<stride-1;i++){
    const k=j*stride+i,b=k+1,c=k+stride,d=c+1
    const wet=clearance[k]<0
    if((clearance[b]<0)===wet&&(clearance[c]<0)===wet&&(clearance[d]<0)===wet)continue
    const x=i*step,y=j*step
    const crossings:ShorePoint[]=[]
    function edge(p:number,q:number,px:number,py:number,dx:number,dy:number){
      const z=clearance[p],other=clearance[q]
      if(!Number.isFinite(z+other)||(z<0)===(other<0))return
      const t=z/(z-other)
      crossings.push({x:px+t*dx,y:py+t*dy,width:width[p]+(width[q]-width[p])*t})
    }
    edge(k,b,x,y,step,0);edge(b,d,x+step,y,0,step)
    edge(d,c,x+step,y+step,-step,0);edge(c,k,x,y+step,0,-step)
    if(crossings.length===4){
      // 네 변을 모두 지나는 안장 셀에서는 이중선형 등고선과 같은 쌍을 잇는다.
      if(clearance[k]*clearance[d]<clearance[b]*clearance[c])crossings.push(crossings.shift()!)
      segments.push([crossings[2],crossings[3]])
    }
    if(crossings.length>=2)segments.push([crossings[0],crossings[1]])
  }
  if(tiles.size>=256)tiles.delete(tiles.keys().next().value!)
  tiles.set(key,segments)
  return segments
}

/** 지정 반경 안에서 평수위 물선까지의 거리와 자갈 띠 끝까지의 여유를 세계 격자에 구한다. */
export function riverApronField(site:ContourWorld & {originX:number;originY:number},w:number,h:number,limit:number,gapLimit=limit,spacing=1){
  const ox=site.originX,oy=site.originY
  const distance=new Float32Array(w*h).fill(limit),gap=new Float32Array(w*h).fill(gapLimit)
  const halo=Math.max(limit,gapLimit+maxDryApronPx)
  const tileStart=(x:number)=>Math.floor(x/contourTileSize)*contourTileSize
  for(let ty=tileStart(oy-halo);ty<=oy+(h-1)*spacing+halo;ty+=contourTileSize){
    for(let tx=tileStart(ox-halo);tx<=ox+(w-1)*spacing+halo;tx+=contourTileSize){
      for(const [a,b] of shoreSegments(site,tx,ty)){
        const ax=tx-ox+a.x,ay=ty-oy+a.y,bx=tx-ox+b.x,by=ty-oy+b.y
        const dx=b.x-a.x,dy=b.y-a.y,length2=dx*dx+dy*dy
        const reach=Math.max(limit,gapLimit+Math.max(a.width,b.width))
        const x0=Math.max(0,Math.ceil((Math.min(ax,bx)-reach)/spacing)),x1=Math.min(w-1,Math.floor((Math.max(ax,bx)+reach)/spacing))
        const y0=Math.max(0,Math.ceil((Math.min(ay,by)-reach)/spacing)),y1=Math.min(h-1,Math.floor((Math.max(ay,by)+reach)/spacing))
        const widthDelta=b.width-a.width
        for(let j=y0;j<=y1;j++){
          const y=j*spacing-ay,projectionY=y*dy
          for(let i=x0,k=j*w+x0;i<=x1;i++,k++){
            const x=i*spacing-ax,t=length2?Math.max(0,Math.min(1,(x*dx+projectionY)/length2)):0
            const u=x-t*dx,v=y-t*dy,d=Math.sqrt(u*u+v*v)
            distance[k]=Math.min(distance[k],d)
            gap[k]=Math.min(gap[k],d-(a.width+widthDelta*t))
          }
        }
      }
    }
  }
  return {distance,gap}
}
