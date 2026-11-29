import { lithologies } from './geologic-history.ts'
import { geologicDetail,detailWeights,landDetailWeight } from './geologic-detail.ts'
import { detailHash as hash,regionNoise } from './detail-noise.ts'
export { regionNoise } from './detail-noise.ts'
import type { ContinentalAtlas } from './continental.ts'
import { reachBed,reachValue,bankSpan,channelTerrain,sectionFootprint,outerBankWidth } from './bank-profile.ts'
import { gridNeighbors,mod,TAU } from './sphere.ts'
import { lakeShores,marineBed,regionalShelfLight,shoreTerrain } from './coastal-profile.ts'
import { coastMaterial } from './continental-margin.ts'

/** 대륙 한 칸 안에 같은 세계 좌표를 쓰는 지역 표본을 둔다. */
export const DETAIL=64
type Point={x:number;y:number}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v))
/** 같은 산줄기를 행성 지도와 지역 지도에서 서로 다른 간격으로 표본화한다. */
export function shorelineOffset(fold:number,grain:number,orbital:boolean){
  return orbital?fold*.42+grain*.15:fold*.16+grain*.045
}
/** 능선 단면의 꼭대기와 기슭에서 기울기가 연속이다. 기존 포물선과 폭·높이·단면적이 같다. */
export function roundedRidge(distance:number){
  const side=Math.max(0,1-Math.abs(distance)),sq=side*side
  return sq*sq*(5-4*side)
}
export function ridgeRelief(x:number,y:number,z:number,seed:number,fold:number,grain:number,rounded=false){
  const along=.77*x+.24*y+.59*z
  const spine=regionNoise((x-.63*along)*.66+fold*.43,(y-.20*along)*.66,(z-.49*along)*.66,seed+58)
  const spur=regionNoise(x*1.65+.8*fold,y*1.65,z*1.65-.65*fold,seed+81)
  const across=3.7*(spine+.23*fold),acrossSpur=4.3*(spur+.55*fold)
  const crest=Math.max(0,1-Math.abs(across))
  if(rounded){
    const attachment=crest*crest*(3-2*crest)
    return .64*(roundedRidge(across)-.4)+.37*attachment*(roundedRidge(acrossSpur)-.33)+.30*fold+.09*grain
  }
  const branch=Math.max(0,1-Math.abs(acrossSpur))
  return .64*(crest*crest-.4)+.37*crest*(branch*branch-.33)+.30*fold+.09*grain
}
export function reliefAmplitude(elevation:number,slope:number){
  const mountain=clamp((elevation-.09)*1.35+slope*1.5,0,1)
  return .018+.18*mountain*mountain
}
export function regionRow(a:ContinentalAtlas,y:number){
  if(!a.spherical)return {y:clamp(y,0,a.height-1),shift:0}
  const k=mod(y,2*a.height)
  return k<a.height?{y:k,shift:0}:{y:2*a.height-1-k,shift:a.width/2}
}
export function regionCell(a:ContinentalAtlas,x:number,y:number){
  const r=regionRow(a,Math.floor(y));return r.y*a.width+mod(Math.floor(x+r.shift),a.width)
}
export function channelAnchor(a:ContinentalAtlas,i:number):Point{
  return {x:i%a.width+.5+.29*(hash(i,1,0,a.detailSeed)-.5),y:Math.floor(i/a.width)+.5+.29*(hash(i,2,0,a.detailSeed)-.5)}
}
function images(a:ContinentalAtlas,p:Point,near:Point){
  function copy(x:number,y:number,flip:number){
    x+=a.width*Math.round((near.x-x)/a.width)
    if(a.spherical)y+=2*a.height*Math.round((near.y-y)/(2*a.height))
    return {x,y,flip}
  }
  const result=[copy(p.x,p.y,1)]
  if(a.spherical)result.push(copy(p.x+a.width/2,-p.y,-1))
  return result
}
const distance=(a:Point,b:Point)=>(a.x-b.x)**2+(a.y-b.y)**2
export function nearestImage(a:ContinentalAtlas,p:Point,near:Point){
  const list=images(a,p,near)
  return list.length===2&&distance(near,list[1])<distance(near,list[0])?list[1]:list[0]
}
export function riverRadius(a:ContinentalAtlas,i:number,density=DETAIL){
  return density*clamp(.024+.020*Math.sqrt(Math.max(0,a.runoff[i])/Math.sqrt(a.water.length/32768)),.027,.24)
}

function smoothUnit(value:number){
  const t=clamp(value,0,1)
  return t*t*(3-2*t)
}

export function visitChannelArc(a:ContinentalAtlas,i:number,start:Point&{flip:number},visit:(x:number,y:number,k:number)=>void){
  const next=a.downstream[i]
  if(next<0)return
  const end=nearestImage(a,channelAnchor(a,next),start)
  const dx=end.x-start.x,dy=end.y-start.y,len=Math.hypot(dx,dy)
  if(len===0)return
  const before=a.rivers.primary[i],after=a.downstream[next]
  const prev=before<0?start:nearestImage(a,channelAnchor(a,before),start)
  const ahead=after<0?end:nearestImage(a,channelAnchor(a,after),end)
  const ax0=(end.x-prev.x)*.43,ay0=(end.y-prev.y)*.43,ax1=(ahead.x-start.x)*.43,ay1=(ahead.y-start.y)*.43
  const bend=(hash(i,next,4,a.detailSeed)-.5)*.34*start.flip
  const wave=(hash(i,next,6,a.detailSeed)-.5)*.10*start.flip
  for(let k=1;k<=12;k++){
    const t=k/12,t2=t*t,t3=t2*t,u0=t3-2*t2+t,u1=t3-t2,blend=3*t2-2*t3
    const curve=Math.sin(t*Math.PI)**2*bend+Math.sin(t*TAU)*Math.sin(t*Math.PI)*wave
    const qx=(start.x+blend*dx+u0*ax0+u1*ax1-dy/len*curve),qy=(start.y+blend*dy+u0*ay0+u1*ay1+dx/len*curve)
    visit(qx,qy,k)
  }
}

/** 굽이 바깥의 사면은 한 축을 따라 내려가며, 연결부 양쪽은 실제 첫·끝 선분의 횡단면을 연장한다. */
function slopeProjection(arc:Point[],radiusAt:(along:number)=>number){
  const start=arc[0],end=arc[arc.length-1],last=arc[arc.length-2],segments=arc.length-1
  const dx=end.x-start.x,dy=end.y-start.y,chord2=dx*dx+dy*dy
  const sx=arc[1].x-start.x,sy=arc[1].y-start.y,ex=end.x-last.x,ey=end.y-last.y
  const startScale=segments*(sx*sx+sy*sy),endScale=segments*(ex*ex+ey*ey)
  const spans=arc.slice(1).map((p,k)=>{
    const q=arc[k],dx=p.x-q.x,dy=p.y-q.y
    const length=Math.hypot(dx,dy)
    return {q,dx,dy,length,inverse:length?1/(length*length):0}
  })
  return (gx:number,gy:number,along:number,edge:number,band:number)=>{
    // 같은 하천의 먼 선분도 비슷하게 가까울 때만 투영을 바꾼다.
    let competing=0
    for(let k=0;k<segments;k++){
      const {q,dx,dy,length,inverse}=spans[k],x=gx-q.x,y=gy-q.y
      const foot=(x*dx+y*dy)*inverse,u=clamp(foot,0,1),t=(k+u)/segments
      const apart=smoothUnit(Math.abs(t-along)*segments-2)
      if(!apart)continue
      const overhang=Math.abs(foot-u)*length
      if(overhang>=band)continue
      const gap=Math.hypot(x-u*dx,y-u*dy)-radiusAt(t)-edge
      if(gap>=band)continue
      competing=Math.max(competing,apart*smoothUnit(2-2*Math.max(gap,overhang)/band))
      if(competing===1)break
    }
    if(!competing)return along
    const x=gx-start.x,y=gy-start.y,axis=clamp((x*dx+y*dy)/chord2,0,1)
    let tangent=axis
    if(axis<.5&&startScale>0)tangent=(x*sx+y*sy)/startScale
    if(axis>=.5&&endScale>0)tangent=1+((gx-end.x)*ex+(gy-end.y)*ey)/endScale
    return mix(along,clamp(mix(tangent,axis,smoothUnit(4*Math.min(axis,1-axis)-1)),0,1),competing)
  }
}

// 각 변의 굴곡과 폭은 두 끝의 세계 주소로 결정한다. 모든 지역이 같은 선을 잘라 쓴다.
function rasterChannels(a:ContinentalAtlas,x0:number,y0:number,w:number,h:number,density:number){
  const proximity=new Float32Array(w*h).fill(Infinity),owner=new Int32Array(w*h).fill(-1),radius=new Float32Array(w*h)
  const stage=new Float32Array(w*h),flow=new Float32Array(w*h),innerBend=new Float32Array(w*h)
  const valleyFloor=new Float32Array(w*h).fill(Infinity)
  const springWeight=(a.settings.terrainVersion??0)>=10?new Float32Array(w*h):undefined
  const banks=(a.settings.terrainVersion??0)>=7?{tangentX:new Float32Array(w*h),tangentY:new Float32Array(w*h),along:new Float32Array(w*h),floor:new Float32Array(w*h),access:new Float32Array(w*h),datum:new Float32Array(w*h),lateral:new Float32Array(w*h),neighbor:new Int32Array(w*h).fill(-1),waterbed:new Float32Array(w*h).fill(Infinity)}:undefined
  const sectionAt=(a.settings.terrainVersion??0)>=9?channelTerrain:reachValue
  const reach=density*.78
  const cells=new Set<number>(),middle={x:(x0+w/2)/density,y:(y0+h/2)/density}
  for(let y=Math.floor(y0/density)-2;y<=Math.floor((y0+h)/density)+2;y++)
    for(let x=Math.floor(x0/density)-2;x<=Math.floor((x0+w)/density)+2;x++)cells.add(regionCell(a,x+.5,y+.5))
  for(const i of cells){
    const next=a.downstream[i]
    if(!a.rivers.active[i]||next<0)continue
    const r1=riverRadius(a,i,density),r2=riverRadius(a,next,density)
    const bed=banks?reachBed(a,i):undefined
    // 물가 보간에 쓰는 이웃 두 도트까지는 하도의 실제 횡단면을 유지한다.
    const bankLimit=bed&&(a.settings.terrainVersion??0)>=10?outerBankWidth(bed)+2/DETAIL:Infinity
    const bankBlend=Math.max(r1,r2)/density
    // 평수위의 실제 반폭으로 발원부 길이를 정해 좁은 개울은 더 일찍 원래 폭으로 이어진다.
    const sourceBanks=springWeight&&bed&&a.rivers.incoming[i]===0?sectionFootprint(bed.start,.22):null
    const tipLength=sourceBanks?(sourceBanks[0]+sourceBanks[1])*density*.5:0
    const tipRadius=sourceBanks?Math.max(...sourceBanks)*density:0
    const grade=Math.max(0,a.rivers.head[i]-a.rivers.head[next])
    const alluvial=clamp(1-grade*6-Math.max(0,a.rivers.head[i])*.9,0,1)
    for(const start of images(a,channelAnchor(a,i),middle)){
      if(Math.abs(start.x-middle.x)>w/(2*density)+2||Math.abs(start.y-middle.y)>h/(2*density)+2)continue
      const before=a.rivers.primary[i]
      const arc:Point[]=[start]
      visitChannelArc(a,i,start,(x,y)=>arc.push({x,y}))
      if(arc.length<2)continue
      const radiusAt=(t:number)=>mix(r1,r2,t)*(before<0?Math.min(1,.12+t*1.2):1)
      const project=Number.isFinite(bankLimit)?slopeProjection(arc,t=>radiusAt(t)/density):undefined
      let px=start.x*density,py=start.y*density,prevX=0,prevY=0
      let tipX=0,tipY=0
      for(let k=1;k<arc.length;k++){
        const qx=arc[k].x*density,qy=arc[k].y*density
        const maxR=Math.max(r1,r2)+reach,ax=qx-px,ay=qy-py,den=ax*ax+ay*ay
        if(tipLength&&k===1&&den){const length=Math.sqrt(den);tipX=ax/length;tipY=ay/length}
        const curvature=clamp((prevX*ay-prevY*ax)/(Math.sqrt(den)||1)*6,-1,1)
        const xMin=Math.max(x0,Math.floor(Math.min(px,qx)-maxR)),xMax=Math.min(x0+w-1,Math.ceil(Math.max(px,qx)+maxR))
        const yMin=Math.max(y0,Math.floor(Math.min(py,qy)-maxR)),yMax=Math.min(y0+h-1,Math.ceil(Math.max(py,qy)+maxR))
        for(let y=yMin;y<=yMax;y++)for(let x=xMin;x<=xMax;x++){
          const u=den?clamp(((x+.5-px)*ax+(y+.5-py)*ay)/den,0,1):0
          const ex=x+.5-px-u*ax,ey=y+.5-py-u*ay,dist2=ex*ex+ey*ey
          if(dist2>maxR*maxR)continue
          const along=(k-1+u)/12
          const dist=Math.sqrt(dist2),rad=radiusAt(along),edge=dist-rad
          const n=(y-y0)*w+x-x0
          if(edge>reach)continue
          const waterLevel=mix(a.rivers.head[i],a.rivers.head[next],along)
          const bank=edge/density,t=Math.max(0,bank)/(.23+.22*alluvial+rad/density),t2=t*t
          const floor=waterLevel-.017-.048*(1-alluvial)+.24*Math.min(0,bank)+.12*t2+.95*t2*t2
          if(floor<valleyFloor[n])valleyFloor[n]=floor
          if(Math.fround(edge)<proximity[n]||(Math.fround(edge)===proximity[n]&&i<owner[n])){
            if(banks&&bed){
              const lateral=(ey*ax-ex*ay>=0?1:-1)*start.flip*dist/density
              const length=Math.sqrt(den)||1
              banks.tangentX[n]=ax/length;banks.tangentY[n]=ay/length
              let station=along
              if(project&&Math.abs(lateral)>bankLimit){
                const slope=project((x+.5)/density,(y+.5)/density,along,edge/density,bankLimit)
                station=mix(along,slope,smoothUnit((Math.abs(lateral)-bankLimit)/bankBlend))
              }
              banks.lateral[n]=lateral;banks.along[n]=station;banks.datum[n]=mix(bed.start.datum,bed.end.datum,station)
              banks.floor[n]=sectionAt(bed,station,lateral)
              banks.access[n]=Math.abs(lateral)>bankSpan?Infinity:sectionAt(bed,station,lateral,'access')
              if(springWeight)springWeight[n]=0
              if(springWeight&&tipLength){
                const dx=x+.5-start.x*density,dy=y+.5-start.y*density
                const advance=dx*tipX+dy*tipY
                if(advance<tipLength&&dx*dx+dy*dy<4*tipRadius*tipRadius){
                  // 굽은 수로의 양안도 발원점의 같은 축에서 거리를 잰다.
                  const spring=smoothUnit(1-advance/tipLength)*smoothUnit(2-Math.hypot(dx,dy)/tipRadius)
                  const upslope=Math.max(0,-advance)/density
                  const flank=Math.abs(lateral)/bed.start.radius
                  const rise=spring*(.221+.22*flank+2*upslope)
                  banks.floor[n]+=rise;banks.access[n]+=rise
                  springWeight[n]=spring
                }
              }
            }
            proximity[n]=edge;owner[n]=i;radius[n]=rad
            stage[n]=waterLevel
            flow[n]=mix(a.runoff[i],Math.max(0,a.runoff[next]),along)
            innerBend[n]=curvature*Math.sign(ax*ey-ay*ex)
          }
        }
        const length=Math.sqrt(den)||1
        prevX=ax/length;prevY=ay/length;px=qx;py=qy
      }
    }
  }
  return {proximity,owner,radius,stage,flow,innerBend,valleyFloor,banks,springWeight}
}
function cubic(a:number,b:number,c:number,d:number,t:number){
  return b+.5*t*((c-a)+t*((2*a-5*b+4*c-d)+t*(3*(b-c)+d-a)))
}
function cubicSlope(a:number,b:number,c:number,d:number,t:number){
  return .5*((c-a)+t*(2*(2*a-5*b+4*c-d)+3*t*(3*(b-c)+d-a)))
}
// 인접한 두 해저 구간이 격자 중심의 접선을 공유한다. 얕은 대륙붕에 보간 오버슈트가 생기지 않는다.
function shelfSlope(left:number,right:number){
  return left*right>0?2*left*right/(left+right):0
}
function shelfCurve(a:number,b:number,c:number,d:number,t:number){
  const delta=c-b,linear=b+t*delta
  // 칸 사이 가운데 절반은 기존 직선 단면이다. 양끝에서만 접선 차이를 제곱 가중치로 흡수한다.
  if(t<.25)return linear+(shelfSlope(b-a,delta)-delta)*t*(1-4*t)**2
  if(t>.75)return linear+(delta-shelfSlope(delta,d-c))*(1-t)*(4*t-3)**2
  return linear
}
const rockColors=[[143,145,138],[174,148,109],[125,120,137],[120,97,84]]
const dryBedrockCache=new WeakMap<ContinentalAtlas,Uint8Array>()
/** 호저·해빈을 구성하는 네 모서리는 기존 단면을 유지하고 그 바깥 한 칸에서 내륙 암면으로 이어진다. */
function dryBedrockCorners(a:ContinentalAtlas,lakes:Int32Array){
  const cached=dryBedrockCache.get(a)
  if(cached)return cached
  const dry=new Uint8Array(a.water.length)
  for(let i=0;i<dry.length;i++){
    if(a.marine[i]||lakes[i]>=0)continue
    dry[i]=1
    gridNeighbors(i,a.width,a.height,j=>{if(a.marine[j]||lakes[j]>=0)dry[i]=0},a.spherical)
  }
  dryBedrockCache.set(a,dry)
  return dry
}
/** 구역 또는 임의 크기의 창을 개별 생성해도 겹친 픽셀은 동일하다. */
export function regionPatch(a:ContinentalAtlas,left:number,topEdge:number,width:number,rows:number,geology=false,density=DETAIL,abiotic=false){
  // 그림자 계산에 필요한 이웃 표본을 청크 밖에서도 같은 세계 좌표로 읽는다.
  const x0=left-1,y0=topEdge-1,w=width+2,h=rows+2
  const {proximity,owner,radius,stage,flow,innerBend,valleyFloor,banks,springWeight}=rasterChannels(a,x0,y0,w,h,density)
  const rgba=new Uint8ClampedArray(width*rows*4),rock=new Uint8Array(w*h),height=new Float32Array(w*h)
  const land=new Uint8Array(w*h),waterKind=new Uint8Array(w*h)
  const waterDepth=new Float32Array(w*h),shoreLevel=new Float32Array(w*h),normalEast=new Float32Array(w*h),normalNorth=new Float32Array(w*h)
  const values=new Float64Array(4),scale=a.width/TAU,seed=a.detailSeed
  const structures=geologicDetail(a),lod=detailWeights(Math.PI*6371/(a.height*density))
  const detailedTerrain=(a.settings.terrainVersion??0)>=9
  const soilUnderRock=detailedTerrain&&abiotic&&!!a.geology
  const lakeSource=detailedTerrain?lakeShores(a).source:undefined
  const dryBedrock=lakeSource&&structures?dryBedrockCorners(a,lakeSource):undefined
  let shelfLight:ReturnType<typeof regionalShelfLight>|undefined
  const corner=new Int32Array(4),weightAt=new Float64Array(4)
  const rowZ=new Float64Array(4),rowDx=new Float64Array(4),shelfRows=new Float64Array(4)
  const cosLon=new Float64Array(w),sinLon=new Float64Array(w)
  for(let x=0;x<w;x++){
    const lon=TAU*((mod(x0+x+.5,a.width*density)/density)/a.width-.5)
    cosLon[x]=Math.cos(lon);sinLon[x]=Math.sin(lon)
  }
  for(let y=0;y<h;y++){
    const gy=(y0+y+.5)/density,baseY=Math.floor(gy-.5),fy=gy-.5-baseY
    const top=regionRow(a,baseY),bottom=regionRow(a,baseY+1),lat=Math.PI*(.5-gy/a.height)
    const circle=Math.cos(lat)*scale,sy=Math.sin(lat)*scale
    const reliefRows=[regionRow(a,baseY-1),top,bottom,regionRow(a,baseY+2)]
    for(let x=0;x<w;x++){
      const n=y*w+x,gx=(x0+x+.5)/density,sx=cosLon[x]*circle,sz=sinLon[x]*circle
      const grain=regionNoise(sx*3.7,sy*3.7,sz*3.7,seed),fold=regionNoise(sx*.83,sy*.83,sz*.83,seed+47)
      const tex=regionNoise(sx*11,sy*11,sz*11,seed+15)
      let wet=0,lake=0,rain=0,heat=0,seaWeight=0,lakeWeight=0,seaCell=-1,lakeCell=-1
      let marineFloor=0,inland=0,lowCoast=0,coarseHeight=0
      for(let j=0;j<4;j++){
        const row=reliefRows[j],base=row.y*a.width,xx=gx-.5+row.shift,b=Math.floor(xx),f=xx-b
        const v0=a.elevation[base+mod(b-1,a.width)],v1=a.elevation[base+mod(b,a.width)]
        const v2=a.elevation[base+mod(b+1,a.width)],v3=a.elevation[base+mod(b+2,a.width)]
        rowZ[j]=cubic(v0,v1,v2,v3,f);rowDx[j]=cubicSlope(v0,v1,v2,v3,f)
        if(a.margin)shelfRows[j]=shelfCurve(v0,v1,v2,v3,f)
      }
      let z=cubic(rowZ[0],rowZ[1],rowZ[2],rowZ[3],fy)
      const dx=cubic(rowDx[0],rowDx[1],rowDx[2],rowDx[3],fy)
      const dy=cubicSlope(rowZ[0],rowZ[1],rowZ[2],rowZ[3],fy)
      values.fill(0)
      for(let j=0;j<2;j++){
        const r=j?bottom:top,xx=gx-.5+r.shift,bx=Math.floor(xx),fx=xx-bx,wy=j?fy:1-fy
        const p=r.y*a.width+mod(bx,a.width),q=r.y*a.width+mod(bx+1,a.width)
        for(let k=0;k<2;k++){
          const i=k?q:p,weight=wy*(k?fx:1-fx)
          rain+=a.rain[i]*weight;heat+=a.temperature[i]*weight
          if(banks&&a.marine[i]&&weight>seaWeight){seaWeight=weight;seaCell=i}
          if(banks&&a.water[i]===2&&weight>lakeWeight){lakeWeight=weight;lakeCell=i}
          if(detailedTerrain){
            corner[j*2+k]=i;weightAt[j*2+k]=weight
            if(a.marine[i])marineFloor+=weight*Math.min(-.1,a.elevation[i]*5500)
            if(dryBedrock)inland+=weight*dryBedrock[i]
            if(a.margin){
              coarseHeight+=weight*a.elevation[i]
              if(!a.marine[i]&&a.coast[i]===1&&!a.closed[a.outlet[i]])
                lowCoast+=weight*clamp(1-Math.abs(a.elevation[i])*4800/85,0,1)
            }
          }
          wet+=a.marine[i]*weight;lake+=Number(lakeSource?lakeSource[i]>=0:a.water[i]===2)*weight
          const blend=a.contact[i]
          values[a.province[i]]+=weight*(1-blend);values[a.secondProvince[i]]+=weight*blend
        }
      }
      let sum=0
      for(let k=0;k<4;k++){values[k]*=1+(k%2?1:-1)*fold*.52+(k<2?1:-1)*grain*.18;sum+=values[k]}
      for(let k=0;k<4;k++)values[k]/=sum
      let dominant=0
      for(let k=1;k<4;k++)if(values[k]>values[dominant])dominant=k
      rock[n]=dominant
      const slope=Math.hypot(dx,dy),edge=proximity[n],coastWarp=shorelineOffset(fold,grain,a.orbital)
      const ridges=ridgeRelief(sx,sy,sz,seed,fold,grain,detailedTerrain)
      z+=ridges*reliefAmplitude(z,slope)
      const outcrop=clamp((slope-.06)*2+Math.max(0,z-.16)*.65+.42*grain,0,1)
      const bedding=z*24+.60*fold+.22*grain,layer=bedding-Math.floor(bedding)
      const cleft=Math.max(0,1-Math.abs(grain+.36*fold)*6)*clamp((fold+tex*.20+.1)*3,0,1)
      const shelf=(clamp((layer-.46)*8,0,1)-layer)*values[1]
      // 단면의 단위는 대륙 격자 한 칸이다. 표본을 늘려도 강폭과 골짜기의 위치는 같다.
      const bank=edge/density,halfWidth=radius[n]/density
      // 내륙 암면은 지질 구조와 절리를 따른다. 수로·물가의 기존 바닥에만 예전 미세 기복을 이어 준다.
      const shoulder=clamp((bank-bankSpan)/(.78-bankSpan),0,1)
      const inlandFace=inland*inland*(3-2*inland)*shoulder*shoulder*(3-2*shoulder)
      z+=outcrop*(.022*grain+.004*tex-.020*cleft*cleft*(1-inlandFace)+.018*shelf)
      const lowland=clamp(1-slope*6-Math.max(0,stage[n])*.9,0,1)
      const valleyWidth=.28+.25*lowland+halfWidth
      const modeled=banks&&owner[n]>=0&&Number.isFinite(banks.access[n])
      const spring=modeled&&springWeight?springWeight[n]:0
      if(structures){
        const dry=landDetailWeight(Math.max(wet,lake)+coastWarp,z)
        // 하천 단면은 수리 계산에서 공급한다. 완충 구간에서도 어깨가 서서히 이어진다.
        const outside=owner[n]<0?1:clamp((Math.abs(banks?.lateral[n]??0)-bankSpan)/.21,0,1)
        if(dry>0&&outside>0)z+=dry*outside*outside*(3-2*outside)*structures(gx,gy,sx/scale,sy/scale,sz/scale,lod)/4800
      }
      const apron=detailedTerrain?.245+.055*fold+.025*grain:.15
      if(banks&&owner[n]>=0&&Math.abs(banks.lateral[n])<bankSpan+apron){
        const m=banks.datum[n]+banks.floor[n],bankZ=m/(m<0?5500:4800)
        const shoulder=clamp((Math.abs(banks.lateral[n])-bankSpan)/apron,0,1)
        z=mix(bankZ,Math.min(z,valleyFloor[n]),detailedTerrain?shoulder*shoulder*(3-2*shoulder):shoulder*shoulder)
      }else z=Math.min(z,valleyFloor[n])
      const shoreScale=22+Math.min(1,slope*4)*200
      const shore=detailedTerrain?shoreTerrain(a,corner,weightAt,wet,lake,Math.round(coastWarp*1100)/1100):null
      if(shore&&!modeled){
        let share=clamp((wet+lake)*8,0,1)
        const bed=shore.bed/(shore.bed<0?5500:4800)
        if(a.margin&&shore.marine&&!shore.kind){
          // 낮은 사구·갯벌의 중심을 암반용 세부 높이로 파내지 않는다.
          share=Math.max(share,lowCoast)
          // 조석이 닿는 단면은 유지하고, 수백 m 위쪽에는 본래의 지질 기복을
          // 점차 돌려준다. 해양 표본의 마지막 격자행을 따라 절벽이 평평해지지 않는다.
          const rise=clamp((Math.min(z*4800,shore.bed)-18)/440,0,1)
          share*=1-rise*rise*(3-2*rise)
        }
        if(!shore.kind&&shore.dryBlend!==undefined){
          const level=shore.surface/(shore.surface<0?5500:4800)
          z=mix(level,Math.max(z,level)+shore.dryBlend*Math.min(0,z-level),shore.dryBlend)
        }else z=mix(z,bed,share*share*(3-2*share))
      }else if(a.margin&&lowCoast>0&&!shore&&!modeled){
        z=mix(z,coarseHeight,lowCoast*lowCoast*(3-2*lowCoast))
      }
      const sea=shore?shore.kind===1:detailedTerrain?wet>=1-1e-9:wet+coastWarp>.5
      let seaBed=shore?.bed??marineFloor
      if(a.margin&&sea){
        // 해빈 단면에서 연속 곡면으로 넘어간다. 조간대의 기준 높이와 수역 경계는 그대로 쓴다.
        const submergence=clamp((-seaBed-16)/64,0,1),offshore=clamp(2*wet-1,0,1)
        const blend=submergence*submergence*(3-2*submergence)*offshore*offshore*(3-2*offshore)
        const floor=Math.min(-.1,5500*shelfCurve(shelfRows[0],shelfRows[1],shelfRows[2],shelfRows[3],fy))
        z=mix(shore?z:seaBed/5500,floor/5500,blend)
        seaBed=mix(seaBed,floor,blend)
      }
      height[n]=z
      if(!x||!y||x===w-1||y===h-1)continue
      const pond=shore?shore.kind===2:!detailedTerrain&&lake+coastWarp>.5
      // 해안선 양쪽의 세부 표본에 국지 해빈 단면을 붙인다. 급경사에서는 조간대가 좁다.
      shoreLevel[n]=shore?.marine?shore.bed:wet>.005&&wet<.995?(.5-wet-coastWarp)*shoreScale:sea?-1000:1000
      const channel=banks?modeled&&banks.access[n]<.22:edge<=0
      const waterCell=shore?.source??(sea?seaCell:detailedTerrain?-1:pond?lakeCell:seaWeight>lakeWeight?seaCell:lakeCell)
      if(banks&&waterCell>=0){
        banks.neighbor[n]=waterCell
        if(a.margin&&sea)banks.waterbed[n]=seaBed
        else if(shore)banks.waterbed[n]=shore.bed
        else if(a.marine[waterCell]){
          const shore=(.5-wet-coastWarp)*shoreScale
          banks.waterbed[n]=detailedTerrain?marineBed(shore,wet,marineFloor/wet):wet>.99?Math.min(-.1,a.elevation[waterCell]*5500):shore
        }else{
          const z=a.elevation[waterCell],spill=a.spill[waterCell],sill=spill*(spill<0?5500:4800)
          const lakeFloor=z*(z<0?5500:4800)
          banks.waterbed[n]=Math.max(lakeFloor,sill+(.5-lake-coastWarp)*Math.max(2,2*(sill-lakeFloor)))
        }
      }
      land[n]=Number(!(sea||pond||channel))
      waterKind[n]=sea?1:pond?2:channel?3:0
      let r:number,g:number,b:number
      if(sea||pond||channel){
        const meters=a.margin&&sea?-seaBed:shore&&(sea||pond)?shore.surface-shore.bed:undefined
        const depth=meters!==undefined?1-1/(1+meters/16):sea?clamp((wet-.48)*1.25-z*.24,0,1):pond?.46:clamp(-edge/Math.max(1,radius[n]),0,1)*.72
        waterDepth[n]=depth
        let d=a.margin&&sea?depth:Math.floor(depth*8)/8
        if(a.margin&&sea&&!abiotic){
          shelfLight??=regionalShelfLight(a,left,topEdge,width,rows,density)
          // 바닥빛은 실제 만·곶을 따라 뻗는 대륙붕 안에서 드러나고 깊은 해저 골에서 약해진다.
          const transmission=shelfLight(x-1,y-1)
          d=1-transmission*(.76+.24*(1-depth))
        }
        r=88-49*d;g=151-49*d;b=147-26*d
        if(grain>.31&&tex>.02){r+=12;g+=12;b+=8}
      }else if(geology){
        r=0;g=0;b=0
        if(a.geology){
          const color=lithologies[a.geology.lithology[regionCell(a,gx,gy)]].rgb
          r=color[0];g=color[1];b=color[2]
        }else for(let k=0;k<4;k++){r+=values[k]*rockColors[k][0];g+=values[k]*rockColors[k][1];b+=values[k]*rockColors[k][2]}
      }else{
        const exposed=Math.round(9*clamp((slope-.085)*3.1+z*.35+(1-rain)*.13+grain*.45,0,1))/9
        const dry=clamp(.86-rain+fold*.35,0,1)
        let red=0,green=0,blue=0
        for(let k=0;k<4;k++){red+=values[k]*rockColors[k][0];green+=values[k]*rockColors[k][1];blue+=values[k]*rockColors[k][2]}
        r=mix(abiotic?149+39*dry:106+59*dry,red,exposed);g=mix(abiotic?132+21*dry:139+12*dry,green,exposed);b=mix(abiotic?109+18*dry:94+15*dry,blue,exposed)
        // 자연색 관측에는 흙 바탕을 둔다. 그 위에 위치별 실제 암종의 노출량과 퇴적물이 합성된다.
        if(soilUnderRock){r=148+25*dry;g=134+16*dry;b=112+11*dry}
        const beach=shore?Math.abs(shore.bed-shore.surface)<2.5:Math.max(wet+coastWarp,lake+coastWarp)>.38
        const bar=modeled&&banks?banks.floor[n]<.41+fold*.3+grain*.24-.31*spring:
          bank<.009+Math.max(0,innerBend[n])*(.026+halfWidth*.65)*lowland+grain*.012
        if(beach||bar){
          const pebble=tex>.22?14:tex<-.18?-14:0
          r=173+grain*17+pebble;g=165+grain*15+pebble;b=134+grain*12+pebble
        }
        else if((modeled&&banks?banks.floor[n]<.85+grain*.4:z-stage[n]<.04&&bank<valleyWidth*.40)&&fold>-.2){
          const stain=spring&&banks?1-spring*clamp((banks.floor[n]-.22)/.5,0,1):1
          r-=12*stain;g+=3*stain;b-=8*stain
        }
        if(!beach&&!bar&&!soilUnderRock){
          const ledge=slope>.09&&fold+.5*grain>.14
          if(ledge){
            const band=values[1]>.4&&layer<.19?12:tex>.24?6:0
            r=mix(r,red,.65)+band;g=mix(g,green,.65)+band;b=mix(b,blue,.65)+band
          }
          else if(fold+grain*.65>.12){const tone=grain>.08?7:14;r-=tone;g-=tone*.45;b-=tone*.72}
        }
        if(a.margin&&shore?.marine&&!modeled&&shore.bed>=0&&shore.bed<16){
          const m=a.margin
          let stony=0,coarse=0,fine=0
          for(let k=0;k<4;k++)if(a.marine[corner[k]]){
            stony+=weightAt[k]*m.rock[corner[k]];coarse+=weightAt[k]*m.gravel[corner[k]];fine+=weightAt[k]*m.mud[corner[k]]
          }
          const color=coastMaterial(stony/wet,coarse/wet,fine/wet,grain,tex)
          const blend=clamp(1-shore.bed/(4+9*stony/wet+3*fold),0,1)
          r=mix(r,color[0],blend);g=mix(g,color[1],blend);b=mix(b,color[2],blend)
        }
        if(!abiotic&&heat<0&&z>.2&&fold+(.1-heat*.04)>.35){r=205;g=212;b=194}
        const shade=soilUnderRock?Math.round(fold*3+grain*2):Math.floor(fold*7+grain*4+tex)*2
        r+=shade;g+=shade;b+=shade
      }
      if(spring&&banks&&!sea&&!pond&&!geology){
        // 평수면에 닿는 젖은 흙을 양쪽에서 공유한다. 마른 사면에서는 수면과의 높이 차로 사라진다.
        const above=banks.floor[n]-.22
        const seep=spring*clamp(1-Math.abs(above)/(above>0?.17:.12),0,1)
        r=mix(r,103+grain*12,seep);g=mix(g,133+grain*10,seep);b=mix(b,99+grain*8,seep)
      }
      const p=4*((y-1)*width+x-1)
      const quantum=a.margin&&sea?1:3
      rgba[p]=Math.round(r/quantum)*quantum;rgba[p+1]=Math.round(g/quantum)*quantum;rgba[p+2]=Math.round(b/quantum)*quantum;rgba[p+3]=255
    }
  }
  function interior<T extends Float32Array|Int32Array|Uint8Array>(values:T):T{
    for(let y=0;y<rows;y++){
      const start=(y+1)*w+1
      values.copyWithin(y*width,start,start+width)
    }
    return values.subarray(0,width*rows) as T
  }
  for(let y=1;y<h-1;y++){
    const north=Math.cos(Math.PI*(.5-(y0+y+.5)/(density*a.height)))<0?-1:1
    for(let x=1;x<w-1;x++){
      const n=y*w+x
      if(!land[n]&&!(banks&&waterKind[n]===3)&&!(a.margin&&waterKind[n]===1))continue
      const east=(height[n+1]-height[n-1])*density*.5
      const south=(height[n+w]-height[n-w])*density*.5*north
      normalEast[n]=east;normalNorth[n]=-south
      // 심해에서는 바닥 경사가 수면색에 미치는 영향이 줄어든다.
      const relief=clamp(-(east*.65+south)*75,-40,40)
      const light=abiotic&&!geology?0:a.margin&&waterKind[n]===1?relief*(1-waterDepth[n])*(abiotic?1:.16):5*Math.round(relief/5)
      const p=4*((y-1)*width+x-1)
      for(let c=0;c<3;c++)rgba[p+c]+=light
    }
  }
  const bank=banks?{tangentX:interior(banks.tangentX),tangentY:interior(banks.tangentY),along:interior(banks.along),floor:interior(banks.floor),access:interior(banks.access),datum:interior(banks.datum),lateral:interior(banks.lateral),neighbor:interior(banks.neighbor),waterbed:interior(banks.waterbed)}:undefined
  return {rgba,bank,grid:{left,top:topEdge,width,density},owner:interior(owner),proximity:interior(proximity),radius:interior(radius),
    rock:interior(rock),height:interior(height),stage:interior(stage),flow:interior(flow),waterKind:interior(waterKind),
    waterDepth:interior(waterDepth),shoreLevel:interior(shoreLevel),normalEast:interior(normalEast),normalNorth:interior(normalNorth)}
}
