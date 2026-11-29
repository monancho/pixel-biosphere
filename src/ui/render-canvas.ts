export type RenderCanvas = HTMLCanvasElement | OffscreenCanvas
export type RenderContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export function renderCanvas(width:number,height:number):RenderCanvas {
  if(typeof document==='undefined')return new OffscreenCanvas(width,height)
  const canvas=document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  return canvas
}

export function renderContext(canvas:RenderCanvas,options?:CanvasRenderingContext2DSettings):RenderContext {
  return ('clientWidth' in canvas?canvas.getContext('2d',options):canvas.getContext('2d',options))!
}
