export function detailHash(x:number,y:number,z:number,seed:number){
  let h=Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791)^seed
  h=Math.imul(h^(h>>>16),0x45d9f3b);return ((h^(h>>>16))>>>0)/4294967296
}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
export function regionNoise(x:number,y:number,z:number,seed:number){
  const ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z)
  let u=x-ix,v=y-iy,t=z-iz;u*=u*(3-2*u);v*=v*(3-2*v);t*=t*(3-2*t)
  function plane(k:number){
    return mix(mix(detailHash(ix,iy,k,seed),detailHash(ix+1,iy,k,seed),u),mix(detailHash(ix,iy+1,k,seed),detailHash(ix+1,iy+1,k,seed),u),v)
  }
  return mix(plane(iz),plane(iz+1),t)-.5
}
