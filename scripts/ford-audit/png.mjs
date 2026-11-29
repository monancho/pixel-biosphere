import {createRequire} from 'node:module'
const {PNG} = createRequire(import.meta.url)('playwright-core/lib/utilsBundle')
export const readPng = bytes => PNG.sync.read(bytes)
export const writePng = image => PNG.sync.write(image)
export function markPng(image, segments) {
  const copy = {...image, data:Buffer.from(image.data)}
  for (const {x,y,dx,dy,length} of segments) {
    for (let k=0; k<length; k++) {
      const i = 4*((y+k*dy)*image.width+x+k*dx)
      copy.data.set([255,48,140,255],i)
    }
  }
  return PNG.sync.write(copy)
}
