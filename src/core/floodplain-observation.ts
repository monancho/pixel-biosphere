import type { RiverFloodplain } from './river-floodplain.ts'

/** 모델 물 재고 단위는 지구 평균 격자 면적에 1 mm를 곱한 값이다. */
export function floodVolumeUnit(cellCount:number){return 4*Math.PI*6371000**2/(1000*cellCount)}
export type FloodSamples={cells:Int32Array;connectedM3:Float64Array;isolatedM3:Float64Array}

/** 활성 하도 및 버려진 하도의 잔류수만 기록한다. 한 날짜의 아홉 시점이 같은 주소표를 공유한다. */
export function floodObservation(p:RiverFloodplain,showHistory=true){
  const cells=p.cells.slice(),n=cells.length,unit=floodVolumeUnit(p.water.length)
  return {cells,crestM:Float64Array.from(cells,i=>p.baseCrestM[i]),
    retentionM3:Float64Array.from(cells,i=>p.retention[i]*unit),
    previous:showHistory?p.history:null,
    connectedM3:new Float64Array(9*n),isolatedM3:new Float64Array(9*n)}
}
export type FloodObservation=ReturnType<typeof floodObservation>

const indices=new WeakMap<FloodSamples,Map<number,number>>()
export function floodSlots(book:FloodSamples){
  let slots=indices.get(book)
  if(!slots){slots=new Map();for(let k=0;k<book.cells.length;k++)slots.set(book.cells[k],k);indices.set(book,slots)}
  return slots
}
export function floodVolumesAt(book:FloodSamples,cell:number,hour:number){
  const i=floodSlots(book).get(cell)
  if(i===undefined)return {connectedM3:0,isolatedM3:0}
  const pos=Math.max(0,Math.min(8,hour/3)),k=Math.floor(pos),t=pos-k,n=book.cells.length
  const lower=k*n+i,upper=Math.min(8,k+1)*n+i
  function read(values:Float64Array){const lo=values[lower];return lo+t*(values[upper]-lo)}
  return {connectedM3:read(book.connectedM3),isolatedM3:read(book.isolatedM3)}
}

export function recordFloodHour(book:FloodObservation,p:RiverFloodplain,phase:number){
  const unit=floodVolumeUnit(p.water.length),offset=phase*book.cells.length
  for(let k=0;k<book.cells.length;k++){
    const i=book.cells[k]
    book.connectedM3[offset+k]=(p.water[i]-p.isolated[i])*unit
    book.isolatedM3[offset+k]=p.isolated[i]*unit
  }
}
