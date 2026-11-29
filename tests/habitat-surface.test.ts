import assert from 'node:assert/strict'
import test from 'node:test'
import { ALPINE_PLANET,EARTH_PLANET } from '../src/core/balance.ts'
import { connectedHabitats,waterDomain } from '../src/core/connected-habitats.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { lakeStorageAt,surfaceCover } from '../src/core/habitat-surface.ts'
import { DETAIL,regionPatch } from '../src/core/region.ts'
import { gridNeighbors,rowWeights } from '../src/core/sphere.ts'

test('솔바람 4199번의 4096개 호저 표본이 수원 4456과 같은 호수 환경으로 이어진다',()=>{
  const a=continentalAtlas(ALPINE_PLANET),i=4199,g=connectedHabitats(a)
  assert.equal(a.water[i],0)
  assert.equal(lakeStorageAt(a,i),4456)
  assert.equal(waterDomain(a,i),1)
  assert.equal(g.primary[i],8)
  assert.equal(g.component[i],g.component[4456])
  const p=regionPatch(a,i%a.width*DETAIL,Math.floor(i/a.width)*DETAIL,DETAIL,DETAIL,false,DETAIL,true)
  assert(p.waterKind.every(v=>v===2))
  assert.deepEqual(surfaceCover(a).fractions(i),{land:0,lake:1,sea:0})
  const old=continentalAtlas(EARTH_PLANET)
  assert.equal(lakeStorageAt(old,6219),-1)
  assert.equal(waterDomain(old,6219),0)
})

test('세 행성의 호변과 해안, 극점과 경도 이음매에서 칸 중심과 구면 면적이 지역 화면에 일치한다',()=>{
  for(const seed of ['솔바람','은모래','돌여울']){
    const a=continentalAtlas({...ALPINE_PLANET,seed}),s=surfaceCover(a)
    const area=rowWeights(a.height*DETAIL),sites=new Set([0,a.width*a.height-1])
    const shallow=s.representative.findIndex((v,i)=>v===1&&a.water[i]!==2)
    assert(shallow>=0)
    sites.add(shallow)
    for(const medium of [0,1,2]){
      const boundary=s.representative.findIndex((v,i)=>{
        if(v!==medium)return false
        let other=false
        gridNeighbors(i,a.width,a.height,j=>{if(s.representative[j]!==v)other=true},a.spherical)
        return other
      })
      assert(boundary>=0)
      sites.add(boundary)
    }
    if(seed==='솔바람')sites.add(2701)
    for(const i of sites){
      const x=i%a.width,y=Math.floor(i/a.width),top=y*DETAIL
      const exact=regionPatch(a,x,y,1,1,false,1,true).waterKind[0]
      assert.equal(s.representative[i],exact===1?2:exact===2?1:0)
      const p=regionPatch(a,x*DETAIL,top,DETAIL,DETAIL,false,DETAIL,true),raw=[0,0,0]
      for(let j=0;j<p.waterKind.length;j++){
        const k=p.waterKind[j]
        raw[k===1?2:k===2?1:0]+=area[top+Math.floor(j/DETAIL)]
      }
      const total=raw[0]+raw[1]+raw[2],f=s.fractions(i)
      assert(Math.abs(f.land+f.lake+f.sea-1)<1e-12)
      for(const [k,v] of [f.land,f.lake,f.sea].entries())assert(Math.abs(v-raw[k]/total)<1e-12)
      if(i===shallow)assert(f.land>0&&f.lake>0)
    }
  }
})
