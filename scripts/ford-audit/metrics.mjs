import {imageSeams, sectionSeams} from './seams.mjs'

const depthLimits = [0,2,5,10,20,40]
const round = n => Number(n.toFixed(3))

// 안정된 마른 지면에서부터 마른 픽셀만 거슬러 각 물선의 최단 격자 거리를 얻는다.
export function gravelWidth(habitat, width, height) {
  const distance = new Int32Array(habitat.length).fill(-1), queue = new Int32Array(habitat.length)
  let tail = 0
  for (let i=0; i<habitat.length; i++) if (habitat[i] === 3) { distance[i] = 0; queue[tail++] = i }
  function neighbors(i) {
    const x = i%width, adjacent = []
    if (x > 0) adjacent.push(i-1)
    if (x+1 < width) adjacent.push(i+1)
    if (i >= width) adjacent.push(i-width)
    if (i+width < habitat.length) adjacent.push(i+width)
    return adjacent
  }
  for (let head=0; head<tail; head++) {
    const i = queue[head]
    for (const j of neighbors(i)) if (habitat[j] === 0 && distance[j] < 0) {
      distance[j] = distance[i]+1
      queue[tail++] = j
    }
  }
  const widths = []
  let censored = 0
  for (let i=0; i<habitat.length; i++) {
    if ((habitat[i] !== 3 && habitat[i] !== 0) || !neighbors(i).some(j => habitat[j] === 1)) continue
    const d = distance[i], x = i%width, y = Math.floor(i/width)
    if (d < 0 || d > 1+Math.min(x,y,width-x-1,height-y-1)) censored++
    else widths.push(d)
  }
  widths.sort((a,b) => a-b)
  const percentile = p => widths.length ? widths[Math.floor((widths.length-1)*p)] : null
  const histogram = {}
  for (const d of widths) histogram[d] = (histogram[d] ?? 0)+1
  return {unit:'px', measured:widths.length, censored, p10:percentile(.1), median:percentile(.5), p90:percentile(.9), histogram}
}

export function depthColors(day, sections, habitat, depthM) {
  const groups = depthLimits.slice(1).map((high,i) => ({lowCm:depthLimits[i],highCm:high,pixels:0,sums:[0,0,0]}))
  const limits = depthLimits.map(v => Math.fround(v/100))
  for (let i=0; i<habitat.length; i++) {
    const m = depthM ? depthM[i] : sections[4*i]
    if (habitat[i] !== 1 || (!depthM && !Number.isFinite(sections[4*i+1])) || m < 0 || m > limits.at(-1)) continue
    const group = groups.find((_,k) => m < limits[k+1]) ?? groups.at(-1)
    group.pixels++
    for (let c=0; c<3; c++) group.sums[c] += day.data[4*i+c]
  }
  return groups.map(({lowCm,highCm,pixels,sums}) => {
    const mean = pixels ? sums.map(sum => sum/pixels) : null
    return {lowCm,highCm,pixels,meanRGB:mean?.map(round) ?? null,
      luma:mean ? round(.2126*mean[0]+.7152*mean[1]+.0722*mean[2]) : null}
  })
}

export function measure({day,sections,habitat,depthM}) {
  const {width,height} = day
  return {streamPixels:habitat.reduce((n,v) => n+Number(v===1),0),
    depthColors:depthColors(day,sections,habitat,depthM), gravelWidth:gravelWidth(habitat,width,height),
    imageSeams:imageSeams(day), sectionSeams:sectionSeams(sections,width,height)}
}

// 지점 안에서 변화가 굽이 안쪽에 몰리는지 전체 습윤 표본의 안쪽 비율과 함께 비교한다.
export function depthLocations(a,b) {
  const changed=[0,0,0,0,0],wet=[0,0,0,0,0]
  let shallower=0,deeper=0
  for(let i=0;i<b.bend.length;i++){
    const side=b.bend[i]
    if(a.depthM[i]>0||b.depthM[i]>0)wet[side]++
    if(a.depthM[i]===b.depthM[i])continue
    changed[side]++
    if(a.depthM[i]>b.depthM[i])shallower++
    else deeper++
  }
  return {changed,wet,shallower,deeper,total:shallower+deeper}
}

export function difference(a,b) {
  let physical = 0, optical = 0, day = 0, raw = 0
  const equal = (a,b) => a === b || (Number.isNaN(a) && Number.isNaN(b))
  const pixelChanged = (a,b,j) => a[j] !== b[j] || a[j+1] !== b[j+1] || a[j+2] !== b[j+2] || a[j+3] !== b[j+3]
  for (let j=0; j<a.sections.length; j+=4) {
    physical += Number(!equal(a.sections[j],b.sections[j]))
    optical += Number(!equal(a.sections[j+3],b.sections[j+3]))
    day += Number(pixelChanged(a.day.data,b.day.data,j))
    raw += Number(pixelChanged(a.raw.data,b.raw.data,j))
  }
  return {physical,optical,day,raw,baselineRoots:a.roots,changedRoots:b.roots,
    rootsChanged:a.roots == null || b.roots == null ? null : a.roots !== b.roots}
}
