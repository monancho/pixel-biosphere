import test from 'node:test'
import assert from 'node:assert/strict'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {observationWorld} from '../src/core/field-observation.ts'
import {makeFieldGround} from '../src/ui/field-ground.ts'
import {mireField,mireHollowShare,mireShare} from '../src/ui/field-mire.ts'
import type {FieldBiome,FieldSite} from '../src/ui/field-types.ts'

function fakeBiome(over:Partial<FieldBiome['site']>,blend:FieldBiome['biomeBlend']=[{env:'bog',weight:1}],riverBank?:FieldBiome['riverBank']):FieldBiome{
  const site:FieldBiome['site']={
    annualC:12,warmC:20,coldC:4,moisture:.75,rain:1400,coverM:.5,elevationM:90,
    drainage:.22,depthM:0,aspectWarmth:0,sand:.35,gravel:.2,tide:0,snow:0,slope:.01,wind:.2,
    fracture:.1,carbonate:.1,lava:0,glacial:0,rockBed:.15,ponding:.80,salineBasin:0,
    domain:0,exposure:.1,fresh:.4,coast:0,rockName:'화강암',
    ...over
  }
  return {
    env:blend[0]?.env??'bog',
    groundColor:[110,115,88],
    depth:0,
    water:'dry',
    elevation:site.elevationM,
    flowX:0,
    flowY:0,
    biomeBlend:blend,
    site,
    riverBank,
  }
}

test('mireShare separates non-submerged wetlands from plains, forests, saline flats, and unstable gravel bars',()=>{
  const bog=fakeBiome({ponding:.78,moisture:.75,drainage:.25},[{env:'bog',weight:.75},{env:'upo',weight:.25}])
  const plain=fakeBiome({ponding:.08,moisture:.45,drainage:.31},[{env:'fynbos',weight:.7},{env:'satara',weight:.3}])
  const forestBank=fakeBiome({ponding:.55,moisture:.62,drainage:.26},[{env:'olympic',weight:.55},{env:'upo',weight:.35}])
  const saline=fakeBiome({ponding:.85,moisture:.80,salineBasin:.8},[{env:'upo',weight:1}])
  const gravelBar=fakeBiome({ponding:.85,moisture:.80},[{env:'upo',weight:1}],{
    stageM:.22,floorM:.30,accessM:.25,datumM:0,grade:.02,cut:0,gravel:.9,stable:.1,depthM:0,normalDepth:0
  })

  assert.ok(mireShare(bog)>0.9,`expected strong mireShare on bog, got ${mireShare(bog)}`)
  assert.equal(mireShare(plain),0)
  assert.equal(mireShare(forestBank),0)
  assert.equal(mireShare(saline),0)
  assert.equal(mireShare(gravelBar),0)
})

test('mireHollowShare grows with ponding and moisture and shrinks with better drainage',()=>{
  const dryish=fakeBiome({ponding:.65,moisture:.60,drainage:.35}).site
  const wet=fakeBiome({ponding:.95,moisture:.85,drainage:.15}).site
  assert.ok(mireHollowShare(wet)>mireHollowShare(dryish)+0.15)
})

test('mireField wraps cleanly across worldWidth and analytical slope matches finite differences',()=>{
  const worldWidth=2048
  const field=mireField(worldWidth,42)
  const b=fakeBiome({ponding:.82,moisture:.78,drainage:.20})

  // 경도 경계(0 == worldWidth)에서 높이와 젖은 골 비율이 일치한다.
  const a={...field(17,513,b,true)}
  const c={...field(17+worldWidth,513,b,true)}
  assert.ok(Math.abs(a.height-c.height)<1e-6)
  assert.ok(Math.abs(a.hollow-c.hollow)<1e-6)
  assert.ok(Math.abs(a.slopeX-c.slopeX)<1e-6)
  assert.ok(Math.abs(a.slopeY-c.slopeY)<1e-6)

  // 해석적 기울기 방향이 중앙차분과 일치하는지 여러 표본에서 확인한다.
  let aligned=0,checked=0
  for(let y=100;y<300;y+=23)for(let x=100;x<500;x+=29){
    const m={...field(x,y,b,true)}
    if(Math.hypot(m.slopeX,m.slopeY)<.02)continue
    // lobe 항을 제외한 평균 경사 방향을 2px 스케일에서 대조한다.
    const dx=field(x+1,y,b,false).height-field(x-1,y,b,false).height
    const dy=field(x,y+1,b,false).height-field(x,y-1,b,false).height
    checked++
    if(m.slopeX*dx+m.slopeY*dy>0)aligned++
  }
  assert.ok(checked>20 && aligned/checked>0.85,`expected analytical slope alignment, got ${aligned}/${checked}`)
})

test('makeFieldGround creates wet hollows and dry hummocks on non-submerged wetlands without adding water depth',()=>{
  const worldWidth=4096
  const b=fakeBiome({ponding:.88,moisture:.82,drainage:.18},[{env:'bog',weight:.6},{env:'upo',weight:.4}])
  const site:FieldSite={
    seed:101,env:'bog',water:'dry',site:b.site,originX:200,originY:300,worldWidth,worldHeight:4096,
    wrapX:(x)=>((x%worldWidth)+worldWidth)%worldWidth,
    sample:()=>b,
  }
  const g=makeFieldGround(site,96,96)
  let maxDepth=0,wetCount=0,dryCount=0,wetLuma=0,dryLuma=0
  for(let i=0;i<96*96;i++){
    if(g.depth[i]>maxDepth)maxDepth=g.depth[i]
    const luma=.2126*g.rgb[4*i]+.7152*g.rgb[4*i+1]+.0722*g.rgb[4*i+2]
    if(g.wetness[i]>.35){wetCount++;wetLuma+=luma}
    else if(g.wetness[i]<.08){dryCount++;dryLuma+=luma}
  }
  assert.equal(maxDepth,0,'non-submerged wetland must keep depth=0 everywhere')
  assert.ok(wetCount>500 && dryCount>500,`expected both wet hollows (${wetCount}) and dry hummocks (${dryCount})`)
  assert.ok(dryLuma/dryCount - wetLuma/wetCount > 25,'dry hummocks must be distinctly brighter than wet hollows')
})

test('real planet wetlands activate mire while dry plain EI2 and fixed forest fords stay inactive',()=>{
  const sol=observationWorld(continentalAtlas({...ALPINE_PLANET,seed:'솔바람'}),{kind:'river',offsetM:0}).observed
  const eun=observationWorld(continentalAtlas({...ALPINE_PLANET,seed:'은모래'}),{kind:'river',offsetM:0}).observed
  const avgShare=(world:typeof sol,x:number,y:number)=>{
    const site=world.windowAt(x,y,320,232)
    let sum=0,n=0
    for(let j=0;j<10;j++)for(let i=0;i<10;i++){
      const b=site.sample(site.wrapX(x-120+i*24),y-90+j*20)
      if(b.depth>0.006)continue
      sum+=mireShare(b);n++
    }
    return n?sum/n:0
  }
  assert.ok(avgShare(sol,97147,107755)>0.8,'SW2 wetland should activate mire')
  assert.ok(avgShare(eun,34352,31125)>0.8,'EW2 wetland should activate mire')
  assert.ok(avgShare(sol,42283,79147)>0.8,'SW1 wetland should activate mire')
  assert.equal(avgShare(eun,169472,47616),0,'EI2 plain must stay untouched')
  assert.equal(avgShare(sol,86476,27148),0,'fixed ford sol must stay untouched')
  assert.equal(avgShare(eun,160232,106952),0,'fixed ford eunA must stay untouched')
})
