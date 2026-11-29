/** 경위도 배열은 구면의 표본 주소다. 벡터의 y축은 북극, 경도 0의 적도는 +x축이다. */
export type Vec3 = [number,number,number]
export const TAU=2*Math.PI
export const mod=(x:number,n:number)=>((x%n)+n)%n
export const dot=(a:Vec3,b:Vec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
export const cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
export function normalized(x:number,y:number,z:number):Vec3{
  const length=Math.hypot(x,y,z)||1
  return [x/length,y/length,z/length]
}
export function direction(lon:number,lat:number):Vec3{
  const c=Math.cos(lat)
  return [c*Math.cos(lon),Math.sin(lat),c*Math.sin(lon)]
}
export function angles(p:Vec3){
  return {lon:Math.atan2(p[2],p[0]),lat:Math.asin(Math.min(1,Math.max(-1,p[1])))}
}
export function cellAngles(i:number,w:number,h:number){
  return {lon:TAU*((i%w+.5)/w-.5),lat:Math.PI*(.5-(Math.floor(i/w)+.5)/h)}
}
export function cellAt(lon:number,lat:number,w:number,h:number){
  const x=mod(Math.floor((lon/TAU+.5)*w),w)
  return Math.max(0,Math.min(h-1,Math.floor((.5-lat/Math.PI)*h)))*w+x
}
export function rotate(p:Vec3,axis:Vec3,cos:number,sin:number):Vec3{
  const c=cross(axis,p),d=dot(axis,p)*(1-cos)
  return [p[0]*cos+c[0]*sin+axis[0]*d,p[1]*cos+c[1]*sin+axis[1]*d,p[2]*cos+c[2]*sin+axis[2]*d]
}
export function rowWeights(h:number){
  return Float64Array.from({length:h},(_,y)=>h*.5*(Math.cos(Math.PI*y/h)-Math.cos(Math.PI*(y+1)/h)))
}
export function gridNeighbors(i:number,w:number,h:number,visit:(j:number)=>void,sphere=false){
  const x=i%w,y=Math.floor(i/w)
  for(let dy=-1;dy<=1;dy++){
    const yy=y+dy
    if(yy<0||yy>=h){
      if(sphere){
        // 홀수 폭에서는 반대 자오선이 두 칸 사이에 있다. 양쪽에서 같은 이웃을 얻는다.
        for(let k=Math.floor(w/2)-1;k<=Math.ceil(w/2)+1;k++)visit(y*w+mod(x+k,w))
      }
    }else for(let dx=-1;dx<=1;dx++)if(dx||dy)visit(yy*w+mod(x+dx,w))
  }
}
