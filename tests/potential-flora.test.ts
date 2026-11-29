import test from 'node:test'
import assert from 'node:assert/strict'
import { ALPINE_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { floraColor,floraGuilds,floraScores,potentialFlora,potentialFloraAt,type FloraSite } from '../src/core/potential-flora.ts'
import { DETAIL,regionPatch } from '../src/core/region.ts'
import { gridNeighbors } from '../src/core/sphere.ts'

const group=(id:string)=>{const k=floraGuilds.findIndex(g=>g.id===id);assert(k>=0);return k}

test('세 행성의 식생 후보가 유한하며 건조지·고산·내륙림이 형성되고 열대림과 한랭대가 바로 붙지 않는다',()=>{
  const tropical=group('tropical'),tundra=group('tundra'),alpine=group('alpine'),bare=group('bare')
  for(const seed of ['솔바람','은모래','돌여울']){
    const a=continentalAtlas({...ALPINE_PLANET,seed}),map=potentialFlora(a)
    const warm=new Uint8Array(a.water.length),cold=warm.slice()
    const abundance=new Uint32Array(floraGuilds.length),highest=new Float32Array(floraGuilds.length)
    for(let i=0;i<a.water.length;i++){
      const r=potentialFloraAt(a,i),s=r.scores
      assert.equal(s.length,floraGuilds.length)
      for(let k=0;k<s.length;k++){
        assert(s[k]>=0&&s[k]<=1)
        highest[k]=Math.max(highest[k],s[k])
        if(r.site.domain&&![group('freshwater'),group('seagrass'),group('seaweed'),bare].includes(k))assert.equal(s[k],0)
      }
      warm[i]=Number(s[tropical]>.5);cold[i]=Number(s[tundra]>.5||s[alpine]>.5)
      const primary=map.primary[i];abundance[primary]++
      assert.equal(s[primary],Math.max(...s))
      if(i%113===0)assert.deepEqual([...map.colors.subarray(3*i,3*i+3)],floraColor(s,r.site.domain))
    }
    for(let k=0;k<highest.length;k++){
      const i=map.bestSites[k]
      assert.equal(i>=0,highest[k]>.20)
      if(i>=0)assert(potentialFloraAt(a,i).scores[k]>.20)
    }
    for(let i=0;i<warm.length;i++)if(warm[i])gridNeighbors(i,a.width,a.height,j=>assert.equal(cold[j],0),a.spherical)
    for(const id of ['tropical','temperate','boreal','meadow','sand','gravel','crevice','alpine','tundra','wetland'])assert(abundance[group(id)]>0)
    assert.equal(potentialFloraAt(a,map.bestSites[bare]).site.domain,0)
    assert.equal(potentialFlora(a),map)
  }
})

test('같은 사면에서 수분과 토심의 연속 변화로 건조 관목·초지·혼합림 점수가 겹쳐 바뀐다',()=>{
  const a=continentalAtlas(ALPINE_PLANET),r=potentialFloraAt(a,potentialFlora(a).bestSites[group('temperate')])
  const base={...r.site,domain:0,annualC:14,warmC:20,coldC:5,slope:.2,wind:.3,tide:0,coast:0,
    snow:0,salineBasin:0,fresh:0,ponding:0,coverM:.8}
  const scrub=group('scrub'),meadow=group('meadow'),forest=group('temperate')
  let last=floraScores({...base,moisture:.1})
  assert(last[scrub]>last[meadow]&&last[scrub]>last[forest])
  let overlap=false
  for(let j=1;j<=80;j++){
    const s=floraScores({...base,moisture:.1+j*.01})
    assert(Math.max(...s.map((v,k)=>Math.abs(v-last[k])))<.07)
    if(s[scrub]>.25&&s[meadow]>.25&&s[forest]>.25)overlap=true
    last=s
  }
  assert(overlap);assert(last[forest]>last[scrub]&&last[forest]>last[meadow])
  const bare={...base,exposure:.92,coverM:.025,fracture:.8,moisture:.4}
  assert(floraScores({...bare,carbonate:1})[group('carbonate')]>floraScores({...bare,carbonate:0})[group('carbonate')])
  assert(floraScores({...bare,lava:1})[group('lava')]>floraScores({...bare,lava:0})[group('lava')])
  assert(floraScores(bare)[forest]<last[forest]*.25)
})

test('폐쇄 염호변·조간대와 깊이별 해초·담수 수초·해조의 조건이 구분된다',()=>{
  const a=continentalAtlas(ALPINE_PLANET)
  const base:FloraSite={...potentialFloraAt(a,potentialFlora(a).bestSites[group('mangrove')]).site,
    domain:0,coast:0,tide:0,salineBasin:1,moisture:.4,snow:0}
  const get=(change:Partial<FloraSite>,id:string)=>floraScores({...base,...change})[group(id)]
  assert(get({},'salineflat')>.2);assert.equal(get({},'saltmarsh'),0);assert.equal(get({},'mangrove'),0)
  assert.equal(get({salineBasin:0,tide:1},'salineflat'),0);assert(get({salineBasin:0,tide:1},'saltmarsh')>.2)
  const sea={domain:2,depthM:1,rockBed:0,sand:.9}
  assert(get(sea,'seagrass')>get({...sea,rockBed:.8},'seagrass'))
  assert(get(sea,'seaweed')<get({...sea,rockBed:.8},'seaweed'))
  assert.equal(get({...sea,depthM:80},'bare'),1)
  assert.equal(get({...sea,depthM:80},'seagrass'),0);assert.equal(get(sea,'freshwater'),0)
  assert(get({domain:1,depthM:1,salineBasin:0},'freshwater')>get({domain:1,depthM:1,salineBasin:1},'freshwater'))
})

test('같은 지역 표본은 잘라낸 창과 경도 이음매에서 같은 분류와 기질을 되돌린다',()=>{
  const a=continentalAtlas(ALPINE_PLANET),map=potentialFlora(a)
  for(const i of [map.bestSites[group('crevice')],map.bestSites[group('temperate')],4199,0,a.water.length-1]){
    const x=i%a.width*DETAIL+30,y=Math.floor(i/a.width)*DETAIL+29
    const make=(left:number,top:number,size:number)=>regionPatch(a,left,top,size,size,false,DETAIL,true)
    const wide=make(x-3,y-3,7),small=make(x,y,1),wrapped=make(x+a.width*DETAIL,y,1)
    const expected=potentialFloraAt(a,i,{patch:wide,index:24})
    assert.deepEqual(potentialFloraAt(a,i,{patch:small,index:0}),expected)
    assert.deepEqual(potentialFloraAt(a,i,{patch:wrapped,index:0}),expected)
    assert(Number.isFinite(expected.site.depthM)&&expected.site.depthM>=0)
    if(i===4199)assert.equal(expected.site.domain,1)
  }
})

test('이웃 칸의 석회암 경계에서는 암종 이름이 바뀌어도 기질 및 균열 적합도가 양쪽으로 이어진다',()=>{
  const a=continentalAtlas(ALPINE_PLANET)
  const boundary=a.geology!.lithology.findIndex((rock,i,rocks)=>i%a.width<a.width-1&&rock===2&&rocks[i+1]!==2
    &&potentialFloraAt(a,i).site.domain===0&&potentialFloraAt(a,i+1).site.domain===0)
  assert(boundary>=0)
  const x=(boundary%a.width+1)*DETAIL,y=Math.floor(boundary/a.width)*DETAIL+DETAIL/2
  const patch=regionPatch(a,x-1,y,2,1,false,DETAIL,true)
  const left=potentialFloraAt(a,boundary,{patch,index:0}),right=potentialFloraAt(a,boundary+1,{patch,index:1})
  assert.notEqual(left.site.rockName,right.site.rockName)
  assert(left.site.carbonate>.45&&left.site.carbonate<.55)
  assert(Math.abs(left.site.carbonate-right.site.carbonate)<.025)
  assert(Math.abs(left.site.fracture-right.site.fracture)<.025)
  assert(Math.abs(left.scores[group('carbonate')]-right.scores[group('carbonate')])<.08)
})
