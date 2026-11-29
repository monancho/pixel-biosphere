// 중심선의 좌우와 회전 방향을 독립 판독한다. 중심선 한 격자 이내는 쪽을 단정하지 않는다.
export function bendSides(atlas, patch, channelAnchor, visitChannelArc, cellSize, step) {
  const curves = new Map()
  const sides = new Uint8Array(patch.owner.length)
  for (const [i, owner] of patch.owner.entries()) {
    if (owner < 0 || !patch.bank || !Number.isFinite(patch.bank.access[i])) continue
    let turns = curves.get(owner)
    if (!turns) {
      const start = channelAnchor(atlas,owner), points = [start]
      visitChannelArc(atlas,owner,{...start,flip:1},(x,y)=>points.push({x,y}))
      turns = []
      for (let k=1; k<points.length-1; k++) {
        const a=points[k-1], b=points[k], c=points[k+1]
        const ux=b.x-a.x, uy=b.y-a.y, vx=c.x-b.x, vy=c.y-b.y
        turns.push(Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy))
      }
      turns=[turns[0]??0,...turns,turns.at(-1)??0]
      curves.set(owner,turns)
    }
    const t=patch.bank.along[i]*(turns.length-1), k=Math.floor(t)
    const turn=turns[k]+((turns[k+1]??turns[k])-turns[k])*(t-k)
    const lateral=patch.bank.lateral[i]*cellSize
    sides[i]=Math.abs(turn)<.02 || Math.abs(lateral)<step ? 3 : turn*lateral>0 ? 1 : 2
  }
  return sides
}
