import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {fieldWorld,woodlandReach} from '../src/core/field-world.ts'
import {fieldCoordinate,fieldStrips} from '../src/core/field-camera.ts'

test('근경의 겹친 세계 지점은 방문 순서와 날짜 변경선 양쪽에서 같은 지형·식생을 갖는다',()=>{
  const a=continentalAtlas({...ALPINE_PLANET,width:96,height:48})
  const w=fieldWorld(a),other=fieldWorld(a),home=woodlandReach(a)
  const window=w.windowAt(home.x,home.y,320,232),next=other.windowAt(home.x+73,home.y-31,320,232)
  assert.notEqual(window.originX,next.originX)
  for(let y=0;y<120;y+=13)for(let x=0;x<180;x+=17){
    const wx=home.x+x-80,wy=home.y+y-70
    const original=window.sample(wx,wy)
    assert.deepEqual(next.sample(wx+w.width,wy),original)
    assert.ok(Math.abs(original.biomeBlend.reduce((v,m)=>v+m.weight,0)-1)<.001)
    assert.ok(original.depth>=0&&original.depth<=1)
    assert.equal(original.depth===0,original.water==='dry')
  }
})

test('극을 지나는 관측창의 각 행은 반 바퀴 건너편 경선에서 역순으로 연결된다',()=>{
  const width=1024,height=512,w=320,h=232
  for(const y of [4,206,height-4,height+4,2*height-10]){
    const rows=fieldStrips(-27,y,w,h,width,height)
    assert.equal(rows.reduce((n,r)=>n+r.rows,0),h)
    for(const s of rows)for(let k=0;k<s.rows;k++){
      const p=fieldCoordinate(-27-w/2,y-h/2+s.dy+k,width,height)
      assert.deepEqual([p.x,p.y],[s.x,s.y+(s.flip?s.rows-1-k:k)])
    }
  }
  assert.deepEqual(fieldCoordinate(7,-1,width,height),{x:519,y:0,flip:true})
  assert.deepEqual(fieldCoordinate(7,-1+height*2,width,height),fieldCoordinate(7,-1,width,height))
})

test('얼음곶의 남극 맨땅·노출 암반·지속 적설은 서로 다른 근경 재질을 쓴다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,seed:'얼음곶'})
  const world=fieldWorld(atlas)
  const bare=world.sample(173568,130560)
  assert.equal(bare.water,'dry')
  assert.ok(bare.site.warmC>0)
  assert.equal(bare.env,'polarbare')
  assert.ok(bare.biomeBlend[0].weight>.95)
  assert.ok(!bare.biomeBlend.some(m=>m.env==='mojave'))
  assert.equal(world.sample(201216,120320).env,'rocky')
  assert.equal(world.sample(219136,130560).env,'snow')
})

test('솔바람 하구에서 혼합 셀과 하천 단면의 수심이 이어지고 평수위 참조값을 보존한다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})
  const normal=fieldWorld(atlas),high=fieldWorld(atlas,{riverStageOffsetM:.08})
  const mouth=normal.sample(65154,28904),river=normal.sample(65155,28904)
  assert.ok(!mouth.riverBank&&(mouth.estuarySeaShare??0)>0&&river.riverBank)
  assert.equal(mouth.water,'stream')
  assert.equal(river.water,'stream')
  assert.ok(Math.abs(mouth.depth-river.depth)<.003)
  assert.ok(Math.abs(mouth.site.depthM-river.site.depthM)<.001)
  const raised=high.sample(65154,28904)
  assert.ok(raised.site.depthM>mouth.site.depthM&&raised.depth>mouth.depth)
  assert.equal(raised.referenceDepth,mouth.depth)
})

test('얼음곶 75° 위도선 주변에서 극지 자갈 맨땅 비율은 계단 없이 서서히 바뀐다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,seed:'얼음곶'})
  const world=fieldWorld(atlas)
  const y0=Math.round((90-75)/180*world.height)
  const share=(b:ReturnType<typeof world.sample>)=>b.biomeBlend.find(m=>m.env==='polarbare')?.weight??0
  for(const x of [23040,23296,23552]){
    let previous=NaN,largest=0,low=1,high=0
    for(let y=y0-1600;y<=y0+1600;y+=8){
      const point=world.sample(x,y)
      if(point.water!=='dry')continue
      const value=share(point)
      if(!Number.isNaN(previous))largest=Math.max(largest,Math.abs(value-previous))
      low=Math.min(low,value);high=Math.max(high,value);previous=value
    }
    assert.ok(high>.6&&low<.1,`경계가 단면 안에 있어야 한다 (${x})`)
    assert.ok(largest<.08,`위도 문턱 계단 ${x}: ${largest.toFixed(3)}`)
  }
})
