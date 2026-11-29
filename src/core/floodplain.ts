import { reachBed, sectionFootprint } from './bank-profile.ts'
import { detailHash } from './detail-noise.ts'
import type { ContinentalAtlas } from './continental.ts'
import { channelAnchor, regionPatch, visitChannelArc } from './region.ts'

function neighbors(i:number,width:number,n:number,visit:(j:number)=>void){
  if(i%width)visit(i-1)
  if(i%width<width-1)visit(i+1)
  if(i>=width)visit(i-width)
  if(i+width<n)visit(i+width)
}

/** 낮은 칸부터 이어 붙여 본류까지 도달하는 경로 중 가장 낮은 넘침턱을 찾는다. */
export function spillHeights(width:number,bed:Float64Array,sources:Uint8Array){
  const n=bed.length,spill=new Float64Array(n).fill(Infinity)
  const root=new Int32Array(n).fill(-1),size=new Int32Array(n),open=new Uint8Array(n)
  const first=new Int32Array(n).fill(-1),last=new Int32Array(n),next=new Int32Array(n).fill(-1)
  const order=Array.from(bed.keys()).filter(i=>Number.isFinite(bed[i])).sort((i,j)=>bed[i]-bed[j]),fillOrder:number[]=[]
  function find(i:number){while(i!==root[i]){root[i]=root[root[i]];i=root[i]}return i}
  for(const i of order){
    root[i]=i;size[i]=1;open[i]=sources[i];first[i]=i;last[i]=i
    let r=i
    neighbors(i,width,n,j=>{
      if(root[j]<0)return
      let other=find(j)
      if(other===r)return
      if(size[other]>size[r])[r,other]=[other,r]
      root[other]=r;size[r]+=size[other];open[r]|=open[other]
      if(first[other]>=0){
        if(first[r]<0)first[r]=first[other]
        else next[last[r]]=first[other]
        last[r]=last[other]
      }
    })
    if(open[r]){
      for(let j=first[r];j>=0;j=next[j]){spill[j]=bed[i];fillOrder.push(j)}
      first[r]=-1
    }
  }
  return {spillM:spill,fillOrder:Int32Array.from(fillOrder)}
}

/** 고도 m와 셀 면적 m². 양의 무한대 고도는 물과 교환하지 않는 영역이다. */
export function makeFloodplainTerrain(width:number,height:number,bedM:Float64Array,channel:Uint8Array,
  areaM2:Float64Array,sources=channel,baseRgba=new Uint8ClampedArray(width*height*4)){
  const n=width*height
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
    [bedM,channel,areaM2,sources].some(v=>v.length!==n)||baseRgba.length!==n*4)throw new Error('범람 격자의 크기가 일치하지 않습니다.')
  let floorM=Infinity,landAreaM2=0
  for(let i=0;i<n;i++){
    if(bedM[i]===Infinity&&Number.isFinite(areaM2[i])&&areaM2[i]>=0)continue
    if(!Number.isFinite(bedM[i])||!(areaM2[i]>0)||!Number.isFinite(areaM2[i]))throw new Error('범람 격자의 고도 또는 면적이 유효하지 않습니다.')
    floorM=Math.min(floorM,bedM[i]);if(!channel[i])landAreaM2+=areaM2[i]
  }
  return {width,height,bedM,channel,areaM2,sources,baseRgba,...spillHeights(width,bedM,sources),floorM,landAreaM2}
}
type Terrain=ReturnType<typeof makeFloodplainTerrain>

export function makeFloodplainState(terrain:Terrain){
  return {terrain,depthM:new Float64Array(terrain.bedM.length),kind:new Uint8Array(terrain.bedM.length),storageM3:0}
}
type FloodState=ReturnType<typeof makeFloodplainState>

/** 하상 상대수위와 유입·배출의 단계별 체적 한도로 지역 범람을 진단한다. 본류의 물 저장에는 쓰지 않는다. */
export function stepFloodplain(t:Terrain,s:FloodState,requestedStageM:number,exchangeLimitM3=Infinity){
  if(s.terrain!==t||!Number.isFinite(requestedStageM)||Number.isNaN(exchangeLimitM3)||exchangeLimitM3<0)throw new Error('범람 수위 또는 교환 한도를 확인하세요.')
  const {bedM,spillM,areaM2,fillOrder}=t,n=bedM.length,previous=s.storageM3
  const retained=(i:number)=>spillM[i]===Infinity?s.depthM[i]:Math.min(s.depthM[i],spillM[i]-bedM[i])
  let retainedM3=0,requestedM3=0
  for(let i=0;i<n;i++){
    const held=retained(i)
    retainedM3+=held*areaM2[i]
    requestedM3+=(spillM[i]<requestedStageM?requestedStageM-bedM[i]:held)*areaM2[i]
  }
  const target=Math.min(previous+exchangeLimitM3,Math.max(previous-exchangeLimitM3,requestedM3))
  const exchangeLimited=target!==requestedM3
  let stageM=requestedStageM,poolLevel=-Infinity
  if(exchangeLimited&&fillOrder.length){
    let level=spillM[fillOrder[0]],volume=retainedM3,activeArea=0,k=0
    // 같은 턱끼리 한 번만 읽는다. 두 턱 사이에서 저류 체적은 수위에 선형이다.
    while(k<fillOrder.length){
      const start=k,sill=spillM[fillOrder[k]],atSill=volume+activeArea*(sill-level)
      if(activeArea>0&&target<atSill)break
      let jump=0,newArea=0
      while(k<fillOrder.length&&spillM[fillOrder[k]]===sill){
        const i=fillOrder[k++]
        jump+=(sill-bedM[i]-retained(i))*areaM2[i];newArea+=areaM2[i]
      }
      level=sill;volume=atSill
      if(jump>0&&target<=atSill+jump){
        // 새 저지 전체를 덮을 물이 부족하면 가장 낮은 곳부터 같은 높이까지 채운다.
        let lo=t.floorM,hi=sill
        for(let pass=0;pass<48;pass++){
          const mid=(lo+hi)/2
          let extra=0
          for(let j=start;j<k;j++){
            const i=fillOrder[j]
            extra+=Math.max(0,mid-bedM[i]-retained(i))*areaM2[i]
          }
          if(atSill+extra<=target)lo=mid
          else hi=mid
        }
        poolLevel=lo;break
      }
      volume+=jump;activeArea+=newArea
    }
    stageM=Number.isFinite(poolLevel)||!activeArea?level:level+Math.max(0,target-volume)/activeArea
  }
  s.kind.fill(0)
  const queue:number[]=[]
  let storageM3=0,gainM3=0,lossM3=0
  for(let i=0;i<n;i++){
    const old=s.depthM[i]
    let d=retained(i)
    if(spillM[i]<stageM)d=stageM-bedM[i]
    else if(spillM[i]===stageM&&Number.isFinite(poolLevel))d=Math.max(d,poolLevel-bedM[i])
    s.depthM[i]=d;storageM3+=d*areaM2[i]
    const change=(d-old)*areaM2[i]
    if(change>0)gainM3+=change
    else lossM3-=change
    if(d>1e-9){
      s.kind[i]=3
      if(t.sources[i]){s.kind[i]=t.channel[i]?1:2;queue.push(i)}
    }
  }
  for(let k=0;k<queue.length;k++)neighbors(queue[k],t.width,n,j=>{
    if(s.kind[j]!==3)return
    s.kind[j]=t.channel[j]?1:2;queue.push(j)
  })
  let channelAreaM2=0,connectedAreaM2=0,pondAreaM2=0
  for(let i=0;i<n;i++){
    if(s.kind[i]===1)channelAreaM2+=areaM2[i]
    else if(s.kind[i]===2)connectedAreaM2+=areaM2[i]
    else if(s.kind[i]===3)pondAreaM2+=areaM2[i]
  }
  const inflowM3=Math.max(0,gainM3-lossM3),outflowM3=Math.max(0,lossM3-gainM3)
  s.storageM3=storageM3
  return {requestedStageM,stageM,exchangeLimited,exchangeLimitM3,unmetM3:Math.abs(requestedM3-storageM3),
    channelAreaM2,connectedAreaM2,pondAreaM2,
    wetAreaM2:channelAreaM2+connectedAreaM2+pondAreaM2,landAreaM2:t.landAreaM2,
    storageM3,inflowM3,outflowM3,residualM3:storageM3-previous-inflowM3+outflowM3}
}

const siteCache=new WeakMap<ContinentalAtlas,Record<string,number>>()
export function floodplainSites(a:ContinentalAtlas):Record<string,number>{
  const cached=siteCache.get(a)
  if(cached)return cached
  const sites:Record<string,number>={},candidates:number[]=[]
  for(let i=0;i<a.water.length;i++){
    const next=a.downstream[i]
    if(!a.rivers.active[i]||next<0||a.marine[i]||a.marine[next]||a.water[i]===2||a.water[next]===2)continue
    candidates.push(i)
  }
  let low=Infinity,high=-Infinity,narrow=-1,wide=-1
  const stride=Math.max(1,Math.floor(candidates.length/320))
  for(let k=0;k<candidates.length;k+=stride){
    const i=candidates[k],mid=reachBed(a,i).middle
    const [left,right]=sectionFootprint(mid,1.2)
    const width=left+right
    if(width<low){low=width;narrow=i}
    if(width>high){high=width;wide=i}
  }
  if(narrow>=0)sites['좁은 하곡']=narrow
  if(wide>=0&&wide!==narrow)sites['넓은 하곡']=wide
  siteCache.set(a,sites)
  return sites
}

/** 실제 지역 단면을 잘라 수로 방향으로 기운 하상 기준면 위에서 범람을 비교한다. */
export function makeReachFloodplain(a:ContinentalAtlas,cell:number){
  if(!a.rivers.active[cell]||a.downstream[cell]<0)throw new Error('흐르는 하천 구간을 선택하세요.')
  const density=144,width=144,height=108,start=channelAnchor(a,cell)
  let cx=start.x,cy=start.y
  visitChannelArc(a,cell,{...start,flip:1},(x,y,k)=>{if(k===6){cx=x;cy=y}})
  const left=Math.floor(cx*density-width/2),top=Math.floor(cy*density-height/2)
  const patch=regionPatch(a,left,top,width,height,false,density,true),bank=patch.bank
  if(!bank)throw new Error('지역 범람 단면은 하천 단면을 제공하는 행성부터 지원합니다.')
  const bedM=new Float64Array(width*height).fill(Infinity),areaM2=new Float64Array(width*height)
  const channel=new Uint8Array(width*height),sources=new Uint8Array(width*height)
  const dlon=2*Math.PI/(a.width*density),dlat=Math.PI/(a.height*density)
  const reach=reachBed(a,cell)
  const side=reach.middle.sideChannel?Math.sign(reach.middle.sideChannel):(detailHash(cell,2,6,a.detailSeed)>.5?1:-1)
  const shoulder=sectionFootprint(reach.middle,.22)[side<0?0:1]
  const terrace=sectionFootprint(reach.middle,1.2)[side<0?0:1]-shoulder
  const depositional=Math.min(1,Math.max(0,(terrace-.035)/.10))*Math.min(1,Math.max(0,(a.sediment[cell]-.1)/.4))
  const swaleCenter=.43+.14*detailHash(cell,7,2,a.detailSeed)
  for(let y=0;y<height;y++){
    const north=Math.PI/2-(top+y)*dlat
    const area=6371000**2*dlon*Math.abs(Math.sin(north)-Math.sin(north-dlat))
    for(let x=0;x<width;x++){
      const i=y*width+x,owner=patch.owner[i]
      areaM2[i]=area
      if(owner<0||!Number.isFinite(bank.access[i])||patch.waterKind[i]===1||patch.waterKind[i]===2)continue
      // 해당 단면들이 연결되는 위·아래 구간은 포함하되, 이웃 유역의 저지는 별도로 둔다.
      if(owner!==cell&&a.downstream[owner]!==cell&&a.downstream[cell]!==owner)continue
      bedM[i]=bank.floor[i]
      channel[i]=Number(bank.access[i]<.22)
      // 퇴적 여지가 있는 너른 쪽에는 자연제방 뒤 길쭉한 요지를 둔다. 중심선·둑마루·단면 양 끝은 보존한다.
      if(owner===cell&&!channel[i]&&depositional>0&&side*bank.lateral[i]>shoulder){
        const along=(bank.along[i]-swaleCenter)/.34
        const across=(side*bank.lateral[i]-shoulder)/terrace
        const offset=(across-(.54+.11*Math.sin(Math.PI*along)))/.42
        const bowl=Math.max(0,1-along*along-offset*offset)
        bedM[i]-=depositional*bowl*bowl*Math.min(1,Math.max(0,bedM[i]-.04))
      }
      // 지역 지도의 기본 하천색 대신 물이 빠졌을 때 드러날 모래·자갈 바닥을 남긴다.
      if(patch.waterKind[i]===3){
        const tone=Math.round((patch.rgba[i*4+1]-114)/5)*2
        patch.rgba[i*4]=163+tone;patch.rgba[i*4+1]=151+tone;patch.rgba[i*4+2]=122+tone
      }
      const r=patch.radius[i]/density
      sources[i]=Number(owner===cell&&Math.abs(bank.lateral[i])<Math.max(.8/density,.16*r))
    }
  }
  return {...makeFloodplainTerrain(width,height,bedM,channel,areaM2,sources,patch.rgba),cell,left,top,density}
}
