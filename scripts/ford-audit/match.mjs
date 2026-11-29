// 선분이 갈라지거나 합쳐져도 같은 자리에 남은 부분은 한 번만 센다.
function coveredSamples(line, others) {
  const {x,y,dx,dy,length} = line
  const samples = new Uint8Array(length)
  const norm = dx*dx+dy*dy
  for (const s of others) {
    if (s.dx !== dx || s.dy !== dy) continue
    const rx = s.x-x, ry = s.y-y
    if ((rx*dy-ry*dx)**2 > 4*norm) continue
    // 접선으로 투영한다. 대각선의 반 표본 오프셋은 픽셀 폭의 절반까지 포함한다.
    const start = (rx*dx+ry*dy)/norm
    const lo = Math.max(0, Math.ceil(start-.5))
    const hi = Math.min(length-1, Math.floor(start+s.length-1+.5))
    if (lo <= hi) samples.fill(1,lo,hi+1)
  }
  return samples.reduce((n,v)=>n+v,0)
}

export function matchSeams(before, after) {
  const missing = (lines,reference) => lines.filter(s => coveredSamples(s,reference)*5 < 3*s.length)
  const added = missing(after,before), resolved = missing(before,after)
  return {addedCount:added.length,resolvedCount:resolved.length,added,resolved}
}
