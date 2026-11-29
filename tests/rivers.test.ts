import test from 'node:test'
import assert from 'node:assert/strict'
import { NEW_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { channelAnchor,DETAIL,regionCell,regionPatch } from '../src/core/region.ts'
import { nextRiverNode,riverNetwork } from '../src/core/rivers.ts'

test('여섯 행성에서 발원지·지류·본류의 차수·합류점·종착점이 같은 배수망을 따른다',()=>{
  for(const [seed,width,height,seaRatio] of [['솔바람',256,128,.70],['서릿길',33,17,.90],['설원',64,32,.10],['해안',129,65,.48],['산들',128,64,.70],['바위',512,256,.48]] as const){
    const a=continentalAtlas({...NEW_PLANET,seed,width,height,seaRatio}),r=a.rivers
    let sources=0,junctions=0
    for(const i of a.order){
      if(!r.active[i]){assert.equal(r.first[i],-1);continue}
      assert(r.active[r.stem[i]]);assert.equal(r.incoming[r.stem[i]],0)
      assert.equal(a.outlet[i],a.outlet[r.stem[i]])
      const children:number[]=[]
      for(let j=r.first[i];j>=0;j=r.sibling[j]){assert.equal(a.downstream[j],i);children.push(j)}
      assert.equal(children.length,r.incoming[i])
      if(children.length){
        const highest=Math.max(...children.map(j=>r.rank[j]))
        assert.equal(r.rank[i],highest+(children.filter(j=>r.rank[j]===highest).length>=2?1:0))
        assert.equal(a.runoff[r.primary[i]],Math.max(...children.map(j=>a.runoff[j])))
        assert.equal(r.stem[i],r.stem[r.primary[i]])
      }else{sources++;assert.equal(r.rank[i],1);assert.equal(r.stem[i],i)}
      if(children.length>=2&&a.water[i]!==1&&a.water[i]!==2)junctions++
      assert.equal(r.reach[i],children.length===1?r.reach[children[0]]:i)
      const j=a.downstream[i]
      if(j>=0){assert(r.active[j]);assert(r.head[i]>=r.head[j])}
      else assert(a.marine[i]||a.closed[i])
    }
    assert.equal(sources,r.sources);assert.equal(junctions,r.junctions)
    if(seed==='솔바람'){
      assert(junctions>1&&sources>junctions&&r.rank[r.example]>=3)
      const start=r.stem[r.example];let i=start
      while(i!==a.outlet[start]){i=nextRiverNode(a.downstream,r,i);assert(i>=0)}
    }
  }
})

test('인접 지역을 역순으로 생성해도 하폭·유량·수위·암석대와 모든 겹친 픽셀이 일치한다',()=>{
  const a=continentalAtlas(NEW_PLANET),p=channelAnchor(a,a.rivers.example)
  const x=Math.floor(p.x*DETAIL)-42,y=Math.floor(p.y*DETAIL)-32,columns=92,rows=65
  const all=regionPatch(a,x,y,columns,rows),right=regionPatch(a,x+44,y,48,rows),left=regionPatch(a,x,y,48,rows)
  const strata=regionPatch(a,x,y,columns,rows,true),eastStrata=regionPatch(a,x+44,y,48,rows,true)
  let crossings=0
  for(let j=0;j<rows;j++)for(let k=0;k<columns;k++){
    const i=j*columns+k
    for(const [from,section] of [[44,right],[0,left]] as const){
      if(k<from||k>=from+48)continue
      const n=j*48+k-from
      for(const key of ['owner','proximity','radius','height','rock','flow','stage'] as const)assert.equal(all[key][i],section[key][n])
      assert.deepEqual(all.rgba.subarray(i*4,i*4+4),section.rgba.subarray(n*4,n*4+4))
      if(from===44)assert.deepEqual(strata.rgba.subarray(i*4,i*4+4),eastStrata.rgba.subarray(n*4,n*4+4))
    }
    if(k===45&&all.proximity[i]<=0&&all.proximity[i+1]<=0)crossings++
    if(all.proximity[i]<=0){assert(all.height[i]<=all.stage[i]+.00001);assert(all.flow[i]>=0)}
  }
  assert(crossings>0);assert.notDeepEqual(all.rgba,strata.rgba)
})

for(const version of [4,7] as const)test('PB'+version+' 날짜변경선과 홀수 폭의 극점 건너편에서도 같은 하천 단면과 암석이 이어진다',()=>{
  const width=33,height=17,base=continentalAtlas({...NEW_PLANET,terrainVersion:version,width,height}),n=width*height
  // 시험 물길을 날짜변경선에서 시작해 북극 건너 바다로 보낸다.
  const belt=width-1,pole=0,mouth=Math.floor(width/2)
  const downstream=new Int32Array(n).fill(-1),runoff=new Float64Array(n),water=new Uint8Array(n)
  downstream[belt]=pole;downstream[pole]=mouth;water[belt]=water[pole]=3;water[mouth]=1
  runoff[belt]=8;runoff[pole]=12;runoff[mouth]=18
  const order=Int32Array.from([belt,pole,...Array.from({length:n},(_,i)=>i).filter(i=>i!==belt&&i!==pole&&i!==mouth),mouth])
  const rivers=riverNetwork({downstream,water,runoff,order,spill:base.spill})
  const a={...base,downstream,runoff,water,rivers}
  assert.equal(regionCell(a,.5,-.5),Math.floor(width/2+.5))
  const west=regionPatch(a,-16,-20,32,50),east=regionPatch(a,width*DETAIL-16,-20,32,50)
  assert.deepEqual(west.rgba,east.rgba);assert.deepEqual(west.owner,east.owner)
  const reflection=regionPatch(a,width*DETAIL/2-16,-30,32,50)
  let polarWater=0,seamWater=0
  for(let j=0;j<50;j++)for(let k=0;k<32;k++){
    const i=j*32+k,r=(49-j)*32+k
    if(west.bank&&east.bank&&reflection.bank){
      assert.equal(west.bank.floor[i],east.bank.floor[i]);assert.equal(west.bank.access[i],east.bank.access[i])
      assert.equal(west.bank.floor[i],reflection.bank.floor[r]);assert.equal(west.bank.access[i],reflection.bank.access[r])
    }
    assert.equal(west.rock[i],reflection.rock[r])
    assert.equal(west.owner[i],reflection.owner[r])
    if(west.proximity[i]<=0&&j===20)polarWater++
    if(west.proximity[i]<=0&&k===16)seamWater++
  }
  assert(polarWater>0&&seamWater>0)
})

test('확대 표본은 같은 합류점을 더 촘촘히 계산하고 하천 면적을 유지한다',()=>{
  const a=continentalAtlas(NEW_PLANET),p=channelAnchor(a,a.rivers.example)
  const x=Math.floor(p.x*DETAIL)-24,y=Math.floor(p.y*DETAIL)-20,w=48,h=40
  const base=regionPatch(a,x,y,w,h),fine=regionPatch(a,x*2,y*2,w*2,h*2,false,DETAIL*2)
  let water=0,fineWater=0,newHeights=0
  for(let j=0;j<h;j++)for(let k=0;k<w;k++){
    const n=j*w+k,f=4*j*w+2*k
    if(base.proximity[n]<=0)water++
    if(fine.height[f]!==fine.height[f+1])newHeights++
    for(const q of [f,f+1,f+2*w,f+2*w+1])if(fine.proximity[q]<=0)fineWater++
  }
  assert(water>w)
  assert(Math.abs(water-fineWater/4)<water*.025)
  assert(newHeights>w*h*.75)
  const half=regionPatch(a,x*2+w,y*2,w,h*2,false,DETAIL*2)
  for(let j=0;j<h*2;j++)assert.deepEqual(half.rgba.subarray(j*w*4,(j+1)*w*4),fine.rgba.subarray((2*j+1)*w*4,(2*j+2)*w*4))
})
