import type { ContinentalAtlas } from './continental.ts'
import { cellAngles, rowWeights, TAU } from './sphere.ts'
import { regionCell } from './region.ts'

export const clamp = (x:number, low:number, high:number) => Math.max(low, Math.min(high, x))
export const elevationMeters = (z:number) => z * (z < 0 ? 5500 : 4800)
const radiusKm = 6371

export function abioticTerrain(a:ContinentalAtlas) {
  const n=a.water.length, w=a.width, h=a.height, weights=rowWeights(h)
  const floats=()=>new Float32Array(n), ints=()=>new Int32Array(n)
  const east=ints(), west=ints(), north=ints(), south=ints()
  const elevation=floats(), depth=floats(), slope=floats(), aspect=floats(), regolith=floats(), coastKm=floats()
  const gx=floats(), gy=floats(), area=floats(), seaVolume=floats(), capacity=floats()
  const latSin=floats(), latCos=floats(), wx=floats(), wz=floats(), landHeat=floats()
  const kmY=radiusKm*Math.PI/h
  for(let i=0;i<n;i++){
    const x=i%w,y=Math.floor(i/w),p=cellAngles(i,w,h)
    east[i]=regionCell(a,x+1,y);west[i]=regionCell(a,x-1,y)
    north[i]=regionCell(a,x,y-1);south[i]=regionCell(a,x,y+1)
    elevation[i]=elevationMeters(a.elevation[i])
    depth[i]=a.marine[i]?Math.max(0,-elevation[i]):a.water[i]===2?Math.max(0,elevationMeters(a.spill[i])-elevation[i]):0
    latSin[i]=Math.sin(p.lat);latCos[i]=Math.cos(p.lat)
    wx[i]=latCos[i]*Math.cos(p.lon);wz[i]=latCos[i]*Math.sin(p.lon)
    area[i]=a.spherical?weights[y]:1
    landHeat[i]=a.marine[i] ? .067 : .24+.10*Math.min(1,a.coast[i]/(w*.10))
    // 연안 혼합층의 물기둥을 mm로 환산한다. 외해와는 매일 물과 염분을 교환한다.
    seaVolume[i]=a.marine[i] ? area[i]*(450+Math.min(24000,depth[i]*12)) : 0
  }
  // 해륙 경계를 이웃 중심 사이의 중점에 두고, 양쪽에서 각각 팔방향 구면 호를 합한다.
  function distanceFromCoast(sourceSea:boolean){
    const km=new Float64Array(n).fill(Infinity),queue:number[]=[],queued=new Uint8Array(n)
    for(let i=0;i<n;i++)if(!!a.marine[i]===sourceSea){
      km[i]=0
      if([east[i],west[i],north[i],south[i]].some(j=>!!a.marine[j]!==sourceSea)){queue.push(i);queued[i]=1}
    }
    for(let k=0;k<queue.length;k++){
      const i=queue[k];queued[i]=0
      const x=i%w,y=Math.floor(i/w)
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const j=regionCell(a,x+dx,y+dy)
        if(!!a.marine[j]===sourceSea||km[j]<=km[i])continue
        const chord=Math.hypot(wx[i]-wx[j],latSin[i]-latSin[j],wz[i]-wz[j])
        const next=km[i]+(!!a.marine[i]===sourceSea?1:2)*radiusKm*Math.asin(Math.min(1,chord/2))
        if(next<km[j]-1e-5){km[j]=next;if(!queued[j]){queue.push(j);queued[j]=1}}
      }
    }
    return km
  }
  const landKm=distanceFromCoast(true),seaKm=(a.settings.terrainVersion??0)>=9?distanceFromCoast(false):null
  for(let i=0;i<n;i++){
    const dx=radiusKm*TAU/w*Math.max(.015,latCos[i])
    gx[i]=(elevation[east[i]]-elevation[west[i]])/(2*dx)
    gy[i]=(elevation[north[i]]-elevation[south[i]])/(2*kmY)
    const gradient=Math.hypot(gx[i],gy[i])
    slope[i]=Math.atan(gradient/1000)*180/Math.PI
    aspect[i]=(Math.atan2(-gx[i],-gy[i])*180/Math.PI+360)%360
    coastKm[i]=a.marine[i]&&seaKm?seaKm[i]:landKm[i]
    regolith[i]=a.geology?clamp(a.geology.coverDepthM[i]/1.25,.005,1):clamp(.15+a.sediment[i]*.32+a.rain[i]*.23-gradient*.065-a.uplift[i]*.16,.015,1)
    capacity[i]=20+regolith[i]*145
  }
  return {east,west,north,south,elevation,depth,slope,aspect,regolith,coastKm,gx,gy,area,seaVolume,capacity,latSin,latCos,wx,wz,landHeat}
}
export type AbioticTerrain=ReturnType<typeof abioticTerrain>
export type SurfaceFields=Pick<AbioticTerrain,'elevation'|'depth'|'slope'|'aspect'|'regolith'|'coastKm'>

function coastalAndOpenWater(a:ContinentalAtlas,t:AbioticTerrain){
  const {east,west,north,south,depth}=t
  const shore=(i:number)=>!a.marine[east[i]]||!a.marine[west[i]]||!a.marine[north[i]]||!a.marine[south[i]]
  let shelf=-1,open=-1
  for(let i=0;i<a.water.length;i++){
    if(!a.marine[i])continue
    if(shore(i)&&depth[i]>0&&depth[i]<=200&&(shelf<0||Math.abs(depth[i]-100)<Math.abs(depth[shelf]-100)))shelf=i
    if(depth[i]>=1000&&!shore(i)&&(open<0||depth[i]>depth[open]))open=i
  }
  if(shelf<0||open<0)return {shelf,open}
  // 얕은 연안에서 물로만 건너갈 수 있는 외해를 고른다. 닫힌 바다는 독립적으로 남긴다.
  const queue=new Int32Array(a.water.length),seen=new Uint8Array(a.water.length)
  queue[0]=shelf;seen[shelf]=1
  for(let head=0,tail=1;head<tail;head++){
    const i=queue[head]
    if(depth[i]>=1000&&!shore(i))return {shelf,open:i}
    for(const j of [east[i],west[i],north[i],south[i]])if(!seen[j]&&a.marine[j]){seen[j]=1;queue[tail++]=j}
  }
  return {shelf,open:-1}
}

export function transect(a:ContinentalAtlas,t:AbioticTerrain){
  let mouth=-1,head=-1,coast=-1,inland=-1,closed=-1
  const distance=new Int32Array(a.water.length)
  for(let k=a.order.length-1;k>=0;k--){
    const i=a.order[k],j=a.downstream[i]
    distance[i]=j<0?0:distance[j]+1
    if(a.marine[i]&&a.rivers.active[i]&&(mouth<0||a.runoff[i]>a.runoff[mouth]))mouth=i
    if(a.closed[i]&&(closed<0||a.runoff[i]>a.runoff[closed]))closed=i
  }
  if(mouth<0)for(let i=0;i<a.water.length;i++)if(!a.marine[i]&&a.marine[a.outlet[i]]&&(mouth<0||a.runoff[a.outlet[i]]>a.runoff[mouth]))mouth=a.outlet[i]
  const sites:Record<string,number>={}
  // 한 위도선에서 비슷한 해발의 두 칸을 골라 해륙 차이를 비교한다.
  let pairScore=-Infinity
  for(let y=0;y<a.height;y++){
    let shore=-1
    for(let x=0;x<a.width;x++){const i=y*a.width+x;if(!a.marine[i]&&a.water[i]!==2&&a.coast[i]===1&&(shore<0||Math.abs(t.elevation[i])<Math.abs(t.elevation[shore])))shore=i}
    if(shore<0)continue
    for(let x=0;x<a.width;x++){
      const i=y*a.width+x,dz=Math.abs(t.elevation[i]-t.elevation[shore])
      if(a.marine[i]||a.water[i]===2||a.coast[i]<2||dz>250)continue
      const q=t.coastKm[i]-t.coastKm[shore]-dz-850*Math.abs(t.latSin[i]-.45)
      if(q>pairScore){pairScore=q;coast=shore;inland=i}
    }
  }
  for(let i=0;i<a.water.length;i++)if(!a.marine[i]){
    if(a.outlet[i]===mouth&&a.water[i]!==2&&(head<0||t.elevation[i]+distance[i]*15>t.elevation[head]+distance[head]*15))head=i
  }
  if(head>=0){
    sites['상류 산지']=head
    const path=[head]
    while(a.downstream[path[path.length-1]]>=0)path.push(a.downstream[path[path.length-1]])
    const channel=path.find(i=>a.rivers.active[i]&&!a.marine[i])
    if(channel!==undefined)sites['상류 물길']=channel
    const confluences=path.filter(i=>a.rivers.incoming[i]>=2&&!a.marine[i]&&a.water[i]!==2)
    const mid=confluences[Math.floor(confluences.length/2)]??path[Math.floor(path.length/2)]
    if(mid!==head&&mid!==mouth)sites[confluences.length?'본류 합류점':'본류 중간']=mid
    sites['하구']=mouth
  }
  if(coast>=0)sites['해안']=coast
  if(inland>=0)sites['같은 위도대 내륙']=inland
  if(closed>=0)sites['닫힌 호수']=closed
  let polar=-1,volcano=-1,strata=-1
  for(let i=0;i<a.water.length;i++){
    if(a.marine[i]&&Math.abs(t.latSin[i])>.917&&(polar<0||Math.abs(a.temperature[i]+1.8)<Math.abs(a.temperature[polar]+1.8)))polar=i
    if(!a.marine[i]&&a.water[i]!==2&&a.province[i]===3&&(volcano<0||a.volcanic[i]*(1-t.regolith[i])>a.volcanic[volcano]*(1-t.regolith[volcano])))volcano=i
    if(!a.marine[i]&&a.water[i]!==2&&a.province[i]===1&&(strata<0||a.sediment[i]*t.slope[i]>a.sediment[strata]*t.slope[strata]))strata=i
  }
  if(polar>=0)sites['극해']=polar
  if(volcano>=0)sites['화산암 지대']=volcano
  if(strata>=0)sites['퇴적암 사면']=strata
  if((a.settings.terrainVersion??0)>=9){
    const {shelf,open}=coastalAndOpenWater(a,t)
    if(shelf>=0)sites['얕은 연안']=shelf
    if(open>=0)sites['깊은 외해']=open
  }
  if(a.margin)Object.assign(sites,a.margin.sites)
  return sites
}

