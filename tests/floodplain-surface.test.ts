import assert from 'node:assert/strict'
import test from 'node:test'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { floodObservation,floodSlots,floodVolumesAt,floodVolumeUnit } from '../src/core/floodplain-observation.ts'
import { floodDensity,floodFootprint,reconstructFlood } from '../src/core/floodplain-surface.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { regionCell,regionPatch } from '../src/core/region.ts'
import { riverWater } from '../src/core/river-surface.ts'

const a=continentalAtlas({...EARTH_PLANET,width:64,height:32,seed:'돌여울'})
function close(x:number,y:number){
  assert.ok(Math.abs(x-y)<=Math.max(1e-5,Math.abs(y)*1e-9),`체적 ${x} / ${y}`)
}

test('관측용 아홉 표본이 실제 저류량과 같고 날짜를 건너뛴 뒤 되감아도 전날 젖음 이력이 같다',()=>{
  const m=new PlanetModel(a,{floodplainFeedback:true}),p=m.floodplainFeedback!,unit=floodVolumeUnit(a.water.length)
  const i=p.cells.find(i=>p.retention[i]>.1)!,values=[{connectedM3:0,isolatedM3:0}]
  const force={rain:{cell:i,mm:260}}
  const f=m.step(true,force,undefined,()=>values.push({connectedM3:(p.water[i]-p.isolated[i])*unit,isolatedM3:p.isolated[i]*unit}))
  const b=f.planet!.floodplainHours!
  for(let k=0;k<9;k++)assert.deepEqual(floodVolumesAt(b,i,k*3),values[k])
  assert.ok(values.some(q=>q.connectedM3+q.isolatedM3>0))
  const archive=new PlanetArchive(a,'floodplain-v1')
  const day=(d:number)=>{
    let result=archive.start(d)
    while(result?.day!==d)result=archive.advance(archive.model.state.day+1===d)
    return result.planet!.floodplainHours!
  }
  const start=day(3);assert.ok(start.previous)
  day(5);day(1);assert.deepEqual(day(3),start)
  assert.equal(new PlanetArchive(a,'pb9').advance(true).planet!.floodplainHours,undefined)
})

test('같은 둑의 연결·고립·재연결·완전 배수에서 면적 적분은 재고와 같고 노출된 흔적만 남는다',()=>{
  const m=new PlanetModel(a,{floodplainFeedback:true}),f=m.step(true),p=m.floodplainFeedback!
  const i=p.cells.find(i=>p.retention[i]>.18&&!a.marine[a.downstream[i]])!
  const b=floodObservation(p),slot=floodSlots(b).get(i)!,n=b.cells.length,cap=b.retentionM3[slot]
  b.previous=null
  const phases=[[0,0],[cap*4,0],[cap*.4,cap],[0,cap],[cap*2,0],[0,0],[0,0],[0,0],[0,0]]
  for(const [k,[q,s]] of phases.entries()){b.connectedM3[k*n+slot]=q;b.isolatedM3[k*n+slot]=s}
  f.planet!.floodplainHours=b
  const g=floodFootprint(a,i,b.crestM[slot],cap)
  const patch=regionPatch(a,g.left,g.top,g.width,g.height,false,floodDensity,true)
  const shifted=regionPatch(a,g.left+a.width*floodDensity,g.top,g.width,g.height,false,floodDensity,true)
  for(const [k,[connected,isolated]] of phases.entries()){
    const r=reconstructFlood(g,connected,isolated),surface=riverWater(a,f,k*3),sum=[0,0,0],seen=[0,0,0]
    let damp=0
    for(let j=0;j<g.area.length;j++){
      if(r.kind[j])sum[r.kind[j]]+=r.depth[j]*g.area[j]
      const cell=regionCell(a,(g.left+j%g.width+.5)/floodDensity,(g.top+Math.floor(j/g.width)+.5)/floodDensity)
      const w=surface.pixel(patch,j,cell),v=surface.pixel(shifted,j,cell)
      assert.equal(v.flood,w.flood);assert.equal(v.recentlyWet,w.recentlyWet)
      if(w.flood&&w.owner===i){
        seen[w.flood]+=w.depth*g.area[j];assert.equal(w.kind,3);assert.ok(g.outer[j]);assert.equal(w.recentlyWet,0)
      }
      if(w.recentlyWet)damp++
    }
    close(sum[1],connected);close(sum[2],isolated);close(seen[1],connected);close(seen[2],isolated)
    if(!k)assert.equal(damp,0)
    if(k===5)assert.ok(damp>0)
  }
})

test('호면 아래까지 이어진 하도의 범람량은 기존 수주에 한 번만 더하고 별도 고립 수면을 만들지 않는다',()=>{
  const atlas=continentalAtlas({...EARTH_PLANET,seed:'은모래'}),archive=new PlanetArchive(atlas,'floodplain-v1')
  const f=archive.advance(true),book=f.planet!.floodplainHours!,i=16961,slot=floodSlots(book).get(i)!
  const s=floodFootprint(atlas,i,book.crestM[slot],book.retentionM3[slot])
  const patch=regionPatch(atlas,s.left,s.top,s.width,s.height,false,floodDensity,true)
  const reference=riverWater(atlas,{...f,planet:{...f.planet!,floodplainHours:undefined}},18)
  const present=riverWater(atlas,f,18),target=floodVolumesAt(book,i,18)
  let submerged=0,visible=0
  for(let j=0;j<s.area.length;j++){
    const cell=regionCell(atlas,(s.left+j%s.width+.5)/floodDensity,(s.top+Math.floor(j/s.width)+.5)/floodDensity)
    const v=present.pixel(patch,j,cell)
    if(v.owner!==i||!v.floodStore)continue
    if(v.flood)visible+=v.floodDepth*s.area[j]
    else{
      const original=reference.pixel(patch,j,cell)
      assert.ok([1,2].includes(v.kind));assert.equal(v.kind,original.kind)
      close(v.depth-original.depth,v.floodDepth);assert.equal(v.bed,original.bed)
      submerged+=v.floodDepth*s.area[j]
    }
  }
  assert.ok(submerged>0);close(submerged+visible,target.connectedM3+target.isolatedM3)
})
