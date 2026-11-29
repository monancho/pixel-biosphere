import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { NEW_PLANET } from '../src/core/balance.ts'
import { buildDrainage,continentalAtlas } from '../src/core/continental.ts'
import { createWorld,advance } from '../src/core/engine.ts'
import { seedHash } from '../src/core/random.ts'
import { encodeSettings,decodeSettings } from '../src/core/share.ts'
import { encodeSnapshot,decodeSnapshot } from '../src/core/snapshot.ts'
import { cellAngles,cellAt,direction,dot,gridNeighbors,rowWeights,TAU } from '../src/core/sphere.ts'
import { pickGlobe } from '../src/ui/globe.ts'

test('구면의 극을 가로지르는 이웃은 양방향이며 날짜 변경선과 극에서 투영 주소가 일치한다',()=>{
  for(const w of [32,33,97]){
    const h=33,rows=[0,1,h-1]
    for(const y of rows)for(let x=0;x<w;x++){
      const i=y*w+x,adj=new Set<number>()
      gridNeighbors(i,w,h,j=>adj.add(j),true)
      if(y!==1)assert(adj.has(y*w+(x+Math.floor(w/2))%w))
      for(const j of adj){const back:number[]=[];gridNeighbors(j,w,h,k=>back.push(k),true);assert(back.includes(i))}
      const camera=cellAngles(i,w,h)
      assert.equal(cellAt(camera.lon+TAU,camera.lat,w,h),i)
      assert.equal(pickGlobe(272,152,544,304,1,camera,w,h),i)
      assert.equal(pickGlobe(0,0,544,304,1,camera,w,h),-1)
    }
  }
})

test('구면 판은 일정한 축으로 회전하고 바다 비율은 위도별 실제 표면적으로 맞는다',()=>{
  for(const [width,height,seaRatio,seed] of [[33,17,.1,'극야'],[63,32,.9,'은모래'],[256,128,.48,'솔바람'],[512,256,.64,'해오름']] as const){
    const a=continentalAtlas({...NEW_PLANET,width,height,seaRatio,seed}),weights=rowWeights(height)
    let wet=0
    for(let i=0;i<a.water.length;i++){
      if(a.marine[i])wet+=weights[Math.floor(i/width)]
      const end=a.outlet[i];assert(a.water[end]===1||a.closed[end]===1)
      assert.equal(a.downstream[end],-1)
    }
    assert(Math.abs(wet-width*height*seaRatio)<=Math.max(...weights)*.501)
    const v=(step:number,k:number)=>{const p=a.steps[step].plates[k];return direction((p.x-.5)*TAU,(.5-p.y)*Math.PI)}
    for(let k=0;k<a.steps[0].plates.length;k++){
      const stride=dot(v(0,k),v(1,k));assert(stride<1&&stride>.98)
      for(let j=2;j<9;j++)assert(Math.abs(dot(v(j-1,k),v(j,k))-stride)<1e-12)
    }
    assert.notDeepEqual(a.steps[0].elevation,a.steps[8].elevation)
  }
})

test('북극을 넘어 바다로 흐르는 최단 하류를 찾는다',()=>{
  const width=64,height=32,z=new Float32Array(width*height).fill(.8),marine=new Uint8Array(z.length)
  z[0]=.1;z[width/2]=-.3;marine[width/2]=1
  const a=buildDrainage({...NEW_PLANET,width,height},z,marine)
  assert.equal(a.downstream[0],width/2);assert.equal(a.coast[0],1);assert.equal(a.outlet[0],width/2)
})

test('새 행성의 바다는 면적의 70%이고 같은 시드의 해수면만 올리면 기존 바다 대부분을 포함한다',()=>{
  const wet=continentalAtlas(NEW_PLANET),dry=continentalAtlas({...NEW_PLANET,seaRatio:.48})
  const weights=rowWeights(wet.height)
  let wetArea=0,dryArea=0,overlap=0
  for(let i=0;i<wet.marine.length;i++){
    const area=weights[Math.floor(i/wet.width)]
    wetArea+=wet.marine[i]*area;dryArea+=dry.marine[i]*area
    if(wet.marine[i]&&dry.marine[i])overlap+=area
  }
  assert(Math.abs(wetArea/wet.marine.length-.70)<.0001)
  assert(Math.abs(dryArea/dry.marine.length-.48)<.0001)
  assert(overlap/dryArea>.98)
  assert.deepEqual(wet.steps[8].owner,dry.steps[8].owner)
})

test('PB3의 기존 대륙을 복원하고 PB4의 공유·저장·재생 결과를 재현한다',()=>{
  const cfg={...NEW_PLANET,width:64,height:32}
  const legacy=continentalAtlas({...cfg,seaRatio:.48,terrainVersion:3})
  const digest=createHash('sha256')
  for(const a of [legacy.elevation,legacy.marine,legacy.province,legacy.downstream])digest.update(new Uint8Array(a.buffer))
  assert.equal(digest.digest('hex'),'045848380bd4498cb86539ac1f32f3d20a6c19434dcfe1910697cbcbc866124c')
  const code=encodeSettings(cfg);assert(code.startsWith('PB4.'));const w=createWorld(decodeSettings(code))
  const first=w.land.elevation.slice()
  assert.notDeepEqual(first,legacy.elevation)
  const other=continentalAtlas({...cfg,seed:String(seedHash('다른 대륙'))});assert.notDeepEqual(first,other.elevation)
  assert.deepEqual(continentalAtlas(cfg).elevation,first)
  advance(w,14);const loaded=decodeSnapshot(encodeSnapshot(w));assert.equal(loaded.settings.terrainVersion,4)
  advance(loaded,10);advance(w,10);assert.equal(encodeSnapshot(loaded),encodeSnapshot(w))
})
