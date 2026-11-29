import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createWorld } from '../src/core/engine.ts'
import { DEFAULTS } from '../src/core/balance.ts'
import { encodeSnapshot } from '../src/core/snapshot.ts'
import { visitBuild } from './browser-lab.mjs'

// 초원 위에 정해진 물길을 놓고 실제 파일 불러오기·지도 렌더링을 거친 색을 읽는다.
export async function verifyRiverScene(page) {
  const width=32,height=16,w=createWorld({...DEFAULTS,width,height,species:Array(6).fill(false)})
  const {land}=w
  for(const layer of [land.water,land.grass,land.shrub,land.forest,land.elevation])layer.fill(0)
  land.biome.fill(4);land.downstream.fill(-1)
  const cell=(x,y)=>y*width+x
  function channel(...points){
    for(let i=0;i<points.length;i++){
      const here=cell(...points[i]);land.water[here]=3
      if(i+1<points.length)land.downstream[here]=cell(...points[i+1])
    }
  }
  channel([7,6],[8,7],[9,8],[9,9],[10,10])
  channel([9,6],[8,7])
  channel([20,3],[20,4],[20,5]);channel([21,3],[21,4],[21,5])
  channel([31,2],[0,3],[1,3]);channel([12,0],[12,15])
  channel([23,8],[24,9],[25,10],[26,11],[27,12],[28,13])
  channel([22,7],[23,6],[24,5],[25,4],[26,3],[27,2])
  channel([15,12],[16,11]);land.water[cell(15,12)]=2
  land.water[cell(10,10)]=1
  const button=name=>page.getByRole('button',{name,exact:true})
  const map=page.locator('.planet-map')
  // 지도에 실제 붙은 청크를 확대 보간 전의 16픽셀 격자로 읽는다.
  await page.evaluate(({width,height})=>{
    window.riverTiles=new Map()
    const draw=CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage=function(source,...args){
      const result=draw.call(this,source,...args)
      if(!this.canvas.matches('.planet-map') || !(source instanceof HTMLCanvasElement) ||
        source.width!==128 || source.height!==128 || args.length!==4)return result
      const scale=Math.min(this.canvas.clientWidth/width,this.canvas.clientHeight/height)
      const [x,y,w,h]=args
      if(Math.abs(w-scale*8)>1 || Math.abs(h-scale*8)>1)return result
      const col=Math.round((x-(this.canvas.clientWidth-width*scale)/2)/(scale*8))
      const row=Math.round((y-(this.canvas.clientHeight-height*scale)/2)/(scale*8))
      if(col>=0 && col<4 && row>=0 && row<2)
        window.riverTiles.set(row*4+col,source.getContext('2d').getImageData(0,0,128,128).data)
      return result
    }
  },{width,height})
  async function load(){
    await page.evaluate(()=>window.riverTiles.clear())
    await button('설정').click()
    await page.locator('input[type=file]').setInputFiles({name:'강줄기.json',mimeType:'application/json',buffer:Buffer.from(encodeSnapshot(w))})
    await page.getByText('관측 파일을 열었습니다.').waitFor()
    await button('닫기').click()
    await map.focus();await page.keyboard.press('0')
    await page.waitForFunction(()=>document.querySelector('.zoom-factor').textContent==='1×'&&
      document.querySelector('.live-pill').textContent==='일시정지')
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    await page.waitForFunction(()=>window.riverTiles.size===8)
  }
  // 화면을 16픽셀 원본 좌표로 되읽는다. 수면에서 쓰는 팔레트 네 색에는 초원색이 없다.
  async function ink(points){
    return page.evaluate(points=>{
      const colors=new Set([0x285165,0x396f7e,0x57949a,0x89b8a8])
      return points.map(([x,y])=>{
        const pixels=window.riverTiles.get(Math.floor(y/128)*4+Math.floor(x/128))
        const i=4*((y%128)*128+x%128)
        return colors.has((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2])
      })
    },points)
  }
  await load()
  // 대각선 두 갈래와 남쪽으로 이어지는 합류점, 청크 경계, 호수 출구, 하구.
  const joins=[[121,105],[135,119],[140,124],[143,127],[150,134],[148,107],[136,119],
    [152,148],[156,156],[159,159],[160,160],[252,195],[259,188]]
  const joinColors=await ink(joins)
  assert.deepEqual(joins.filter((_,i)=>!joinColors[i]),[],'합류·물가·청크 경계에서 물색이 빠진 원본 픽셀')
  // 양 끝의 샘·하구를 벗어난 네 칸 전체에서 수직·수평 단면의 양쪽 둑까지 검사한다.
  let sections=0
  for(const [slope,xStart,yStart] of [[1,24*16,9*16],[-1,23*16,3*16]]){
    for(const horizontal of [true,false]){
      const points=[]
      for(let i=0;i<64;i++){
        const axis=(horizontal?yStart:xStart)+i
        const mid=slope===1 ? (horizontal?axis+240:axis-240) : 479-axis
        for(let d=-5;d<=5;d++)points.push(horizontal?[mid+d,axis]:[axis,mid+d])
      }
      const wet=await ink(points)
      for(let i=0;i<64;i++){
        assert.deepEqual(wet.slice(i*11,(i+1)*11),[false,...Array(9).fill(true),false],
          `기울기 ${slope}, ${horizontal?'행':'열'} ${(horizontal?yStart:xStart)+i}의 강폭`)
        sections++
      }
    }
  }
  const wrap=[[508,44],[510,46],[511,47],[0,48],[1,49],[3,51],[7,55]]
  assert.ok((await ink(wrap)).every(Boolean),'경도 이음새의 물줄기')
  const gaps=[[20*16+15,4*16+7],[21*16,4*16+7],[12*16+7,0],[12*16+7,255]]
  assert.deepEqual(await ink(gaps),[false,false,false,false],'평행 하천 사이 또는 위도 양 끝의 잘못된 연결')
  land.downstream[cell(7,6)]=-1
  await load()
  assert.deepEqual(await ink([[126,110],[148,107]]),[false,true],'같은 날짜 파일의 바뀐 하류')
  return {diagonalSections:sections,widthPerSection:9,joins:joins.length,wrap:wrap.length,gaps:gaps.length,replacedDrainage:true}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)
  console.log(JSON.stringify(await visitBuild(verifyRiverScene,{reducedMotion:'reduce'})))
