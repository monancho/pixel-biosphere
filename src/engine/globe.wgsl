const pi = 3.14159265;
const globalLevel = 7.;

struct GlobeFrame {
  camera: vec4f, // 펼친 경위도, 확대 단계, 화면 픽셀당 각거리
  surface: vec4f, // 평면 비중, L7 비중, 임시 지표 준비, 구름 준비
  sun: vec4f, // 행성 고정 방향, 3시간 구름 표본 주소
  motion: vec4f, // 실행 시간, 태양 세기, 고도별 구름층 불투명도, 고도별 구름 그림자 세기
  fallbackAngle: vec4f, // 축소본·알베도 최소 각거리, 평면 경도 배율, 구면 지역 조각 사용
}

@group(0) @binding(3) var<uniform> globe: GlobeFrame;
@group(0) @binding(4) var planetMap: texture_2d<f32>;
@group(0) @binding(5) var initialMap: texture_2d<f32>;
@group(0) @binding(6) var weather: texture_2d_array<f32>;
@group(0) @binding(7) var globeSampler: sampler;

fn normal(angles: vec2f) -> vec3f {
  let c = cos(angles.y);
  return vec3f(c * cos(angles.x), sin(angles.y), c * sin(angles.x));
}

fn coordinates(n: vec3f) -> vec2f {
  return vec2f(atan2(n.z, n.x) / tau + .5, acos(clamp(n.y, -1., 1.)) / pi);
}

// 펼친 격자는 극을 건너면 행을 거울 반전하고 경도를 반 바퀴 옮긴다.
fn fold(uv: vec2f) -> vec2f {
  let row = uv.y - 2. * floor(uv.y * .5);
  return vec2f(fract(uv.x + select(0., .5, row >= 1.)), min(row, 2. - row));
}

fn addressAt(pixel: vec2f, angle: f32) -> vec2f {
  let offset = (pixel - screenSize() * .5) * angle / tau;
  return globe.camera.xy + offset * vec2f(globe.fallbackAngle.z, 2.);
}

fn flatAddress(pixel: vec2f) -> vec2f { return addressAt(pixel, globe.camera.w); }

fn flatNormal(uv: vec2f) -> vec3f {
  return normal((uv - .5) * vec2f(tau, -pi));
}

fn surfaceRay(offset: vec2f, radius: f32) -> vec3f {
  let center = (globe.camera.xy - .5) * vec2f(tau, -pi);
  let e = vec3f(-sin(center.x), 0., cos(center.x));
  let p = offset * globe.camera.w / radius;
  let tangent = p / max(1., length(p));
  let z = sqrt(max(0., 1. - dot(tangent, tangent)));
  let sphere = normal(center) * z + e * tangent.x + normal(center + vec2f(0., pi * .5)) * -tangent.y;
  if(globe.surface.x == 0.){return sphere;}
  let plane = flatNormal(flatAddress(screenSize() * .5 + offset / radius));
  let direction = mix(sphere, plane, globe.surface.x);
  return normalize(select(sphere, direction, dot(direction, direction) > .0001));
}

fn cloudWeather4(addr: vec2f) -> vec4f {
  let size = vec2f(textureDimensions(weather));
  let halfRow = .5 / size.y;
  let coord = vec2f(addr.x, clamp(addr.y, halfRow, 1. - halfRow));
  let a = textureSampleLevel(weather, globeSampler, coord, 0, 0.);
  let b = textureSampleLevel(weather, globeSampler, coord, 1, 0.);
  return mix(a, b, globe.sun.w);
}

fn cloudWeather(uv: vec2f) -> vec3f {
  return cloudWeather4(fold(uv)).rgb;
}

fn polarCloudCover(uv: vec2f) -> f32 {
  let addr = fold(uv);
  let size = vec2f(textureDimensions(weather));
  let halfRow = .5 / size.y;
  let s = cloudWeather4(addr).a;
  let poleDist = min(addr.y, 1. - addr.y);
  if (poleDist < halfRow) {
    let opp = cloudWeather4(vec2f(fract(addr.x + .5), addr.y)).a;
    return mix(s, .5 * (s + opp), 1. - poleDist / halfRow);
  }
  return s;
}

fn cloudHash(cell: vec3i) -> f32 {
  let p = bitcast<vec3u>(cell);
  var h = (p.x * 1597334677u) ^ (p.y * 3812015801u) ^ (p.z * 2798796415u);
  h = (h ^ (h >> 16u)) * 2246822519u;
  return f32((h ^ (h >> 13u)) >> 8u) / 16777216.;
}

fn cloudNoise(p: vec3f) -> f32 {
  let cell = vec3i(floor(p));
  let f = fract(p);
  let w = f * f * (3. - 2. * f);
  let a = mix(cloudHash(cell), cloudHash(cell + vec3i(1, 0, 0)), w.x);
  let b = mix(cloudHash(cell + vec3i(0, 1, 0)), cloudHash(cell + vec3i(1, 1, 0)), w.x);
  let c = mix(cloudHash(cell + vec3i(0, 0, 1)), cloudHash(cell + vec3i(1, 0, 1)), w.x);
  let d = mix(cloudHash(cell + vec3i(0, 1, 1)), cloudHash(cell + vec3i(1, 1, 1)), w.x);
  return mix(mix(a, b, w.y), mix(c, d, w.y), w.z);
}

fn windVectorMs(raw: vec3f) -> vec2f {
  // globe-source.worker.ts는 상층풍(m/s)을 128 + v * 2로 부호화한다.
  return (raw.yz * 255. - 128.) * .5;
}

fn windTangent(n: vec3f, windMs: vec2f) -> vec3f {
  let horiz = length(vec2f(n.x, n.z));
  let poleDamp = min(1., horiz / .12);
  let east = select(vec3f(0., 0., 1.), vec3f(-n.z, 0., n.x) / max(1e-4, horiz), horiz > 1e-4);
  let north = cross(east, n);
  let baseEast = select(-1.5, 2.0, abs(n.y) > .38);
  let flowMs = windMs + vec2f(baseEast, 0.) * (1. - smoothstep(1.5, 5.5, length(windMs)));
  return (east * flowMs.x + north * flowMs.y) * (.0022 * poleDamp);
}

fn cloudPattern(q: vec3f) -> f32 {
  let wx = cloudNoise(q * 4.4 + vec3f(1.7, 3.1, 5.3)) - .5;
  let wy = cloudNoise(q * 4.4 + vec3f(9.2, 2.8, 1.4)) - .5;
  let wz = cloudNoise(q * 4.4 + vec3f(4.5, 8.1, 6.7)) - .5;
  let warp = vec3f(wx, wy, wz);
  let warped = q * vec3f(8.2, 10.8, 8.2) + warp * 2.85;
  let b0 = cloudNoise(warped);
  let b1 = cloudNoise(warped * 2.15 + warp * 1.45 + vec3f(3.3, 7.1, 2.9));
  let b2 = cloudNoise(warped * 4.4 + vec3f(6.1, 1.9, 8.4));
  return .62 * b0 + .29 * b1 + .09 * b2;
}

// 반환값 x: 실제 구름 덩어리·띠 밀도, y: 기후 프레임 운량
fn cloudSample(n: vec3f) -> vec2f {
  let uv = coordinates(n);
  let time = globe.motion.x;
  let sample = cloudWeather(uv);
  let windMs = windVectorMs(sample);
  let vel = windTangent(n, windMs);
  let period = 20.;
  let phase = fract(time / period);
  let other = fract(phase + .5);
  let w = 1. - abs(phase * 2. - 1.);
  // 두 위상으로 이류해 전선 테두리는 상층풍을 따라 흐르되 기후 구름대 위치는 보존한다.
  let cosLat = max(.16, length(vec2f(n.x, n.z)));
  let driftUv = vec2f(windMs.x / cosLat, -2. * windMs.y) * (.0022 * period / tau * .40);
  let c1 = cloudWeather(uv - driftUv * (phase - .5)).x;
  let c2 = cloudWeather(uv - driftUv * (other - .5)).x;
  let cover = mix(c2, c1, w);
  let p1 = normalize(n - vel * ((phase - .5) * period));
  let p2 = normalize(n - vel * ((other - .5) * period));
  let blendGain = 1. / sqrt(w * w + (1. - w) * (1. - w));
  let pat = .5 + (mix(cloudPattern(p2), cloudPattern(p1), w) - .5) * blendGain;
  let uPat = smoothstep(.18, .82, pat);
  // 옅은 대기 테두리(wisp)와 두꺼운 중심 띠(core)를 겹쳐 자연스러운 구름 경계를 만든다.
  let raw = (cover - (1. - uPat) * .78) / .48;
  let wisp = smoothstep(-.18, .58, raw);
  let core = smoothstep(.16, .92, raw);
  let dens = (.34 * wisp + .66 * core) * smoothstep(.03, .20, cover);
  return vec2f(dens, cover);
}

// 지구본·고고도 구름층용: 3D 구면 필터 운량과 극 통과 접선 바람으로 극 방사 무늬를 제거한다.
fn cloudSampleGlobe(n: vec3f) -> vec2f {
  let uv = coordinates(n);
  let time = globe.motion.x;
  let sample = cloudWeather(uv);
  let windMs = windVectorMs(sample);
  let horiz = length(vec2f(n.x, n.z));
  let poleMix = smoothstep(.52, .18, horiz);
  let crossPole = vec3f(.85, 0., .52);
  let poleVel = (crossPole - n * dot(n, crossPole)) * .0030;
  let vel = mix(windTangent(n, windMs), poleVel, poleMix);
  let period = 20.;
  let phase = fract(time / period);
  let other = fract(phase + .5);
  let w = 1. - abs(phase * 2. - 1.);
  let p1 = normalize(n - vel * ((phase - .5) * period));
  let p2 = normalize(n - vel * ((other - .5) * period));
  let c1 = polarCloudCover(coordinates(normalize(n - vel * ((phase - .5) * period * .40))));
  let c2 = polarCloudCover(coordinates(normalize(n - vel * ((other - .5) * period * .40))));
  let cover = mix(c2, c1, w);
  let blendGain = 1. / sqrt(w * w + (1. - w) * (1. - w));
  let pat = .5 + (mix(cloudPattern(p2), cloudPattern(p1), w) - .5) * blendGain;
  let uPat = smoothstep(.18, .82, pat);
  let raw = (cover - (1. - uPat) * .78) / .48;
  let wisp = smoothstep(-.18, .58, raw);
  let core = smoothstep(.16, .92, raw);
  let dens = (.34 * wisp + .66 * core) * smoothstep(.03, .20, cover);
  return vec2f(dens, cover);
}

fn cloudShadow(n: vec3f, level: f32) -> f32 {
  if(globe.surface.w < .5){return 0.;}
  let altitude = dot(n, globe.sun.xyz);
  if(altitude <= .01){return 0.;}
  let footprint = normalize(n + globe.sun.xyz * (.008 / max(.18, altitude)));
  var c: vec2f;
  if(level >= 5.5){c = cloudSampleGlobe(footprint);}
  else{c = cloudSample(footprint);}
  var shadow = c.x;
  let cover = c.y;
  if(level < 6.5 && cover > .03){
    let time = globe.motion.x;
    let windMs = windVectorMs(cloudWeather(coordinates(footprint)));
    let vel = windTangent(footprint, windMs);
    let mesoW = (1. - smoothstep(3.5, 6.5, level)) * smoothstep(.5, 3., level);
    if(mesoW > .001){
      let mq = footprint * 135. - vel * (time * 22.);
      let m0 = cloudNoise(mq);
      let m1 = cloudNoise(mq * 2.1 + vec3f(4.1, 7.3, 2.9));
      let mPat = smoothstep(.26, .74, .65 * m0 + .35 * m1);
      let mCloud = smoothstep(0., 1., (cover - (1. - mPat) * .78) / .28);
      shadow = mix(shadow, .45 * shadow + .55 * mCloud, mesoW * .80);
    }
    let localW = 1. - smoothstep(.8, 3.2, level);
    if(localW > .001){
      let lq = footprint * 440. - vel * (time * 9.);
      let l0 = cloudNoise(lq);
      let l1 = cloudNoise(lq * 2.05 + vec3f(8.3, 1.7, 5.9));
      let lPat = smoothstep(.22, .78, .72 * l0 + .28 * l1);
      let lCloud = smoothstep(0., 1., (max(cover, shadow * .7) - (1. - lPat) * .76) / .30);
      shadow = mix(shadow, (.30 * shadow + .70 * lCloud) * smoothstep(.04, .22, cover + shadow * .5), localW);
    }
  }
  let strength = globe.motion.w * min(1.25, globe.motion.y);
  return min(.45, strength) * smoothstep(.01, .24, altitude) * shadow;
}

fn space(pixel: vec2f) -> vec3f {
  let p = vec2u(pixel);
  let star = select(0., .17, (((p.x + 319u) * 3877u) ^ ((p.y + 201u) * 7793u)) % 1381u == 0u);
  return vec3f(.039, .078, .118) + star;
}

fn solarLight(altitude: f32) -> vec3f {
  let night = mix(.27, .30, smoothstep(1., 7., globe.camera.z));
  let lit = mix(night, 1., smoothstep(-.17, .37, altitude));
  let tint = mix(vec3f(.72, .86, 1.12), vec3f(1.), smoothstep(-.15, .18, altitude));
  return mix(vec3f(1.), lit * tint, min(globe.motion.y, 1.));
}

fn globeColor(pixel: vec2f, ray: vec3f, aligned: bool) -> vec4f {
  let offset = pixel - screenSize() * .5;
  let radial = length(offset) * globe.camera.w;
  let flat = globe.surface.x;
  let disk = 1. - smoothstep(.992, 1.008, radial);
  let edge = max(0., 1. - abs(radial - 1.) * 24.) * (1. - flat);
  let sky = space(pixel) + vec3f(.035, .090, .150) * edge;
  if(disk <= 0.){return vec4f(sky, 1.);}

  let fromAtlas = globe.surface.y > select(arrivalThreshold(pixel), 0., aligned);
  let sampleAngle = select(select(globe.fallbackAngle.y, globe.fallbackAngle.x, fromAtlas), globe.camera.w, aligned);
  var address = fold(addressAt(pixel, sampleAngle));
  var n = flatNormal(address);
  if(flat < 1.){
    n = ray;
    address = coordinates(n);
  }
  var base = vec3f(.081, .162, .208);
  if(globe.surface.z > .5){
    let h = f32(textureDimensions(initialMap).y);
    let sampleUV = vec2f(address.x, clamp(address.y, .5 / h, 1. - .5 / h));
    base = textureSampleLevel(initialMap, globeSampler, sampleUV, 0.).rgb;
  }
  if(fromAtlas){
    let lod = clamp(globe.camera.z - globalLevel, 0., 3.);
    let level = i32(floor(lod)) + select(0, 1, fract(lod) > arrivalThreshold(pixel + vec2f(2., 1.)));
    let globeSize = vec2i(textureDimensions(planetMap, level));
    let coord = clamp(vec2i(vec2f(fract(address.x), address.y) * vec2f(globeSize)), vec2i(0), globeSize - 1);
    if(aligned){
      let halfRow = .5 / f32(globeSize.y);
      let color = textureSampleLevel(planetMap, globeSampler, vec2f(address.x, clamp(address.y, halfRow, 1. - halfRow)), 0.);
      base = mix(base, color.rgb, color.a * globe.surface.y);
    }else{
      let color = textureLoad(planetMap, coord, level);
      base = mix(base, color.rgb, color.a);
    }
  }

  let light = dot(n, globe.sun.xyz);
  base *= solarLight(light);
  let haze = edge * disk * (.2 + .8 * smoothstep(-.2, .4, light));
  return vec4f(mix(sky, base + vec3f(.025, .063, .096) * haze, disk), 1.);
}

fn globeWeather(color: vec4f, pixel: vec2f, ray: vec3f, lightSurface: bool) -> vec4f {
  if(globe.surface.w < .5 && !lightSurface){return vec4f(color.rgb, 1.);}
  let level = globe.camera.z;
  let offset = pixel - screenSize() * .5;
  let radial = length(offset) * globe.camera.w;
  if(globe.surface.x < 1. && radial > 1.025){return color;}
  let ground = ray;
  var rgb = color.rgb;
  if(lightSurface){rgb *= solarLight(dot(ground, globe.sun.xyz));}
  if(globe.surface.w < .5){return vec4f(rgb, 1.);}
  let shadow = cloudShadow(ground, level);
  rgb *= vec3f(1.) - shadow * vec3f(1.07, .99, .85);
  let layerOpacity = globe.motion.z;
  if(layerOpacity > .001){
    let descent = 1. - smoothstep(6.8, 10.6, level);
    let shell = mix(1.024, 1.09, descent);
    let n = surfaceRay(offset, shell);
    let light = dot(n, globe.sun.xyz);
    let brightness = smoothstep(-.15, .34, light);
    let twilight = max(0., 1. - abs(light + .02) / .16);
    let dens = cloudSampleGlobe(n).x;
    let crest = smoothstep(.22, .90, dens);
    let edgeMask = 1. - smoothstep(1.015, 1.035, radial);
    let opacity = layerOpacity * edgeMask;
    let nightCloud = vec3f(.075, .098, .150);
    let dayCloud = mix(vec3f(.62, .70, .77), vec3f(.91, .94, .96), crest);
    let vapor = mix(nightCloud, dayCloud, brightness) + vec3f(.11, .045, -.025) * twilight * (.35 + .65 * crest);
    rgb = mix(rgb, vapor, dens * opacity);
  }
  return vec4f(rgb, 1.);
}
