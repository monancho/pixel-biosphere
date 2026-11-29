import test from 'node:test'
import assert from 'node:assert/strict'
import {createWorld} from '../src/core/engine.ts'
import {DEFAULTS} from '../src/core/balance.ts'
import {openingSite} from '../src/ui/opening-site.ts'

test('솔바람 첫 지점에는 반경 세 칸 안에 두 종 이상이 실제로 산다',()=>{
  const w=createWorld(DEFAULTS), cell=openingSite(w),{width}=w.settings
  const near=w.animals.filter(a=>{
    const d=Math.abs(a.cell%width-cell%width)
    const dy=Math.floor(a.cell/width)-Math.floor(cell/width)
    return Math.min(d,width-d)**2+dy**2<=9
  })
  assert.ok(new Set(near.map(a=>a.species)).size>=2)
  assert.ok(w.land.water[cell]===0||w.land.water[cell]===3)
})
