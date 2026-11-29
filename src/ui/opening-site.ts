import type {World} from '../core/types.ts'

// 첫 관측 지점에서 실제로 함께 선택할 수 있는 동물 종 수를 센다.
export function openingSite(w:World):number {
  const {width,height}=w.settings, n=width*height
  const visitors=new Uint8Array(n)
  for(const a of w.animals){
    const cx=a.cell%width,cy=Math.floor(a.cell/width)
    for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
      if(dx*dx+dy*dy>9 || cy+dy<0 || cy+dy>=height)continue
      visitors[(cy+dy)*width+(cx+dx+width)%width]|=1<<a.species
    }
  }
  let best=Math.floor(n/2),highest=-Infinity
  for(let i=0;i<n;i++){
    if(w.land.water[i]===1||w.land.water[i]===2)continue
    let kinds=0
    for(let bits=visitors[i];bits;bits&=bits-1)kinds++
    const x=i%width,y=Math.floor(i/width)
    const coast=w.land.water[y*width+(x+3)%width] || w.land.water[Math.min(height-1,y+3)*width+x]
    const score=kinds*2+(coast?0.65:0)+w.land.forest[i]*.45+w.land.grass[i]*.2-Math.abs(x/width-.54)-Math.abs(y/height-.54)
    if(score>highest){highest=score;best=i}
  }
  return best
}
