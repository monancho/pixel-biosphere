// 0은 투명 픽셀이다. 각 계절과 밤은 이 32칸의 색 인덱스만 바꿔 쓴다.
export const palette = [
  null,'#263336','#384147','#285165','#396f7e','#57949a','#89b8a8','#d5dfc9',
  '#625d58','#80674d','#a17c52','#c6ab71','#ead49d','#2b503e','#3e694a','#5e8150',
  '#849654','#a7ad6c','#b39050','#b36543','#d9864c','#f1b862','#f5e5af','#50463e',
  '#778283','#aab1a5','#a38a6b','#c8ad80','#e4d9b5','#495061','#d88e9f','#b64c40',
]
const seasons = [
  {},{14:13,15:14,16:15,17:16},{14:15,15:18,16:11,17:18},{14:14,15:24,16:25,17:7,11:27,6:7},
]
const dusk = [0,1,1,3,3,4,5,25,23,23,9,26,27,13,13,14,15,16,10,19,19,20,12,2,29,24,9,26,25,2,30,31]
export function inks(season,night) {return palette.map((_,i)=>{const daylight=seasons[season][i]??i;return night?dusk[daylight]:daylight})}
export const grid = (w,h=w,fill=0) => ({w,h,data:new Uint8Array(w*h).fill(fill)})
export function dot(dst,x,y,ink) {if(x>=0&&x<dst.w&&y>=0&&y<dst.h) dst.data[y*dst.w+x]=ink}
export function rect(dst,x,y,w,h,ink) {for(let r=y;r<y+h;r++)for(let c=x;c<x+w;c++)dot(dst,c,r,ink)}
export function line(dst,x,y,ex,ey,ink) {
  const steps=Math.max(Math.abs(ex-x),Math.abs(ey-y),1)
  for(let t=0;t<=steps;t++)dot(dst,Math.round(x+(ex-x)*t/steps),Math.round(y+(ey-y)*t/steps),ink)
}
export function stamp(dst,x,y,rows,key) {
  for(let j=0;j<rows.length;j++)for(let i=0;i<rows[j].length;i++) {
    const c=rows[j][i]
    if(c==='.'||c===' ')continue
    if(!Object.hasOwn(key,c))throw Error('정의되지 않은 픽셀 '+c)
    dot(dst,x+i,y+j,key[c])
  }
}
export function blit(dst,src,x,y,w=src.w,h=src.h,flip=false) {
  for(let j=0;j<h;j++)for(let i=0;i<w;i++) {
    const col=flip?w-1-i:i
    const sx=Math.min(src.w-1,Math.floor((col+.5)*src.w/w))
    const color=src.data[Math.floor((j+.5)*src.h/h)*src.w+sx]
    if(color)dot(dst,x+i,y+j,color)
  }
}
export function changed(src,lut) {
  const out=grid(src.w,src.h)
  out.data.set(src.data.map(n=>lut[n]??n));return out
}
