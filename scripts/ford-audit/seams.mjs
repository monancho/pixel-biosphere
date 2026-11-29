// 4방향에서 경계를 가로지르는 부호 있는 변화량을 따라간다. 좌표는 화면 좌상단 기준이다.
const directions = [[1,0],[0,1],[1,1],[1,-1]]

function runs(width, height, dx, dy, responses, source) {
  const segments = []
  function trace(x,y) {
    let firstX, firstY, length = 0, sign = 0
    function finish() {
      if (length >= 12) segments.push({source, x:firstX, y:firstY,
        endX:firstX+(length-1)*dx, endY:firstY+(length-1)*dy, dx, dy, length, sign})
    }
    while (x >= 0 && y >= 0 && x < width && y < height) {
      const value = responses[y*width+x]
      if (value !== sign) {
        finish()
        length = 0
        firstX = x
        firstY = y
        sign = value
      }
      if (value) length++
      x += dx
      y += dy
    }
    finish()
  }
  if (dx) for (let y=0; y<height; y++) trace(0,y)
  if (dy) for (let x=dx; x<width; x++) trace(x,dy>0 ? 0 : height-1)
  return segments
}

function distinct(segments) {
  const kept = []
  for (const s of segments.sort((a,b) => b.length-a.length)) {
    const duplicated = kept.some(k => {
      if (k.dx !== s.dx || k.dy !== s.dy) return false
      if (Math.abs((s.x-k.x)*s.dy-(s.y-k.y)*s.dx) > 3) return false
      const start = s.dx ? s.x : s.y, other = s.dx ? k.x : k.y
      return Math.min(start+s.length,other+k.length)-Math.max(start,other) >= .6*s.length
    })
    if (!duplicated) kept.push(s)
  }
  return kept
}

function edges(field, width, height, threshold, source, removeRamp = true) {
  const all = []
  for (const [dx,dy] of directions) {
    const normal = -dy+dx*width, along = dx+dy*width
    const limit = threshold*Math.hypot(dx,dy)
    const changes = new Float32Array(width*height)
    const responses = new Int8Array(width*height)
    for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
      if (x-dy<0 || x-dy>=width || y+dx>=height) continue
      const i = y*width+x, jump = field[i+normal]-field[i]
      let change = jump
      if (removeRamp) {
        if (x+dy<0 || x+dy>=width || y-dx<0 || x-2*dy<0 || x-2*dy>=width || y+2*dx>=height) continue
        const shoulder = (field[i]-field[i-normal]+field[i+2*normal]-field[i+normal])/2
        change = Math.sign(jump)*Math.max(0,Math.abs(jump)-Math.max(0,Math.sign(jump)*shoulder))
      }
      changes[i] = change
    }
    for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
      const i = y*width+x
      if (Math.abs(changes[i]) < limit*.25) continue
      const prev = x>=dx && y-dy>=0 && y-dy<height ? changes[i-along] : changes[i]
      const next = x+dx<width && y+dy>=0 && y+dy<height ? changes[i+along] : changes[i]
      const step = prev+changes[i]+next
      if (Math.abs(step) >= 3*limit && step*changes[i]>0) responses[i] = Math.sign(step)
    }
    all.push(...runs(width,height,dx,dy,responses,source))
  }
  return all
}

export function imageSeams({width,height,data}) {
  const light = new Float32Array(width*height), waterColor = new Float32Array(width*height)
  for (let i=0; i<light.length; i++) {
    const [r,g,b] = data.subarray(4*i,4*i+3)
    light[i] = .2126*r+.7152*g+.0722*b
    waterColor[i] = b-r
  }
  const segments = distinct([...edges(light,width,height,15,'luma',false), ...edges(waterColor,width,height,9,'blue-red',false)])
  for (const s of segments) {
    // 중점 둘레 25×25에서 청록색 수면과 둑 색이 함께 나타나는지 센다.
    const cx = Math.floor((s.x+s.endX)/2), cy = Math.floor((s.y+s.endY)/2)
    let wet = 0, dry = 0, total = 0
    for (let y=Math.max(0,cy-12); y<=Math.min(height-1,cy+12); y+=2) {
      for (let x=Math.max(0,cx-12); x<=Math.min(width-1,cx+12); x+=2) {
        const c = waterColor[y*width+x]
        if (c > 15) wet++
        if (c < -5) dry++
        total++
      }
    }
    s.bank = wet >= total*.09 && dry >= total*.09
  }
  return segments
}

export function sectionSeams(values, width, height, stride = 4) {
  const fields = stride === 7 ? [[0,.035,'physical'],[1,2,'dryWidth'],[2,.002,'grade'],[3,.16,'cut'],[4,.16,'shelf'],[5,.09,'optical']] :
    [[0,.035,'physical'],[1,.002,'grade'],[2,.16,'cut'],[3,.09,'optical']]
  const all = []
  for (const [channel,threshold,name] of fields) {
    const field = Float32Array.from({length:width*height},(_,i) => values[i*stride+channel])
    all.push(...edges(field,width,height,threshold,name))
  }
  return distinct(all)
}
