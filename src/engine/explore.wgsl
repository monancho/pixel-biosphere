const corners = array<vec2f, 6>(
  vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1),
);
override screenWidth: f32 = 320.;
override screenHeight: f32 = 232.;
fn screenSize() -> vec2f { return vec2f(screenWidth, screenHeight); }

struct TileVertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) source: vec4f,
  @location(2) @interpolate(flat) world: vec4f,
  @location(3) @interpolate(flat) edges: vec4f,
  @location(4) @interpolate(flat) extent: vec2f,
  @location(5) @interpolate(flat) neighborsA: vec4f,
  @location(6) @interpolate(flat) neighborsB: vec4f,
}

@vertex fn tileVertex(
  @builtin(vertex_index) vertex: u32,
  @location(0) rect: vec4f,
  @location(1) source: vec4f,
  @location(2) world: vec4f,
  @location(3) edges: vec4f,
  @location(4) neighborsA: vec4f,
  @location(5) neighborsB: vec4f,
) -> TileVertex {
  let uv = corners[vertex];
  let p = (rect.xy + rect.zw * uv) / screenSize();
  return TileVertex(vec4f(p * vec2f(2, -2) + vec2f(-1, 1), 0, 1), uv, source, world, edges, rect.zw, neighborsA, neighborsB);
}

@group(0) @binding(0) var tiles: texture_2d_array<f32>;
const bayer = array<f32, 16>(0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);

fn arrivalThreshold(pixel: vec2f) -> f32 {
  let p = vec2i(pixel) + vec2i(1, 2);
  return (bayer[(p.y & 3) * 4 + (p.x & 3)] + 0.5) / 16;
}

fn mipAux(v: TileVertex, q: vec2i, size: vec2i, offset: vec2i, layer: i32) -> vec4f {
  let bounded = clamp(q, vec2i(0), size - 1);
  if(v.source.w >= 0. && any(q != bounded)){
    let step = vec2i(sign(vec2f(q - bounded)));
    let grid = (step.y + 1) * 3 + step.x + 1;
    let index = grid - select(0, 1, grid > 4);
    let neighbors = select(v.neighborsA, v.neighborsB, index >= 4);
    let slot = i32(neighbors[index & 3]);
    if(slot >= 0){return textureLoad(tiles, q - size * step + offset, slot, 0);}
  }
  return textureLoad(tiles, bounded + offset, layer, 0);
}

fn tileColor(v: TileVertex) -> vec4f {
  let size = vec2i(vec2f(v.source.x, abs(v.source.y)));
  let uv = vec2f(v.uv.x, select(v.uv.y, 1 - v.uv.y, v.source.y < 0));
  let p = clamp(vec2i(floor(uv * vec2f(size))), vec2i(0), size - 1);
  let kind = i32(v.world.z);
  let layer = i32(v.source.z);
  if(kind >= 4){
    return textureLoad(tiles, p + vec2i(0,select(0,128,kind==5)), layer, 0);
  }
  if(kind == 1){
    return vec4f(fieldColor(p,layer,v.world.xy+vec2f(p),v.position.xy-.5),.5);
  }
  if(kind >= 2){
    let isL1 = kind == 2;
    let offsetY = select(128, 0, isL1);
    let auxOffsetX = select(64, 128, isL1);
    let color = textureLoad(tiles, p + vec2i(0, offsetY), layer, 0);
    let aux = textureLoad(tiles, p + vec2i(auxOffsetX, offsetY), layer, 0);
    let sun = light.sun.xyz;
    let sunStep = vec2f(.76 * sun.x, .55 * sun.z) / (.72 + .54 * max(0., sun.y));
    let stepScale = select(.45, .90, isL1);
    let offset = vec2i(auxOffsetX, offsetY);
    let s1 = mipAux(v, p + vec2i(round(sunStep * 3.2 * stepScale)), size, offset, layer);
    let s2 = mipAux(v, p + vec2i(round(sunStep * 7.8 * stepScale)), size, offset, layer);
    let castOcc = select(sat(s1.b * .38 + s2.b * .22), sat(max(s1.b, s1.g) * .68 + max(s2.b, s2.g) * .42), isL1);
    let w = v.world.xy + vec2f(p) * select(4., 2., isL1);
    return vec4f(mipColor(color.rgb, aux, castOcc, w, v.position.xy - .5, isL1), color.a * .5);
  }
  return textureLoad(tiles, p, layer, 0);
}

@fragment fn tileFragment(v: TileVertex) -> @location(0) vec4f {
  if(v.world.w < arrivalThreshold(v.position.xy)){discard;}
  let color = tileColor(v);
  if(v.source.w < 0.){return color;}
  var opacity = v.source.w;
  if(any(v.edges < vec4f(opacity))){
    let d = vec4f(v.uv, 1. - v.uv) * v.extent.xyxy;
    // 경계 폭을 세계 좌표에 고정해 스크롤 중에도 이음새가 직선으로 드러나지 않게 한다.
    let uv = vec2f(v.uv.x, select(v.uv.y, 1. - v.uv.y, v.source.y < 0.));
    let world = v.world.xy + uv * 256.;
    let bend = sin(world.yx * .04) + .5 * sin(world.yx * .087);
    let width = min(vec2f(48.) + 9. * bend, v.extent * .6);
    let edge = mix(v.edges, vec4f(opacity), smoothstep(vec4f(0.), width.xyxy, d));
    opacity = min(opacity, min(min(edge.x, edge.y), min(edge.z, edge.w)));
  }
  // RGBA8 알파의 상위 비트는 전역 조명이 필요한 지역 조각을 표시한다.
  let marker = select(0., 128., color.a > .75);
  return vec4f(color.rgb, (marker + 127. * opacity) / 255.);
}

@vertex fn screenVertex(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vertex], 0, 1);
}

@group(0) @binding(0) var fine: texture_2d<f32>;
@group(0) @binding(1) var coarse: texture_2d<f32>;
@group(0) @binding(2) var<uniform> blend: vec4f;
@group(0) @binding(8) var fallbackTiles: texture_2d<f32>;
@group(0) @binding(9) var previousWorld: texture_2d<f32>;
@group(0) @binding(10) var regionTiles: texture_2d_array<f32>;
@group(0) @binding(11) var regionSlots: texture_2d_array<u32>;

fn regionColor(address: vec2f, layer: i32, pixel: vec2f) -> vec4f {
  let size = vec2f(textureDimensions(regionSlots));
  let cell = vec2f(fract(address.x), min(address.y, .99999994)) * size;
  let slot = textureLoad(regionSlots, vec2i(cell), layer, 0);
  if(slot.x == 0u || f32(slot.z) / 255. < arrivalThreshold(pixel)){return vec4f(0.);}
  let width = 256u >> slot.y;
  let p = vec2i(fract(cell) * f32(width));
  let offset = select(0, 128, slot.y == 2u);
  return textureLoad(regionTiles, p + vec2i(0, offset), i32(slot.x - 1u), 0);
}

fn localOpacity(color: vec4f) -> f32 {
  return clamp((color.a * 255. - select(0., 128., color.a > .5)) / 127., 0., 1.);
}

fn localTerrain(pixel: vec2f, p: vec2i, ray: vec3f) -> vec4f {
  let a = textureLoad(fine, p, 0);
  let weightA = (1. - blend.x) * localOpacity(a);
  if(weightA >= 1.){return globeWeather(a, pixel, ray, a.a > .5);}
  let b = textureLoad(coarse, p, 0);
  let weightB = blend.x * localOpacity(b);
  var rgb = vec3f(0.);
  if(weightA > 0.){rgb += weightA * globeWeather(a, pixel, ray, a.a > .5).rgb;}
  if(weightB > 0.){rgb += weightB * globeWeather(b, pixel, ray, b.a > .5).rgb;}
  let gap = 1. - (weightA + weightB);
  if(gap > .00001){
    var base = vec4f(0.);
    if(blend.z > 2.5){base = textureLoad(fallbackTiles, p, 0);}
    if(base.a > 0.){base = globeWeather(base, pixel, ray, base.a > .75);}
    else{base = globeWeather(globeColor(pixel, ray, true), pixel, ray, false);}
    rgb += gap * base.rgb;
  }
  return vec4f(rgb, 1.);
}

fn terrainFrame(pixel: vec2f) -> vec4f {
  var ray: vec3f;
  if(globe.surface.x < 1.){
    ray = surfaceRay(pixel - screenSize() * .5, 1.);
  }else{
    ray = flatNormal(flatAddress(pixel));
  }
  if(globe.camera.z >= globalLevel){return globeWeather(globeColor(pixel, ray, false), pixel, ray, false);}
  let p = vec2i(pixel);
  if(blend.z > 1.5){return localTerrain(pixel, p, ray);}
  let threshold = (bayer[(p.y & 3) * 4 + (p.x & 3)] + 0.5) / 16;
  let sphereTiles = globe.fallbackAngle.w > .5;
  var address: vec2f;
  if(sphereTiles){address = coordinates(ray);}
  if(blend.y < arrivalThreshold(pixel)){
    if(blend.z > .5){
      var color: vec4f;
      if(sphereTiles){color = regionColor(address, 2, pixel);}
      else{color = textureLoad(fallbackTiles, p, 0);}
      if(color.a > 0.){return globeWeather(color, pixel, ray, color.a > .75);}
    }
    return globeWeather(globeColor(pixel, ray, false), pixel, ray, false);
  }
  var a: vec4f;
  var b: vec4f;
  if(sphereTiles){
    a = regionColor(address, 0, pixel);
    if(blend.x > 0.){b = regionColor(address, 1, pixel);}
  }else{
    a = textureLoad(fine, p, 0);
    b = textureLoad(coarse, p, 0);
  }
  let upperIsGlobe = globe.camera.z > globalLevel - 1. && globe.camera.z < globalLevel;
  let useB = (b.a > 0 || upperIsGlobe) && (a.a == 0 || blend.x > threshold);
  let color = select(a, b, useB);
  if(color.a == 0.){return globeWeather(globeColor(pixel, ray, false), pixel, ray, false);}
  // 근경과 근경 축소본은 자체 조명까지 합성해 반투명 표식으로 전달한다.
  return globeWeather(color, pixel, ray, color.a > .75);
}

@fragment fn screenFragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let color = terrainFrame(position.xy);
  if(blend.w >= 1.){return color;}
  return mix(textureLoad(previousWorld, vec2i(position.xy), 0), color, blend.w);
}
