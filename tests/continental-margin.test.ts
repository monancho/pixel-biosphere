import test from 'node:test'
import assert from 'node:assert/strict'
import { ALPINE_PLANET,EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas,type ContinentalAtlas } from '../src/core/continental.ts'
import { coastalShares,coastalSupplyIndex,foreshoreBed,marginDepth } from '../src/core/continental-margin.ts'
import { marineSection,coastlineAt } from '../src/core/marine-section.ts'
import { channelAnchor,regionPatch } from '../src/core/region.ts'
import { marineTransmission } from '../src/ui/coastal-optics.ts'

const atlas=continentalAtlas({...EARTH_PLANET,terrainVersion:10}),m=atlas.margin!

test('연안과 외해가 맞닿는 격자행에서 광학 수심과 해저 법선이 이어진다',()=>{
  // 해안 혼합 표본의 마지막 행과 외해 첫 행. 각 열에서 경계의 변화량을 양옆 행과 비교한다.
  for(const [x,y] of [[3847,1824],[5315,2912]]){
    const p=regionPatch(atlas,x-1,y-3,3,7)
    assert(p.waterKind.every(kind=>kind===1))
    for(let i=0;i<p.waterKind.length;i++){
      const depthM=-p.bank!.waterbed[i]
      assert(Math.abs(p.waterDepth[i]-depthM/(16+depthM))<1e-6)
    }
    for(let col=0;col<3;col++){
      for(const values of [p.waterDepth,p.normalNorth,p.normalEast]){
        const delta=(row:number)=>Math.abs(values[row*3+col]-values[(row-1)*3+col])
        assert(delta(3)<=Math.max(delta(2),delta(4))+.001)
      }
    }
  }
})

test('지역 대륙붕의 밝기는 서쪽 하구의 물가를 따르고 섬 사이 외해에서 사라진다',()=>{
  // 질감 점묘가 차지하는 면적에 좌우되지 않도록 같은 해수 표본의 녹색 중앙값을 읽는다.
  function green(a:ContinentalAtlas,x:number,y:number,width:number,rows:number){
    const p=regionPatch(a,x,y,width,rows)
    assert(p.waterKind.every(kind=>kind===1))
    const values=p.rgba.filter((_,i)=>i%4===1).sort()
    return values[Math.floor(values.length/2)]
  }
  const near=green(atlas,3747+25,1624+131,60,8),shelf=green(atlas,3747+25,1624+140,60,8)
  const offshore=green(atlas,3747+25,1624+200,60,8)
  assert(near>shelf && shelf-offshore>=7)
  const island=continentalAtlas({...ALPINE_PLANET,seed:'은모래'})
  for(const x of [468,492,516]){
    const gap=green(island,7645+x,4377+192,12,12),open=green(island,7645+x,4377+288,12,12)
    assert(Math.abs(gap-open)<=1)
  }
  assert(green(island,7645+516,4377+48,12,12)-green(island,7645+516,4377+192,12,12)>10)
})

test('대륙붕과 해저 골은 해수 아래에서 유역·바닥·재질 기준을 함께 보존한다',()=>{
  assert.equal(continentalAtlas({...EARTH_PLANET,terrainVersion:9}).margin,undefined)
  assert(m.sites['대륙사면']>=0&&m.sites['해저 협곡']>=0)
  let sea=0,canyons=0,narrow=Infinity,broad=0
  for(let i=0;i<atlas.marine.length;i++){
    if(!atlas.marine[i]){assert.equal(m.canyonM[i],0);continue}
    sea++
    const coast=m.origin[i],parent=m.shoreward[i]
    assert(coast>=0&&atlas.marine[coast]&&m.land[coast]>=0)
    assert(atlas.elevation[i]<0&&m.seaward[i]>0)
    if(parent>=0)assert(m.seaward[parent]<m.seaward[i]&&atlas.marine[parent])
    assert(Math.abs(coastalShares(m.rock[i],m.gravel[i],m.mud[i]).reduce((a,b)=>a+b)-1)<1e-6)
    if(coast===i){narrow=Math.min(narrow,m.shelfKm[i]);broad=Math.max(broad,m.shelfKm[i])}
    if(m.canyonM[i]>30)canyons++
  }
  assert(broad>narrow*3&&canyons>0&&canyons<sea*.1)
  assert(marginDepth(120,50,3000)>marginDepth(120,240,3000)*10)
  for(const cells of [512,2048,32768,131072])assert.equal(coastalSupplyIndex(4*cells/32768,cells),coastalSupplyIndex(4,32768))
  assert.equal(marineTransmission(0,.8),1)
  assert(marineTransmission(7,.05)>10*marineTransmission(7,.7))
  assert(marineTransmission(1500,0)<1e-15)
})

test('조간대 단면은 양 끝의 높이를 보존하고 갯벌·모래·자갈·암벽에 따라 연속으로 변한다',()=>{
  for(const [rock,mud,gravel] of [[1,0,0],[0,0,1],[0,0,0],[0,1,0]])for(const grade of [.1,1,20]){
    let last=-Infinity
    for(let z=-100;z<=100;z+=.25){
      const bed=foreshoreBed(z,rock,mud,gravel,.82,grade)
      assert(bed>last);last=bed
      if(z===0||Math.abs(z)===100)assert.equal(z,bed)
    }
  }
  for(const seed of ['솔바람','은모래']){
    const a=continentalAtlas({...EARTH_PLANET,seed,terrainVersion:10}),margin=a.margin!
    const widths:Record<string,number>={}
    for(const name of ['조간대 갯벌','모래 해변','자갈 해변','암벽 해안']){
      const i=margin.sites[name];assert(i>=0)
      const p=marineSection(a,i);assert(p.length>2&&p.every(row=>Number.isFinite(row.meters)))
      const low=coastlineAt(p,()=>-1),high=coastlineAt(p,()=>1)
      assert(low!==undefined&&high!==undefined&&low>high)
      widths[name]=low-high
    }
    assert(widths['조간대 갯벌']>widths['암벽 해안'],JSON.stringify({seed,widths}))
  }
})

test('기저 암벽 4km 이상의 해안에서 인접 6칸 길이의 해변이 일자로 잘리지 않는다',()=>{
  const a=atlas,c=channelAnchor(a,24668),w=410,h=56
  const p=regionPatch(a,Math.floor(c.x*64-320)+193,Math.floor(c.y*64-196)+116,w,h,false,64,true)
  const shore=[]
  for(let x=2;x<w-2;x++){
    let y=0
    while(y<h&&p.waterKind[y*w+x]===1)y++
    shore.push(y)
  }
  assert(Math.min(...shore)>0&&Math.max(...shore)<h)
  assert(Math.max(...shore)-Math.min(...shore)>7)
})

