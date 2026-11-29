import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {fieldWorld,woodlandReach} from '../src/core/field-world.ts'
import {makeFieldGround} from '../src/ui/field-ground.ts'
import {groundWindowCache} from '../src/ui/field-ground-cache.ts'
import {fieldSun,groundHalfVector,groundIncidence,groundSpecular} from '../src/ui/field-sun.ts'
import type {FieldBiome,FieldSite} from '../src/ui/field-types.ts'

test('바닥은 광원의 방위에 따라 경사진 면만 밝아지고 같은 고도의 수평면은 일정하다',()=>{
  const back=fieldSun(0,.75),side=fieldSun(90,.75),front=fieldSun(180,.75)
  assert.deepEqual(back,fieldSun(360,.75));assert.deepEqual(back,fieldSun(-360,.75))
  assert(back.z<0&&front.z>0&&side.x>0)
  for(const angle of [0,45,90,135,180,270,315,360]){
    const light=fieldSun(angle,.75)
    assert(Math.abs(Math.hypot(light.x,light.y,light.z)-1)<1e-12)
    assert.equal(groundIncidence(0,0,light),back.y)
  }
  assert(Math.abs(back.y-Math.sin(24*Math.PI/180))<1e-12)
  assert(groundIncidence(0,-.4,front)>groundIncidence(0,-.4,back))
  assert(groundIncidence(.4,0,side)>groundIncidence(-.4,0,side))
  assert(groundIncidence(0,0,fieldSun(0,1,65))>back.y)
  assert.equal(groundIncidence(0,0,fieldSun(0,1,-5)),0)
})

test('같은 반사 정점에서 물막이 강한 재질은 빛이 더 좁은 면에 모인다',()=>{
  const h=groundHalfVector(fieldSun(40,.75))
  const wet=groundSpecular(h.x,-h.z,.30,.14,h),dry=groundSpecular(h.x,-h.z,.83,.04,h)
  assert(wet>3*dry)
  assert(groundSpecular(-.35,.1,.30,.14,h)/wet < groundSpecular(-.35,.1,.83,.04,h)/dry)
})

const a=continentalAtlas({...ALPINE_PLANET,width:96,height:48})
const w=fieldWorld(a),home=woodlandReach(a),base=w.windowAt(home.x,home.y,96,76)
const sample=w.sample(home.x,home.y)
const mean=(a:Float32Array)=>a.reduce((sum,v)=>sum+v,0)/a.length
const constant=(b:FieldBiome):FieldSite=>({...base,sample:()=>b})

test('같은 바닥에서 노출·물기·침수에 따라 거칠기와 반사가 바뀌고 관측 탁도가 유지된다',()=>{
  const bare:FieldBiome={...sample,depth:0,referenceDepth:0,water:'dry',riverBank:undefined,tidalBedM:undefined,
    env:'olympic',biomeBlend:[{env:'olympic',weight:1}],turbidity:.68}
  const dry=makeFieldGround(constant(bare),80,62)
  const damp=makeFieldGround(constant({...bare,tidalBedM:.02}),80,62)
  const drowned=makeFieldGround(constant({...bare,depth:.85,water:'stream'}),80,62)
  const clear=makeFieldGround(constant({...bare,depth:.85,water:'stream',turbidity:0}),80,62)
  for(const f of [damp,drowned]){
    assert.deepEqual(f.rgb,dry.rgb);assert.deepEqual(f.normalX,dry.normalX);assert.deepEqual(f.normalY,dry.normalY)
  }
  assert(mean(dry.roughness)>mean(damp.roughness));assert(mean(damp.roughness)>mean(drowned.roughness))
  assert(mean(dry.wetness)<mean(damp.wetness));assert(mean(damp.wetness)<mean(drowned.wetness))
  assert(mean(damp.reflectance)>mean(dry.reflectance))
  assert(dry.turbidity.every(v=>v===0));assert(clear.turbidity.every(v=>v===0))
  assert(drowned.turbidity.every((v,i)=>Math.abs(v-(drowned.depth[i]>0?.68:0))<1e-6))
  assert(drowned.normalX.every((v,i)=>Math.hypot(v,drowned.normalY[i])<=.981))
})

test('관측 적설은 마른 땅에서 두께에 따라 달라지고 비 6mm는 밝기와 반사를 바꾼다',()=>{
  const bare:FieldBiome={...sample,depth:0,referenceDepth:0,water:'dry',riverBank:undefined,tidalBedM:undefined,
    env:'meadow',biomeBlend:[{env:'meadow',weight:1}],site:{...sample.site,snow:0}}
  const ground=(b:FieldBiome)=>makeFieldGround(constant(b),80,62)
  const luma=(rgb:Uint8ClampedArray)=>{
    let sum=0
    for(let i=0;i<rgb.length;i+=4)sum+=.2126*rgb[i]+.7152*rgb[i+1]+.0722*rgb[i+2]
    return sum/(rgb.length/4)
  }
  const dry=ground(bare),rain=ground({...bare,rainMm:6})
  assert.deepEqual(ground({...bare,snowCover:0,snowMm:0,rainMm:1}).rgb,dry.rgb)
  assert(luma(rain.rgb)<.90*luma(dry.rgb))
  assert(mean(rain.reflectance)>mean(dry.reflectance))
  assert(mean(rain.roughness)<mean(dry.roughness))

  const thin=ground({...bare,snowCover:.75,snowMm:7}),thick=ground({...bare,snowCover:.75,snowMm:30})
  assert(luma(thin.rgb)>luma(dry.rgb));assert(luma(thick.rgb)>luma(thin.rgb))
  const window=constant({...bare,snowCover:.55,snowMm:9})
  const cache=groundWindowCache(),raw=makeFieldGround(window,98,78),stitched=cache(window,98,78)
  assert(raw.observedSnow?.some(v=>v>.8)&&raw.observedSnow.some(v=>v<.8))
  assert.deepEqual(raw.observedSnow,stitched.observedSnow)
  assert.equal(cache(constant(bare),98,78).observedSnow,undefined)
  const snowy={...bare,site:{...bare.site,snow:1},env:'snow',biomeBlend:[{env:'snow',weight:1}]}
  assert.deepEqual(ground({...snowy,snowCover:0,snowMm:0}).rgb,ground(snowy).rgb)

  const stream:FieldBiome={...bare,water:'stream',depth:.4,referenceDepth:.4}
  const wetBed=ground({...stream,snowCover:1,snowMm:30,rainMm:6}),bed=ground(stream)
  for(const key of ['rgb','depth','normalX','normalY','wetness','roughness','reflectance'] as const){
    assert.deepEqual(wetBed[key],bed[key])
  }
})

test('실제 하천과 날짜변경선의 재질은 타일을 이어 붙인 뒤에도 같은 세계 픽셀에 남는다',()=>{
  const cache=groundWindowCache()
  for(const x of [home.x,w.width-12]){
    const s=w.windowAt(x,home.y,98,78),raw=makeFieldGround(s,98,78),stitched=cache(s,98,78)
    for(const key of ['roughness','reflectance','wetness','turbidity','normalX','normalY'] as const){
      assert.deepEqual(raw[key],stitched[key])
    }
  }
})
