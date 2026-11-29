import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {fieldWorld} from '../src/core/field-world.ts'
import {makeFieldGround,sharedGroundCover} from '../src/ui/field-ground.ts'
import {groundWindowCache} from '../src/ui/field-ground-cache.ts'
import type {FieldBiome,FieldSite} from '../src/ui/field-types.ts'

function mockBiome(env:string,over:Partial<FieldBiome['site']>={}):FieldBiome{
  const site:FieldBiome['site']={
    domain:0,elevationM:220,annualC:13,warmC:21,coldC:5,rain:.65,moisture:.62,
    exposure:.12,coverM:.65,rockName:'화강암',fresh:.3,coast:0,drainage:.45,depthM:0,
    aspectWarmth:0,sand:.22,gravel:.14,tide:0,snow:0,slope:.04,wind:.22,
    fracture:.10,carbonate:.05,lava:0,glacial:0,rockBed:.12,ponding:.15,salineBasin:0,
    ...over,
  }
  return {
    env,water:'dry',site,depth:0,elevation:site.elevationM,
    groundColor:[132,124,96],biomeBlend:[{env,weight:1}],flowX:0,flowY:0,
  }
}

function mockSite(b:FieldBiome,originX=120,originY=240,worldWidth=4096):FieldSite{
  return {
    seed:31415,env:b.env,water:b.water,site:b.site,originX,originY,worldWidth,worldHeight:4096,
    wrapX:(x:number)=>((x%worldWidth)+worldWidth)%worldWidth,
    sample:()=>b,
  }
}

test('sharedGroundCover wraps cleanly across longitude and exposes both sunlit glades and shaded groves',()=>{
  const worldWidth=2048
  const cover=sharedGroundCover(worldWidth,77)
  let glades=0,groves=0
  for(let y=100;y<500;y+=16)for(let x=0;x<640;x+=16){
    const a={...cover(x,y)}
    const b={...cover(x+worldWidth,y)}
    assert.ok(Math.abs(a.grove-b.grove)<1e-6)
    assert.ok(Math.abs(a.mosaic-b.mosaic)<1e-6)
    assert.ok(Math.abs(a.trail-b.trail)<1e-6)
    if(a.glade>.7)glades++
    if(a.grove>.7)groves++
  }
  assert.ok(glades>40&&groves>40,`expected substantial glades (${glades}) and groves (${groves})`)
})

test('숲·초지·물가는 풀·이끼 카펫과 큰 양지/그늘 명암 구조를 만들고 사막·툰드라·극지는 성격을 유지한다',()=>{
  const analyze=(b:FieldBiome)=>{
    const g=makeFieldGround(mockSite(b),220,180)
    const lumas:number[]=[]
    let green=0,bare=0,warmGladeRB=0,warmN=0,coolShadeRB=0,coolN=0
    const cover=sharedGroundCover(4096,31415)
    for(let y=0;y<180;y++)for(let x=0;x<220;x++){
      const i=y*220+x,r=g.rgb[4*i],gr=g.rgb[4*i+1],bl=g.rgb[4*i+2]
      lumas.push(.2126*r+.7152*gr+.0722*bl)
      if(gr>r+4&&gr>bl+4)green++
      if(r>=gr-2&&r>bl+10&&(r+gr+bl)/3<195)bare++
      const c=cover(120+x,240+y)
      if(c.glade>.78){warmGladeRB+=r-bl;warmN++}
      else if(c.grove>.78){coolShadeRB+=r-bl;coolN++}
    }
    lumas.sort((a,b)=>a-b)
    const n=220*180
    return {
      greenPct:100*green/n,barePct:100*bare/n,
      spread:lumas[Math.floor(n*.9)]-lumas[Math.floor(n*.1)],
      warmRB:warmN?warmGladeRB/warmN:0,
      coolRB:coolN?coolShadeRB/coolN:0,
    }
  }

  const forest=analyze(mockBiome('olympic',{moisture:.72,warmC:17}))
  const plain=analyze(mockBiome('fynbos',{moisture:.45,warmC:26}))
  const riparian=analyze(mockBiome('upo',{moisture:.68,warmC:18}))
  const desert=analyze(mockBiome('mojave',{moisture:.08,warmC:32,exposure:.55}))
  const tundra=analyze(mockBiome('svalbard',{moisture:.55,warmC:5.5,exposure:.25}))
  const polar=analyze(mockBiome('polarbare',{moisture:.25,warmC:.5,snow:.5}))

  for(const [name,s] of [['forest',forest],['plain',plain],['riparian',riparian]] as const){
    assert.ok(s.greenPct>70,`${name} should be mostly green carpet, got ${s.greenPct.toFixed(1)}%`)
    assert.ok(s.barePct<18,`${name} should have low bare dirt, got ${s.barePct.toFixed(1)}%`)
    assert.ok(s.spread>55,`${name} should have strong macro value spread, got ${s.spread.toFixed(1)}`)
    assert.ok(s.warmRB>s.coolRB+18,`${name} glades should be warmer than cool shaded groves (${s.warmRB.toFixed(1)} vs ${s.coolRB.toFixed(1)})`)
  }
  assert.ok(desert.greenPct<5,`desert must stay non-carpeted, got ${desert.greenPct.toFixed(1)}%`)
  assert.ok(tundra.greenPct<10,`tundra must keep tundra character, got ${tundra.greenPct.toFixed(1)}%`)
  assert.ok(polar.barePct<5&&polar.greenPct<20,`polarbare must keep polar gravel character`)
})

test('큰 명암·카펫·모자이크 지면은 96px 타일 분할과 경도 이음매에서 픽셀 단위로 일치한다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,width:96,height:48,seed:'은모래'})
  const world=fieldWorld(atlas),cache=groundWindowCache()
  for(const x of [Math.floor(world.width*.35),world.width-19]){
    const site=world.windowAt(x,Math.floor(world.height*.45),128,112)
    const raw=makeFieldGround(site,128,112)
    const stitched=cache(site,128,112)
    assert.deepEqual(raw.rgb,stitched.rgb)
    assert.deepEqual(raw.normalX,stitched.normalX)
    assert.deepEqual(raw.normalY,stitched.normalY)
  }
})
