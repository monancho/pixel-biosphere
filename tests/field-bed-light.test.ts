import assert from 'node:assert/strict'
import {test} from 'node:test'
import {bedCover,softenCanopy} from '../src/ui/field-bed-light.ts'
import {fieldSun} from '../src/ui/field-light.ts'

test('한 수관 아래에서도 수면의 선명한 그림자와 깊은 바닥의 반그늘이 달라진다',()=>{
  const w=21,h=13,x=10,y=6
  const sharp=Uint8ClampedArray.from({length:w*h},(_,i)=>i%w>=x?255:0)
  const wide=new Uint8ClampedArray(w*h)
  softenCanopy(sharp,wide,new Uint16Array(w*h),w,h)
  const cover=(column:number,depth:number,shift=0)=>bedCover(sharp,wide,w,h,column,y,depth,shift,0)
  assert.equal(cover(x-1,0),0);assert.equal(cover(x,0),1)
  assert.ok(cover(x-1,1)>0 && cover(x,1)<1)
  assert.equal(cover(x-5,1),0);assert.equal(cover(x+5,1),1)
  assert.ok(cover(x-1,.75,1)>cover(x-1,.75,0))
  assert.ok(cover(x-1,.75,0)>cover(x-1,.75,-1))
  assert.equal(cover(x-1,0,1),cover(x-1,0,-1))
  assert.equal(cover(0,1,-4),0);assert.equal(cover(w-1,1,4),1)
})

test('빛 한 바퀴를 돌면 원래 방향으로 돌아오고, 동쪽과 서쪽은 반대이다',()=>{
  assert.deepEqual(fieldSun(360,.75),fieldSun(0,.75))
  assert.ok(fieldSun(90,1).x>0 && fieldSun(270,1).x<0)
})
