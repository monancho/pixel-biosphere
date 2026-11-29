import {test} from 'node:test'
import assert from 'node:assert/strict'
import {canopyField,canopyProjection,canopyVolume,crownSilhouette} from '../src/ui/field-canopy.ts'

const light={x:.86,y:0,z:0,power:1}
function crown(withLeaves:boolean){
  const width=21,height=48,ax=10,ay=46,n=width*height
  const color=new Uint8ClampedArray(n*4),tissue=new Uint8Array(n),occupied:number[]=[]
  for(let y=3;y<height;y++)for(let x=0;x<width;x++){
    const leaves=withLeaves&&y<26&&Math.abs(x-ax)>2
    if(!leaves&&x!==ax)continue
    const i=y*width+x;occupied.push(i);color[4*i+3]=255;tissue[i]=leaves?230:0
  }
  return crownSilhouette({width,height,ax,ay,color,tissue,occupied:Uint32Array.from(occupied)})
}

test('수관 반그늘은 실제 잎과 광원 방향에 반응하고 열린 땅과 줄기만 있는 곳은 하늘이 열린다',()=>{
  const tree={crown:crown(true),x:65,y:40,scale:1,flip:false,reach:120,density:1.7}
  const field=(x:number)=>canopyField([tree],0,0,128,80,{...light,x})
  const left=field(.86),right=field(-.86)
  function center(values:Uint8ClampedArray){
    let weighted=0,weight=0
    for(let i=0;i<values.length;i++){weighted+=(i%128)*values[i];weight+=values[i]}
    return weighted/weight
  }
  assert.ok(center(right)-center(left)>25)
  assert.ok(left.some(v=>v>128)&&left.some(v=>v>0&&v<64))
  assert.equal(left[40*128+121],0)
  assert.equal(canopyField([],0,0,128,80,light).some(Boolean),false)
  assert.equal(canopyField([{...tree,crown:crown(false)}],0,0,128,80,light).some(Boolean),false)
})

test('지면·수면의 마스크와 지표의 월드 표본은 일치하며 높은 수관 위에는 빛이 열린다',()=>{
  const tree={crown:crown(true),x:72,y:42,scale:1,flip:false,reach:118,density:1.65}
  const volume=canopyVolume([tree],480,3,128,80,light,1024)
  const adjacent=canopyVolume([{...tree,x:tree.x-37,y:tree.y+4}],517,-1,118,91,light,1024)
  let middle=0
  for(let y=8;y<78;y+=3)for(let x=40;x<125;x+=3){
    const wx=480+x,wy=3+y
    assert.equal(volume.sample(wx,wy),volume.ground[y*128+x]/255)
    for(const h of [0,6,21,38,72]){
      const value=volume.sample(wx,wy,h)
      assert.equal(value,adjacent.sample(wx+1024,wy,h))
      if(h===21&&value>.1)middle++
      if(h===72)assert.equal(value,0)
    }
  }
  assert(middle>4)
})

test('천정의 태양은 그림자를 옆으로 밀지 않고 낮은 전후광은 반대편 지면으로 뻗는다',()=>{
  const vertical=canopyProjection({x:0,y:1,z:0,power:1})
  assert(Math.abs(vertical.x)+Math.abs(vertical.y)===0)
  const front=canopyProjection({x:0,y:.4,z:.9,power:1}),rear=canopyProjection({x:0,y:.4,z:-.9,power:1})
  assert(front.y<0&&rear.y>0&&front.y===-rear.y)
})

test('화면 밖 수관과 경도 이음매의 반그늘은 같은 세계 픽셀에서 일치한다',()=>{
  const tree={crown:crown(true),x:64,y:32,scale:.86,flip:true,reach:120,density:1.65}
  const original=canopyField([tree],480,3,64,55,light)
  const next=canopyField([{...tree,x:tree.x-19,y:tree.y-6}],499,9,64,55,light)
  const wrapped=canopyField([{...tree,x:tree.x-32}],0,3,64,55,light)
  let covered=0
  for(let y=6;y<55;y++)for(let x=32;x<64;x++){
    const v=original[y*64+x]
    assert.equal(next[(y-6)*64+x-19],v)
    assert.equal(wrapped[y*64+x-32],v)
    if(v>0)covered++
  }
  assert.ok(covered>80)
})
