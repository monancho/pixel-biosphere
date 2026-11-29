import type { ContinentalAtlas } from './continental.ts'
import { reachBed,sectionFootprint } from './bank-profile.ts'
import { channelAnchor,nearestImage } from './region.ts'

// 같은 유역에서 양안의 확장 정도, 하도 굴곡, 실제 샛물골의 유무를 따로 비교한다.
export function reachStations(a:ContinentalAtlas,mouth:number){
  const sites:Record<string,number>={}
  let confined=Infinity,curved=.15,bar=-Infinity
  for(let i=0;i<a.water.length;i++){
    const j=a.downstream[i],parent=a.rivers.primary[i]
    if(a.outlet[i]!==mouth||!a.rivers.active[i]||a.water[i]===2||a.marine[i]||j<0)continue
    const middle=reachBed(a,i).middle
    const [l0,r0]=sectionFootprint(middle,.12),[l1,r1]=sectionFootprint(middle,.65)
    const spread=l1+r1-l0-r0
    if(spread<confined){sites['좁은 골짜기']=i;confined=spread}
    if(middle.sideChannel&&a.runoff[i]>bar){sites['사주와 샛물골']=i;bar=a.runoff[i]}
    if(parent<0)continue
    const p=channelAnchor(a,i),u=nearestImage(a,channelAnchor(a,parent),p),v=nearestImage(a,channelAnchor(a,j),p)
    const dx=p.x-u.x,dy=p.y-u.y,ex=v.x-p.x,ey=v.y-p.y
    const bend=1-(dx*ex+dy*ey)/Math.max(1e-8,Math.hypot(dx,dy)*Math.hypot(ex,ey))
    if(bend>curved){sites['큰 굽이']=i;curved=bend}
  }
  return sites
}
