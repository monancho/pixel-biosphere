import assert from 'node:assert/strict'
import {test} from 'node:test'
import {deciduousShare,groundSeason,leafHabit,leafKey,leafPigment,leafState,quantizeLeaf,seasonalPixel,summerLeaf} from '../src/ui/field-leaf-season.ts'

const temperate={warmC:19.8,coldC:8,moisture:.65},cool={warmC:14.9,coldC:1.6,moisture:.58}
const season=(day:number,strength=.72,dryness=.3)=>({phase:(day-1)/360,strength,dryness})

test('여름이 따뜻한 온대 숲에만 활엽·낙엽송이 섞이고 서늘한 침엽수림과 열대 우림은 상록이다',()=>{
  assert(deciduousShare('olympic',temperate)>.45)
  assert.equal(deciduousShare('olympic',cool),0)
  assert.equal(deciduousShare('danum',temperate),0)
  assert.equal(leafHabit('olympic/1','tree',cool,.01),'evergreen')
  assert.equal(leafHabit('olympic/1','tree',temperate,.01),'larch')
  assert.equal(leafHabit('olympic/1','tree',temperate,.99),'evergreen')
  assert.equal(leafHabit('ford/spruce','tree',temperate,0),'evergreen')
  assert.equal(leafHabit('satara/1','tree',temperate,.5),'drought')
  assert.equal(leafHabit('upo/1','reed',temperate,.5),'herb')
})

test('하지 무렵(수동 기본 91일)에는 모든 습성이 원화 색 그대로다',()=>{
  for(const habit of ['evergreen','deciduous','larch','drought','herb'] as const)for(const jitter of [0,.5,1]){
    const s=quantizeLeaf(leafState(habit,season(91,.9,.95),temperate,jitter,.5))
    assert.equal(leafKey(s),'',habit+' '+jitter)
  }
  assert.deepEqual(groundSeason(season(91,.9,.95)),{litter:0,straw:0,flush:0,dry:0})
  assert.equal(leafState('deciduous',undefined,temperate,.5,.5),summerLeaf)
})

test('활엽수는 봄에 연두, 가을에 물들고 겨울에 잎이 진다. 개체마다 시기와 색이 다르다',()=>{
  const spring=leafState('deciduous',season(45),temperate,.5,.5)
  assert(spring.flush>.5&&spring.turn===0)
  const autumn=[0,.3,.6,.9].map(t=>leafState('deciduous',season(210),temperate,t,t))
  assert(autumn.every(s=>s.turn>.45&&s.leaf>.5))
  assert(new Set(autumn.map(s=>s.palette)).size>=3)
  assert.notEqual(leafState('deciduous',season(240),temperate,0,.5).leaf,leafState('deciduous',season(240),temperate,1,.5).leaf)
  const winter=leafState('larch',season(300),temperate,.5,.5)
  assert(winter.leaf<.05&&winter.bare>.9)
  // 계절성이 약한 열대에서는 거의 변하지 않는다.
  assert(leafState('deciduous',season(300,.1),temperate,.5,.5).leaf>.99)
  assert(groundSeason(season(210)).litter>.4&&groundSeason(season(300)).straw>.9)
})

test('건기 갈변은 해가 낮은 반년에 건조한 곳에서만 나타난다',()=>{
  assert(leafState('drought',season(271,.2,.9),temperate,.5,.5).dry>.9)
  assert.equal(leafState('drought',season(271,.2,.2),temperate,.5,.5).dry,0)
  assert(leafState('drought',season(121,.2,.9),temperate,.5,.5).dry<.3)
})

test('원화 픽셀은 잎·목질로 나뉘고 낙엽 뒤에는 목질과 맨가지만 남는다',()=>{
  // 4×4 원화: 가운데 줄기(갈색), 양옆 잎(녹색)
  const w=4,h=4,color=new Uint8ClampedArray(w*h*4),occupied:number[]=[]
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,trunk=x===1
    color.set(trunk?[96,72,58,255]:[70+10*y,104+10*y,64,255],i*4);occupied.push(i)
  }
  const pig=leafPigment({kind:'shrub',width:w,height:h,ay:3,color,occupied:new Uint32Array(occupied)})
  assert.equal(pig.cls[1],0)
  assert.equal(pig.cls[3],1)
  const out=new Float32Array(3),bare=quantizeLeaf(leafState('deciduous',season(300),temperate,.5,.5))
  assert(seasonalPixel(out,color,pig,1,bare,true))
  assert.deepEqual(Array.from(out),[96,72,58])
  const left=occupied.filter(i=>pig.cls[i]&&seasonalPixel(out,color,pig,i,bare,false)).length
  assert.equal(left,0)
  const gold=quantizeLeaf(leafState('larch',season(212),temperate,.5,.5))
  seasonalPixel(out,color,pig,3,gold,true)
  assert(out[0]>out[2]+40&&out[0]>=out[1]-10)
})
