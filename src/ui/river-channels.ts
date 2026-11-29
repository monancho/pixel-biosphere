// 하류 방향은 북쪽에서 시계 방향으로 0~7, 모서리는 북서·북동·남동·남서 순이다.
const directions = [7, 0, 1, 6, -1, 2, 5, 4, 3]
const horizontal = [6, 2, 2, 6], vertical = [0, 0, 4, 4], diagonal = [7, 1, 3, 5]

function corner(dx: number, dy: number) {
  return dy < 0 ? (dx < 0 ? 0 : 1) : (dx < 0 ? 3 : 2)
}

/** 하위 8비트는 강 중심에서 뻗는 물줄기, 다음 4비트는 이웃 대각선의 물폭이 차지한 모서리다. */
export function riverChannels(width: number, water: Uint8Array, downstream: Int32Array): Uint16Array {
  const links = new Uint16Array(water.length)
  for (let from = 0; from < water.length; from++) {
    const to = downstream[from]
    if (!water[from] || to < 0 || !water[to] || (water[from] !== 3 && water[to] !== 3)) continue
    const x = from % width, nextX = to % width
    let dx = nextX - x
    if (dx === width - 1) dx = -1
    if (dx === 1 - width) dx = 1
    const y = Math.floor(from / width), nextY = Math.floor(to / width), dy = nextY - y
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (!dx && !dy)) continue
    const direction = directions[(dy + 1) * 3 + dx + 1]
    if (water[from] === 3) links[from] |= 1 << direction
    if (water[to] === 3) links[to] |= 1 << ((direction + 4) % 8)
    if (dx && dy) {
      links[y * width + nextX] |= 1 << (8 + corner(-dx, dy))
      links[nextY * width + x] |= 1 << (8 + corner(dx, -dy))
    }
  }
  return links
}

/** 16×16 칸의 8×8 사분면에서 가로·세로·대각선 물줄기와 모서리만 조합한다. */
export function riverQuarter(links: number, q: number, river: boolean) {
  const flank = (links >> (8 + q)) & 1
  if (!river) return flank ? 16 : -1
  return ((links >> horizontal[q]) & 1) | (((links >> vertical[q]) & 1) << 1) |
    (((links >> diagonal[q]) & 1) << 2) | (flank << 3)
}
