import type { ContinentalAtlas } from './continental.ts'
import { elevationMeters } from './abiotic-terrain.ts'
import { foreshoreBed } from './continental-margin.ts'
import { landBalance } from './balance.ts'
import { direction,gridNeighbors,mod,rowWeights,TAU } from './sphere.ts'
import { regionNoise,regionRow,shorelineOffset } from './region.ts'

const smooth=(x:number)=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t)}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t

/** 해수 표본이 끝나는 육지에서도 해빈 단면의 육지 쪽 끝 높이를 이어 쓴다. */
export function inlandCoastLevel(a:ContinentalAtlas,gx:number,gy:number,fullCoverM:number){
  const row=Math.floor(gy-.5),fy=gy-.5-row
  function landLevel(i:number){
    const z=elevationMeters(a.elevation[i])
    if(a.coast[i]!==1)return Math.max(fullCoverM,z)
    return z<.1?Math.max(.1,elevationMeters(a.spill[i])):z
  }
  function rowLevel(y:number){
    const r=regionRow(a,y),xx=gx-.5+r.shift,x=Math.floor(xx),base=r.y*a.width
    return mix(landLevel(base+mod(x,a.width)),landLevel(base+mod(x+1,a.width)),xx-x)
  }
  return mix(rowLevel(row),rowLevel(row+1),fy)
}

/** 해안 저지대가 같은 물과 이어질 때만 바닥을 넘어 물이 들어온다. */
export function reachesShore(a:ContinentalAtlas,tidalConnected:Uint8Array,cell:number,source:number,bed:number){
  const marine=!!a.marine[source],limit=(marine?0:elevationMeters(a.spill[source]))+2.3
  if(bed>limit)return false
  if(marine)return !a.closed[a.outlet[cell]]&&!!(a.marine[cell]||tidalConnected[cell]||a.margin?.land[source]===cell)
  if((a.settings.terrainVersion??0)<9)return a.water[cell]===2||a.downstream[cell]===source
  const lakes=lakeShores(a)
  return lakes.basin[cell]===lakes.basin[source]||a.downstream[cell]===source
}

/** 해안 단면을 같은 네 칸에서 보간한 외해 수심으로 잇는다. */
export function marineBed(shore:number,seaShare:number,offshore:number){
  return mix(shore,Math.min(-.1,offshore),smooth((seaShare-.58)/.42))
}

/** 모서리로 연결된 해협은 중앙에 통로를 두고, 격자 꼭짓점에서는 보정량이 사라진다. */
function diagonalStrait(a:number,b:number,c:number,d:number,w0:number,w1:number,w2:number,w3:number){
  if(a===d&&b===c&&a!==b)return .26*16*(a?w0*w3:w1*w2)
  return 0
}

/** 해수와 수위가 다른 호수 사이에서 두 바닥이 같은 분수령을 공유한다. */
function coastalDivide(sea:number,lake:number,warp:number,bridge:number,oceanFloor:number,lakeFloor:number,sill:number,shoreScale:number){
  const influence=smooth((sea+lake-.63)/.32)*smooth(Math.min(sea,lake)/.18)*smooth((Math.abs(sill)-2)/24)
  if(!influence)return null
  const s=sea/(lake+sea)+bridge+.42*warp,marine=s>=.5
  const crest=Math.max(sill,0)+2+shoreScale*.06
  const section=mix(crest,marine?oceanFloor:lakeFloor,smooth(2*Math.abs(s-.5)))
  const edge=marine?marineBed((.5-sea-warp)*shoreScale,sea,oceanFloor)
    :Math.max(lakeFloor,sill+(.5-lake-warp)*Math.max(2,2*(sill-lakeFloor)))
  const bed=mix(edge,section,influence)
  const shoreLevel=marine?0:sill
  return {bed,marine,kind:bed<shoreLevel?(marine?1:2):0,influence,shoreLevel}
}

type LakeShores={source:Int32Array;basin:Int32Array;gain:Float64Array;small:Map<number,{east:number;south:number}>}
const mapped=new WeakMap<ContinentalAtlas,{model:LakeShores;volumes:number[];balanced:boolean}>()

/** 같은 넘침턱 아래로 연결된 얕은 호변도 포함한다. 저장량은 본래 호수 칸에서만 읽는다. */
function lakeBasins(a:ContinentalAtlas){
  const cached=mapped.get(a);if(cached)return cached
  const n=a.water.length,source=new Int32Array(n).fill(-1),basin=new Int32Array(n).fill(-1)
  const area=rowWeights(a.height),volumes:number[]=[],queue:number[]=[],singles:number[]=[]
  for(let i=0;i<n;i++)if(a.water[i]===2&&basin[i]<0){
    const id=volumes.length,cells=[i];source[i]=i;basin[i]=id;let volume=0
    for(const j of cells){
      volume+=area[Math.floor(j/a.width)]*(elevationMeters(a.spill[j])-elevationMeters(a.elevation[j]))
      queue.push(j)
      gridNeighbors(j,a.width,a.height,k=>{
        if(a.water[k]===2&&basin[k]<0&&Math.abs(a.spill[k]-a.spill[j])<2.1*landBalance.drainageGrade){
          source[k]=k;basin[k]=id;cells.push(k)
        }
      },a.spherical)
    }
    volumes.push(volume)
    if(cells.length===1)singles.push(i)
  }
  for(const j of queue)gridNeighbors(j,a.width,a.height,k=>{
    if(source[k]>=0||a.marine[k]||a.elevation[k]>=a.spill[k]-.00002
      ||Math.abs(a.spill[k]-a.spill[j])>=2.1*landBalance.drainageGrade)return
    source[k]=source[j];basin[k]=basin[j];queue.push(k)
  },a.spherical)
  const shallow=new Set<number>()
  for(const i of queue)if(i!==source[i])shallow.add(source[i])
  const small=new Map<number,{east:number;south:number}>()
  for(const i of singles)if(!shallow.has(i)){
    const x=i%a.width,y=Math.floor(i/a.width)
    const sample=(dx:number,dy:number)=>{const r=regionRow(a,y+dy);return elevationMeters(a.elevation[r.y*a.width+mod(Math.floor(x+dx+r.shift),a.width)])}
    const east=sample(1,0)-sample(-1,0),south=sample(0,1)-sample(0,-1)
    const range=Math.max(60,Math.hypot(east,south))
    small.set(i,{east:east/range,south:south/range})
  }
  const model={source,basin,gain:new Float64Array(volumes.length).fill(1),small}
  const result={model,volumes,balanced:false}
  mapped.set(a,result);return result
}

export function lakeBedSources(a:ContinentalAtlas){return lakeBasins(a).model.source}
export function lakeShores(a:ContinentalAtlas){
  const basin=lakeBasins(a)
  if(!basin.balanced){
    if(basin.volumes.length)balanceLakes(a,basin.model,basin.volumes)
    basin.balanced=true
  }
  return basin.model
}

/**
 * 호수와 해안이 닿는 네 표본의 바닥을 m 단위로 복원한다. 표본의 위치와 수위는
 * 유역 모형에서 가져온다. 잠긴 면적을 확대하는 대신 이 바닥과 수면의 교선을 쓴다.
 */
function sampleShore(a:ContinentalAtlas,lakes:LakeShores,ids:ArrayLike<number>,w:ArrayLike<number>,sea:number,lake:number,warp:number,address=w){
  let ocean=-1,lakeCell=-1,oceanWeight=0,lakeWeight=0,sillSum=0
  for(let k=0;k<4;k++){
    const i=ids[k]
    if(a.marine[i]&&w[k]>0&&(w[k]>oceanWeight+1e-12||Math.abs(w[k]-oceanWeight)<=1e-12&&(ocean<0||i<ocean))){ocean=i;oceanWeight=w[k]}
    if(lakes.source[i]>=0){
      sillSum+=w[k]*elevationMeters(a.spill[lakes.source[i]])
      if(w[k]>0&&(w[k]>lakeWeight+1e-12||Math.abs(w[k]-lakeWeight)<=1e-12&&(lakeCell<0||lakes.source[i]<lakeCell))){
        lakeCell=lakes.source[i];lakeWeight=w[k]
      }
    }
  }
  const lakeSill=lake>0?sillSum/lake:0
  const diagonal=diagonalStrait(a.marine[ids[0]],a.marine[ids[1]],a.marine[ids[2]],a.marine[ids[3]],w[0],w[1],w[2],w[3])
  const marine=lakeCell<0||(ocean>=0&&sea/(sea+lake)+diagonal+.42*warp>=.5)
  const source=marine?ocean:lakeCell
  if(source<0)return null
  const surface=marine?0:elevationMeters(a.spill[source])
  let wet=0,relief=0,zSquare=0,sediment=0,oceanFloor=0,underRelief=0,split=0
  for(let k=0;k<4;k++){
    const i=ids[k],under=marine?!!a.marine[i]:lakes.basin[i]===lakes.basin[source]
    let z=elevationMeters(a.elevation[i])-surface
    if(under)z=Math.min(-.1,z)
    else if(lakes.source[i]>=0||a.marine[i])z=Math.max(2,Math.max(0,lakeSill)-surface+2)
    else if(z<.1)z=Math.max(.1,elevationMeters(a.spill[i])-surface)
    relief+=w[k]*z;zSquare+=w[k]*z*z;sediment+=w[k]*a.sediment[i]
    if(under){wet+=w[k];underRelief+=w[k]*z}
    if(a.marine[i])oceanFloor+=w[k]*Math.min(-.1,elevationMeters(a.elevation[i]))
  }
  const contrast=wet>1e-9&&wet<1-1e-9?Math.max(0,(relief-underRelief)/(1-wet)-underRelief/wet):0
  const reliefRange=Math.max(1,2*Math.sqrt(Math.max(0,zSquare-relief*relief))),between=4*wet*(1-wet)
  // 조밀한 세계 좌표의 굴곡은 원래 격자 중심에서 사라지고, 높은 사면에서 더 커진다.
  // 급한 해식애에서는 수평 후퇴도 큰 고도차를 만든다. 인접 두 격자의
  // 실제 낙차에 맞춰 해안 굴곡을 옮기고, 격자 중심에서 변위는 사라진다.
  relief-=warp*(a.margin&&marine?.86*reliefRange:Math.min(180,.46*reliefRange))*between
  if(diagonal>0&&marine){
    const x=w[1]+w[3],y=w[2]+w[3],across=Math.abs(a.marine[ids[0]]?x-y:x+y-1)
    // 대각선으로만 이어지는 해협의 안부에서도 외해까지 물이 통한다.
    const interior=smooth(9*Math.min(x,1-x,y,1-y))
    const trough=(across-.13)*Math.min(90,reliefRange)
    relief=mix(relief,Math.min(relief,trough),interior)
  }
  if(sea>1e-8&&lake>1e-8){
    let lakeFloor=0
    for(let k=0;k<4;k++)if(lakes.source[ids[k]]>=0)lakeFloor+=w[k]*elevationMeters(a.elevation[ids[k]])
    const divide=coastalDivide(sea,lake,warp,diagonal,oceanFloor/sea,lakeFloor/lake,lakeSill,22+Math.min(1,reliefRange/1200)*200)
    if(divide){split=divide.influence;relief=mix(relief,divide.bed-surface,split)}
  }
  // 완만하고 퇴적물이 많은 물가의 얕은 선반. 각 격자 중심 바닥과 깊은 물은 보존한다.
  const span=Math.min(120,.20*reliefRange),margin=1-smooth(Math.abs(relief)/span)
  const shelf=smooth(sediment/1.8)*(.90-.52*smooth(reliefRange/950))
  if(marine&&a.margin&&sea>0&&split<1){
    let rock=0,mud=0,gravel=0,latitude=0
    for(let k=0;k<4;k++)if(a.marine[ids[k]]){
      rock+=w[k]*a.margin.rock[ids[k]];mud+=w[k]*a.margin.mud[ids[k]];gravel+=w[k]*a.margin.gravel[ids[k]]
      latitude+=w[k]*Math.abs(Math.PI*(.5-(Math.floor(ids[k]/a.width)+.5)/a.height))
    }
    const grade=contrast/(20015/a.height*Math.max(.12,Math.sqrt(Math.abs(Math.cos(latitude/sea)))))
    relief=foreshoreBed(relief,rock/sea,mud/sea,gravel/sea,between*(1-split),grade)
  }else relief*=1-shelf*margin*between
  if(marine&&sea>.82&&!a.margin)relief=mix(relief,oceanFloor/sea,smooth((sea-.82)/.18))
  const pocket=!marine&&!sea?lakes.small.get(source):undefined
  if(pocket){
    // 표본이 하나인 호수는 네 모서리의 곱으로 닫으면 사각형이 된다.
    // 실제 사면의 방향으로 기운 방사형 호저를 기슭에서 주변 고도에 연결한다.
    let corner=0,cornerWeight=-1
    for(let k=0;k<4;k++)if(ids[k]===source&&w[k]>cornerWeight){corner=k;cornerWeight=w[k]}
    const upper=address[0]+address[1],lower=address[2]+address[3]
    const dx=(corner<2?(upper?address[1]/upper:0):(lower?address[3]/lower:0))-corner%2,dy=lower-(corner<2?0:1)
    const radius=Math.hypot(dx,dy)
    const radial=Math.max(0,Math.min(1,radius+(1-Math.min(1,radius))*(.40*(dx*pocket.east+dy*pocket.south)+radius*warp)))
    const weight=1-smooth(radial),depth=surface-elevationMeters(a.elevation[source])
    const hillside=wet<1-1e-9?Math.max(.1,(relief-underRelief)/(1-wet)):depth
    const bench=Math.max(depth*.55,Math.min(2*depth,.22*hillside+.6*depth))
    const section=bench+depth,bed=bench-weight*section
    return {source,marine,surface,bed:surface+bed,kind:bed<0?2:0,wet:weight,contrast:section,bench,upland:Math.max(.1,relief),dryBlend:0}
  }
  return {source,marine,surface,bed:surface+relief,kind:relief<0?(marine?1:2):0,wet,contrast:contrast*(1-split)}
}

const curved=new Float64Array(4)
function curvedWeights(w:ArrayLike<number>,warp:number){
  const upper=w[0]+w[1],lower=w[2]+w[3],x0=upper>0?w[1]/upper:0,x1=lower>0?w[3]/lower:0
  // 저지대의 국지 굴곡은 원점 위치를 보존하면서 급경사 물가의 방향도 바꾼다.
  const bend=Math.max(-.23,Math.min(.23,warp*.95)),y=lower-4*lower*(1-lower)*bend*.84
  let sum=0
  for(let k=0;k<4;k++){
    const x=k<2?x0:x1,dx=x+4*x*(1-x)*bend-k%2,dy=k<2?y:y-1
    const edge=Math.max(0,1-dx*dx-dy*dy)
    curved[k]=edge*edge;sum+=curved[k]
  }
  for(let k=0;k<4;k++)curved[k]/=sum
  return curved
}
function shorelineSample(a:ContinentalAtlas,model:LakeShores,ids:ArrayLike<number>,weights:ArrayLike<number>,sea:number,lake:number,warp:number){
  if(sea+lake<1e-9||sea>1-1e-9)return null
  if(sea>0)return sampleShore(a,model,ids,weights,sea,lake,warp)
  // 급사면의 격자 중심을 가로지를 때 등고선의 접선이 꺾이지 않는다.
  const w=curvedWeights(weights,warp)
  let wet=0
  for(let k=0;k<4;k++)if(model.source[ids[k]]>=0)wet+=w[k]
  return sampleShore(a,model,ids,w,sea,wet,warp,weights)
}
function curveShift(wet:number,contrast:number,gain:number){
  return contrast*(wet*gain/(1-wet+wet*gain)-wet)
}
export function shoreTerrain(a:ContinentalAtlas,ids:ArrayLike<number>,w:ArrayLike<number>,sea:number,lake:number,warp:number){
  if(sea+lake<1e-9||sea>1-1e-9)return null
  const lakes=lakeShores(a)
  return calibratedShore(lakes,shorelineSample(a,lakes,ids,w,sea,lake,warp))
}
function calibratedShore(lakes:LakeShores,p:ReturnType<typeof shorelineSample>){
  if(p&&!p.marine){
    p.bed-=curveShift(p.wet,p.contrast,lakes.gain[lakes.basin[p.source]])
    p.kind=p.bed<p.surface?2:0
    if(!p.kind&&p.bench!==undefined){
      // 노출 사면은 물가에서 주변 산지까지 남은 전 구간에 걸쳐 상승한다.
      p.dryBlend=Math.max(0,Math.min(1,(p.bed-p.surface)/p.bench))
      p.bed=p.surface+p.dryBlend*p.upland
    }
  }
  return p
}

/** 저장량 적분과 면적 관측에서 지역 화면과 같은 세계 좌표·호저·해빈 단면을 표본화한다. */
function shoreSampler(a:ContinentalAtlas,model:LakeShores,density:number,area:Float64Array,lakesOnly:boolean){
  const scale=a.width/TAU,ids=new Int32Array(4),weights=new Float64Array(4)
  return (i:number,visit:(p:ReturnType<typeof shorelineSample>,sea:number,unit:number)=>void)=>{
    const col=i%a.width,row=Math.floor(i/a.width)
    for(let py=0;py<density;py++){
      const gy=row+(py+.5)/density,by=Math.floor(gy-.5),fy=gy-.5-by
      const top=regionRow(a,by),bottom=regionRow(a,by+1),lat=Math.PI*(.5-gy/a.height)
      const circle=Math.cos(lat)*scale,sy=Math.sin(lat)*scale,unit=area[row*density+py]/(density*density)
      for(let px=0;px<density;px++){
        const gx=col+(px+.5)/density
        let sea=0,lake=0
        for(let k=0;k<4;k++){
          const r=k<2?top:bottom,address=gx-.5+r.shift,bx=Math.floor(address),fx=address-bx
          const id=r.y*a.width+mod(bx+k%2,a.width),w=(k%2?fx:1-fx)*(k<2?1-fy:fy)
          ids[k]=id;weights[k]=w;sea+=w*a.marine[id];if(model.source[id]>=0)lake+=w
        }
        if(lakesOnly&&!lake)continue
        if(sea+lake<1e-9||sea>1-1e-9){visit(null,sea,unit);continue}
        const lon=TAU*(gx/a.width-.5),sx=Math.cos(lon)*circle,sz=Math.sin(lon)*circle
        const fold=regionNoise(sx*.83,sy*.83,sz*.83,a.detailSeed+47),grain=regionNoise(sx*3.7,sy*3.7,sz*3.7,a.detailSeed)
        const warp=Math.round(shorelineOffset(fold,grain,a.orbital)*1100)/1100
        visit(shorelineSample(a,model,ids,weights,sea,lake,warp),sea,unit)
      }
    }
  }
}

/** 선택한 칸의 해수·호수·나머지 지표의 구면 면적 비중. 기준 수위와 픽셀 크기는 지역 지도를 따른다. */
export function shoreFractions(a:ContinentalAtlas,i:number,density:number,rowArea:Float64Array){
  const model=lakeShores(a),sample=shoreSampler(a,model,density,rowArea,false)
  let land=0,lake=0,sea=0
  sample(i,(p,marine,weight)=>{
    const kind=calibratedShore(model,p)?.kind??Number(marine>=1-1e-9)
    if(kind===1)sea+=weight
    else if(kind===2)lake+=weight
    else land+=weight
  })
  const total=land+lake+sea
  return {land:land/total,lake:lake/total,sea:sea/total}
}

/** 지역 해안 단면이 기준 수면을 가로지르는 위치를 구면 위에 모은다.
 *  대륙붕의 빛이 닿는 범위만 검색한다. 날짜변경선과 극에서도 같은 거리를 쓴다. */
const coastDensity=12
function shelfLightSampler(a:ContinentalAtlas){
  const density=coastDensity,w=a.width,h=a.height,model=lakeShores(a)
  const sample=shoreSampler(a,model,density,rowWeights(h*density),false)
  const masks=new Map<number,Uint8Array>()
  for(let i=0;i<a.marine.length;i++){
    let mixed=false
    gridNeighbors(i,w,h,j=>{if(a.marine[i]!==a.marine[j])mixed=true},a.spherical)
    if(!mixed)continue
    const mask=new Uint8Array(density*density)
    let n=0
    sample(i,(p,sea)=>{mask[n++]=Number(p?p.kind===1:sea>=1-1e-9)})
    masks.set(i,mask)
  }
  const {shelfKm,rock}=a.margin!
  let widest=1
  for(const span of shelfKm)widest=Math.max(widest,span)
  const radius=6371,binSize=widest/radius,stride=Math.ceil(2/binSize)+3
  type CoastPoint={x:number;y:number;z:number;inverseWidth2:number;albedo:number}
  const bins=new Map<number,CoastPoint[]>()
  const key=(x:number,y:number,z:number)=>(x*stride+y)*stride+z
  const bin=(component:number)=>Math.floor((component+1)/binSize)
  const point=(gx:number,gy:number)=>direction(TAU*(gx/w-.5),Math.PI*(.5-gy/h))
  function add(gx:number,gy:number){
    const row=Math.floor(gy-.5),fy=gy-.5-row
    let width=0,bedrock=0,weight=0
    for(let dy=0;dy<2;dy++){
      const r=regionRow(a,row+dy),address=gx-.5+r.shift,col=Math.floor(address),fx=address-col
      for(let dx=0;dx<2;dx++){
        const i=r.y*w+mod(col+dx,w),share=(dx?fx:1-fx)*(dy?fy:1-fy)
        if(shelfKm[i]>0){width+=shelfKm[i]*share;bedrock+=rock[i]*share;weight+=share}
      }
    }
    if(!weight)return
    const [x,y,z]=point(gx,gy),id=key(bin(x),bin(y),bin(z))
    let bucket=bins.get(id)
    if(!bucket){bucket=[];bins.set(id,bucket)}
    const chord=2*Math.sin((width/weight)/(2*radius))
    // 급한 암반 해안은 폭이 좁고, 고운 퇴적물이 덮인 얕은 만보다 바닥빛도 어둡다.
    bucket.push({x,y,z,inverseWidth2:1/(chord*chord),albedo:1-.80*bedrock/weight})
  }
  for(const [i,mask] of masks){
    const col=i%w,row=Math.floor(i/w),west=row*w+mod(col-1,w),north=i-w
    for(let y=0;y<density;y++)for(let x=0;x<density;x++){
      const j=y*density+x,wet=mask[j]
      const left=x?mask[j-1]:masks.get(west)?.[j+density-1]??a.marine[west]
      if(wet!==left)add(col+x/density,row+(y+.5)/density)
      if(y||row){
        const up=y?mask[j-density]:masks.get(north)?.[x+density*(density-1)]??a.marine[north]
        if(wet!==up)add(col+(x+.5)/density,row+y/density)
      }
    }
  }
  return (gx:number,gy:number)=>{
    const [x,y,z]=point(gx,gy),bx=bin(x),by=bin(y),bz=bin(z)
    let light=0
    for(let i=bx-1;i<=bx+1;i++)for(let j=by-1;j<=by+1;j++)for(let k=bz-1;k<=bz+1;k++){
      const bucket=bins.get(key(i,j,k))
      if(!bucket)continue
      for(const coast of bucket){
        const dx=x-coast.x,dy=y-coast.y,dz=z-coast.z
        const reach2=(dx*dx+dy*dy+dz*dz)*coast.inverseWidth2
        if(reach2>=1||coast.albedo<=light)continue
        const reach=Math.sqrt(reach2)
        light=Math.max(light,coast.albedo*(1-smooth(reach))/(1+2*reach))
      }
    }
    return light
  }
}
const shelfLights=new WeakMap<ContinentalAtlas,ReturnType<typeof shelfLightSampler>>()

/** 해안 표본 사이의 밝기는 세계 좌표에 고정해 창 크기와 배율에 관계없이 일치시킨다. */
export function regionalShelfLight(a:ContinentalAtlas,left:number,top:number,width:number,height:number,density:number){
  let sample=shelfLights.get(a)
  if(!sample){sample=shelfLightSampler(a);shelfLights.set(a,sample)}
  const scale=coastDensity/density,x0=Math.floor((left+.5)*scale),y0=Math.floor((top+.5)*scale)
  const cols=Math.floor((left+width-.5)*scale)-x0+2,rows=Math.floor((top+height-.5)*scale)-y0+2
  const grid=new Float32Array(cols*rows)
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++)grid[y*cols+x]=sample((x0+x)/coastDensity,(y0+y)/coastDensity)
  return (x:number,y:number)=>{
    const gx=(left+x+.5)*scale,gy=(top+y+.5)*scale,ix=Math.floor(gx),iy=Math.floor(gy)
    const n=(iy-y0)*cols+ix-x0,fx=gx-ix,fy=gy-iy
    return mix(mix(grid[n],grid[n+1],fx),mix(grid[n+cols],grid[n+cols+1],fx),fy)
  }
}

/** 호저의 중심 고도와 분수령을 유지하면서 구면의 호저 적분을 기존 수문 저류량에 맞춘다. */
function balanceLakes(a:ContinentalAtlas,model:LakeShores,volumes:number[]){
  const density=12,sample=shoreSampler(a,model,density,rowWeights(a.height*density),true)
  const active=new Uint8Array(a.water.length)
  for(let i=0;i<active.length;i++)if(model.source[i]>=0){
    active[i]=1;gridNeighbors(i,a.width,a.height,j=>{active[j]=1},a.spherical)
  }
  const banks:number[][]=volumes.map(()=>[]),fixed=new Float64Array(volumes.length)
  for(let i=0;i<active.length;i++)if(active[i])sample(i,(p,_sea,unit)=>{
    if(!p||p.marine)return
    const basin=model.basin[p.source],depth=p.surface-p.bed
    if(p.contrast>0)banks[basin].push(depth,p.wet,p.contrast,unit)
    else fixed[basin]+=Math.max(0,depth)*unit
  })
  for(let i=0;i<volumes.length;i++){
    const points=banks[i]
    if(!points.length)continue
    let lo=-8,hi=8
    for(let n=0;n<18;n++){
      const mid=(lo+hi)/2,gain=Math.exp(mid)
      let total=fixed[i]
      for(let k=0;k<points.length;k+=4)total+=points[k+3]*Math.max(0,points[k]+curveShift(points[k+1],points[k+2],gain))
      if(total<volumes[i])lo=mid;else hi=mid
    }
    model.gain[i]=Math.exp((lo+hi)/2)
  }
}
