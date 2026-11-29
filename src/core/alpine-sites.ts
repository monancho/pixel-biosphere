import type { ContinentalAtlas } from './continental.ts'
import { regionCell } from './region.ts'
import type { SurfaceFields } from './abiotic-terrain.ts'
import { lakeStorageAt } from './habitat-surface.ts'

/** 고정된 생성 당시 기후와 표고에서 비교 지점을 선택한다. */
export function alpineSites(a:ContinentalAtlas,t:SurfaceFields){
  const sites:Record<string,number>={},best:Record<string,number>={}
  function consider(name:string,id:number,score:number){
    if(score>(best[name]??-Infinity)){best[name]=score;sites[name]=id}
  }
  let peak=0
  for(let i=0;i<t.elevation.length;i++)if(!a.marine[i])peak=Math.max(peak,t.elevation[i])
  for(let i=0;i<t.elevation.length;i++){
    const z=t.elevation[i],lat=Math.abs(90-(Math.floor(i/a.width)+.5)*180/a.height)
    if(lat>=65&&lat<=80){
      const x=i%a.width,y=Math.floor(i/a.width)
      const neighbors=[regionCell(a,x-1,y),regionCell(a,x+1,y),regionCell(a,x,y-1),regionCell(a,x,y+1)]
      if(a.marine[i]&&t.depth[i]>250&&neighbors.every(j=>a.marine[j])){
        consider('극지 해빙',i,1000-Math.abs(lat-74)+Math.min(1,t.depth[i]/500)-.02*t.coastKm[i])
      }else if(!a.marine[i]&&lakeStorageAt(a,i)<0&&z>=30&&z<=600){
        const dry=neighbors.filter(j=>!a.marine[j]&&lakeStorageAt(a,j)<0).length
        if(dry>=3)consider('극지 저지',i,1000+lat*.025-z/120+.25*(dry-3))
      }
    }
    if(a.marine[i]){if(lat>=70)consider('극지 해빙',i,lat+Math.min(1,t.depth[i]/500));continue}
    if(lakeStorageAt(a,i)>=0)continue
    if(lat>=65)consider('극지 저지',i,lat*.03-z/100)
    if(lat<66&&z>=Math.max(1000,peak*.50)){
      consider('습윤 고산',i,a.rain[i]+.08*z/peak)
      consider('건조 고산',i,-a.rain[i]+.08*z/peak)
    }
  }
  return sites
}
