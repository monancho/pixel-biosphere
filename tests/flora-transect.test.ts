import assert from 'node:assert/strict'
import test from 'node:test'
import { ALPINE_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { localFloraWindow } from '../src/core/flora-transect.ts'
import { floraGuilds } from '../src/core/potential-flora.ts'
import { DETAIL } from '../src/core/region.ts'

test('경도 이음매를 양쪽 지역에서 열어도 같은 세부 좌표의 식생 색·적합도·지면 종류가 일치한다',()=>{
  const a=continentalAtlas({...ALPINE_PLANET,width:64,height:32})
  // 날짜변경선에 육지가 닿는 위도를 선택한다.
  const i=a.water.findIndex((v,j)=>j%a.width===0&&(v===0||v===3))
  assert(i>=0)
  const east=localFloraWindow(a,i),west=localFloraWindow(a,i+a.width-1)
  for(let y=0;y<east.rows;y+=7)for(let x=0;x<DETAIL;x+=5){
    const r=y*east.width+x,l=r+DETAIL
    const one=east.coordinateAt(r),two=west.coordinateAt(l)
    assert(Math.abs(one.lat-two.lat)<1e-8&&Math.abs(one.lon-two.lon)<1e-8)
    assert.equal(east.waterKind[r],west.waterKind[l])
    assert.deepEqual(east.rgba.slice(4*r,4*r+4),west.rgba.slice(4*l,4*l+4))
    const k=floraGuilds.length
    for(let j=0;j<k;j++)assert(Math.abs(east.scores[r*k+j]-west.scores[l*k+j])<.00001)
  }
})

test('고산과 내륙 근접 지도에서 선택한 픽셀을 지나는 두 단면과 구면 거리를 판독한다',()=>{
  const a=continentalAtlas(ALPINE_PLANET)
  const tile=localFloraWindow(a,9560),j=Math.floor(tile.rows/2)*tile.width+Math.floor(tile.width/2)
  const east=tile.section(j,true),south=tile.section(j,false)
  assert.equal(east.indices[tile.width/2],j)
  assert.equal(south.indices[tile.rows/2],j)
  assert(east.spacingKm<south.spacingKm&&east.spacingKm>0)
  const heights=east.indices.map(k=>tile.sample(k).site.elevationM)
  assert(Math.max(...heights)-Math.min(...heights)>50)
  assert(east.guilds.length>0&&east.guilds.every(k=>east.indices.some(n=>tile.scores[n*floraGuilds.length+k]>0)))
  const {scores}=tile.sample(j)
  assert.deepEqual(tile.scores.slice(j*floraGuilds.length,(j+1)*floraGuilds.length),scores)
})
