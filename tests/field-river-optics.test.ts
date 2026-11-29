import assert from 'node:assert/strict'
import {test} from 'node:test'
import {baseRiverOpticalColumn,canopyGapCover,causticDepthEnvelope,causticSurface,coastalSwashLace,fordAbsorption,riverOpticalColumn,sampleCausticDual,waterBacklightFactor,waterSpecularGlint} from '../src/ui/field-river-optics.ts'
import {fieldSun,groundHalfVector} from '../src/ui/field-sun.ts'

test('여울의 물가에서는 바닥이 보이고 깊은 단면에서는 붉은빛부터 줄어든다',()=>{
  let previous=-1,basePrevious=-1
  for(let i=0;i<=100;i++){
    const d=i/100,column=riverOpticalColumn(d),base=baseRiverOpticalColumn(d)
    assert.ok(Number.isFinite(column)&&column>previous)
    assert.ok(Number.isFinite(base)&&base>basePrevious)
    assert.ok(column>=base,'여울 광로는 깊은 구간에서도 기준 감쇠보다 얕아지지 않는다')
    previous=column;basePrevious=base
  }
  assert.deepEqual(fordAbsorption,[.080,.047,.043])
  const transmission=(d:number)=>fordAbsorption.map(a=>Math.exp(-a*riverOpticalColumn(d)))
  assert.deepEqual(transmission(0),[1,1,1])
  const edge=transmission(.007),shallow=transmission(.035)
  assert.ok(edge[0]>.90&&edge[0]<.98&&edge[0]>shallow[0],'물선 바로 안쪽이 계단 없이 부드럽게 감쇠해야 한다')
  assert.ok(shallow[0]>.65&&shallow[0]<.78&&shallow[1]>.78&&shallow[2]>shallow[1])
  const mid=transmission(.34)
  const deep=transmission(.45)
  assert.ok(mid[0]<mid[1]&&mid[1]<mid[2])
  assert.ok(deep[0]<deep[1]&&deep[1]<deep[2]&&deep[2]<.22)
  assert.ok(mid[1]-deep[1]>.08)
})

test('햇빛 틈은 실제 수관 안에서만 직광을 바꾼다',()=>{
  assert.equal(canopyGapCover(0,0,0),0)
  assert.equal(canopyGapCover(255,1,1),0)
  const shade=canopyGapCover(255,.34,.34)
  const half=canopyGapCover(255,.51,.51)
  assert.ok(half>0&&half<shade&&shade<255)
  assert.ok(canopyGapCover(128,.34,.34)<shade)
})

test('이중 셀 커스틱은 얕은 물에서 흐름을 따라 변하고 깊은 소에서는 사라진다',()=>{
  const map=causticSurface()
  assert.equal(map.length,128*128*2)
  let nonZero=0,moved=0
  for(let y=0;y<64;y+=2)for(let x=0;x<64;x+=2){
    const a=sampleCausticDual(map,x,y,3.2,1.4,.15,0,.9,.4,1)
    const b=sampleCausticDual(map,x,y,3.2,1.4,.15,1.8,.9,.4,1)
    assert.ok(a>=0&&a<=1&&b>=0&&b<=1)
    if(a>0)nonZero++
    if(Math.abs(a-b)>.12)moved++
  }
  assert.ok(nonZero>80,'커스틱 빛 띠가 충분히 생성되어야 한다')
  assert.ok(moved>50,'커스틱이 시간에 따라 흐름 방향으로 움직여야 한다')
  assert.equal(causticDepthEnvelope(.005,.005,1),0)
  assert.ok(causticDepthEnvelope(.08,.08,1)>.95)
  assert.ok(causticDepthEnvelope(.08,.08,1)>causticDepthEnvelope(.26,.26,1))
  assert.equal(causticDepthEnvelope(.40,.40,1),0)
})

test('수면 반짝임은 역광일수록 강하고 연안 스워시 포말은 얕은 물에서만 시간에 따라 변한다',()=>{
  const backH=groundHalfVector(fieldSun(0,.75))
  const sideH=groundHalfVector(fieldSun(90,.75))
  const frontH=groundHalfVector(fieldSun(180,.75))
  const backF=waterBacklightFactor(backH.y,backH.z)
  const sideF=waterBacklightFactor(sideH.y,sideH.z)
  const frontF=waterBacklightFactor(frontH.y,frontH.z)
  assert.ok(backF>sideF&&sideF>frontF)
  const gBack=waterSpecularGlint(.99,.65,backF,.7,.4,.92,.88,.95,0,.15,.75)
  const gSide=waterSpecularGlint(.99,.65,sideF,.7,.4,.92,.88,.95,0,.15,.75)
  const gFront=waterSpecularGlint(.99,.65,frontF,.7,.4,.92,.88,.95,0,.15,.75)
  assert.ok(gBack>gSide*2&&gSide>gFront&&gFront>0)
  assert.equal(waterSpecularGlint(.99,.65,backF,.7,.4,.92,.88,.95,0,.15,0),0)
  assert.equal(coastalSwashLace(.30,100,.2,0,.9,0),0)
  const s0=coastalSwashLace(.012,18,.2,0,.78,0)
  const s1=coastalSwashLace(.012,18,.2,128,.78,0)
  assert.ok(s0>0&&s0!==s1)
})
