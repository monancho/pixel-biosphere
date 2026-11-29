# 여울 근경 검수

같은 세계 좌표에서 두 버전의 하천을 렌더해 물가의 직선 경계, 수심별 색, 노출된 둑의 폭과 식물 배치를 비교한다. 비교 시트 파일은 브라우저에서 바로 열 수 있다.

기본 여울은 [솔바람 12곳](sites/sol.json)과 [은모래 12곳](sites/eun.json)이다. `suite`는 여기에 [고정 하천 4곳](fixed.json)과 [고정 자갈톱 4곳](pointbars.json)을 더한다. [아침 보고와 대표 8장](../../.work/morning/index.html) · [32곳 상세 비교 시트](../../.work/morning/comparison/index.html)

발원부 변경 전의 [솔바람 좌표](sites/legacy/sol.json)와 [은모래 좌표](sites/legacy/eun.json)는 과거 검수를 재현할 때 쓴다. [기존 24곳의 검수 보고서](../../.work/ford-audit/integration/review.md)

## 실행

Node.js 24 이상, 저장소의 잠금 파일에 지정된 개발 의존성, Microsoft Edge를 사용한다. 렌더에 사용할 다른 설치된 Chromium 채널은 `FORD_BROWSER_CHANNEL` 환경 변수로 지정할 수 있다. 픽셀 비교에는 양쪽 모두 같은 브라우저와 버전을 사용한다.

저장소 루트의 PowerShell에서 다음과 같이 실행한다. 변경 저장소에는 같은 근경 렌더 API가 있어야 한다. 기준과 변경에는 하나의 좌표 파일을 전달한다.

```powershell
$out = '.work/ford-audit/재현'
$baseRepo = "$out/base"
$changedRepo = "$out/changed"
foreach ($pair in @(@('6fabb75',$baseRepo), @('57e865e',$changedRepo))) {
  New-Item -ItemType Directory -Force $pair[1] | Out-Null
  git archive -o "$($pair[1]).tar" $pair[0] src
  tar -xf "$($pair[1]).tar" -C $pair[1]
}
foreach ($seed in 'sol','eun') {
  $sites = "scripts/ford-audit/sites/$seed.json"
  npm run ford-audit -- render $baseRepo $sites "$out/render/baseline/$seed"
  npm run ford-audit -- render $changedRepo $sites "$out/render/integrated/$seed"
  npm run ford-audit -- compare "$out/render/baseline/$seed" "$out/render/integrated/$seed" "$out/reports/$seed"
}
Invoke-Item "$out/reports/sol/index.html"
# 다른 시드의 좌표를 새로 선택하는 예
npm run ford-audit -- find . 새시드 "$out/새시드.json" 12

# 기본 여울과 고정 지점 32곳
npm run ford-audit -- suite "$out/32곳.json"
npm run ford-audit -- render $baseRepo "$out/32곳.json" "$out/기준32"
npm run ford-audit -- render $changedRepo "$out/32곳.json" "$out/변경32"
npm run ford-audit -- compare "$out/기준32" "$out/변경32" "$out/비교32" "기준 6fabb75" "통합본 57e865e"
```

`find`의 개수 기본값은 12다. 서로 다른 시드의 좌표를 한 목록에 넣을 때는 각 지점의 `id`를 고유하게 지정한다. `render`는 비어 있거나 새로 만들 폴더를 받는다. 모든 지점이 완료되면 렌더 폴더를 공개한다.

## 지점 선택과 렌더 조건

- 유입 구간이 있는 육상 하천 셀을 시드·셀 번호 해시 순으로 방문한다. 누적 유량 지표 `runoff`가 1차 하천은 6.4 이상, 2차 이상은 3.2 이상이어야 한다. 기본 크기 행성에서 작은 단일 지류가 발원 기준을 막 넘은 경우를 거르기 위한 값이다.
- 합류 구간은 중심선 매개변수의 ⅓, 일반 구간은 ½ 부근에서 실제 소유 구간과 `along ≥ 0.30`을 확인한다. 화면과 보간 여유를 포함한 25×19 노드에 유입 0이고 `along < 0.5`인 소유 구간이 하나라도 있으면 제외한다. 기본 여울은 서로 겹치지 않고 고정 8곳과도 화면이 겹치지 않는다.
- 화면의 11×9 표본에서 하천과 마른 지면이 각각 12개 이상이고 물선 부근에서 기울기를 읽을 수 있어야 한다. 후보 목표는 96곳과 요청 개수의 8배 중 큰 값이다. 물속 자갈톱이 검출된 표본이 많은 곳, 두 구간 이상이 합류한 하류, 유량이 작은 지류, 차수가 높은 본류를 포함한다.
- 마른 둑과 얕은 수로에서 측정한 물선 부근 기울기의 중앙값으로 완만한 둑과 급한 둑을 고른다. 수로 폭은 화면 중심에 가장 가까운 하천 표본에서 흐름의 수직 방향으로 양쪽을 4 px씩 걷고 잰 연속 수면 폭이다. 한쪽 512 px 안에 물끝이 없는 후보는 제외한다.
- 마른 표본의 숲 생물군 가중치 평균으로 숲과 개활지를 고른다. 고도와 하천 차수의 비가 큰 곳을 산지 상류 후보로, 바다까지 남은 하류 셀 수가 작은 곳을 해안 가까운 하류 후보로 쓴다. 각 축의 양 끝을 차례로 선택하며 이미 뽑은 셀은 제외한다. 선택 이유는 후보 안에서의 상대 순위를 뜻한다. 각 측정값은 좌표 JSON의 `survey`에 남는다.
- 지형 버전은 대상 저장소의 `ALPINE_PLANET`을 따른다. 렌더는 91일, 역광 0°, 직사광 75%, 평수위, 320 × 232 px다. 화면 밖 식물과 그림자를 포함한 버퍼에서 실제 근경 렌더러로 그린 뒤 중앙 화면을 자른다.
- 지점 폴더에는 `day.png`, 조명·식물 합성 전 바닥인 `raw.png`, `sections.bin`, `habitat.bin`이 생긴다. 단면은 좌상단부터 행 우선으로 픽셀당 little-endian Float32 네 값(수위−바닥 m, grade m/px, cut, 광학 수심)이다. 둑 단면이 없는 위치에는 참고 도구와 같이 물리 채널 0, grade·cut NaN을 저장한다. 마스크는 1바이트로 불안정한 마른 둑 0, 하천수 1, 기타 수면 2, 안정된 마른 지면 3을 기록한다.

추가 파일 `depth-m.bin`에는 제품이 반환한 젖은 픽셀의 실수심(`site.depthM`, Float32 m)을 저장하고 마른 지면은 0으로 둔다. `bend.bin`은 한 픽셀당 1바이트로 단면 미확인 0, 굽이 안쪽 1, 바깥쪽 2, 중심·직선 3, 제품의 물속 자갈톱 4다. 비교 시트의 실수심 지도는 변경 버전의 굽이 분류를 쓴다. 16px 지역 노드의 하도 접선 회전 방향과 횡단 위치로 안팎을 추정하며, 중심선 16px 이내와 회전각 0.02rad 미만은 따로 센다. 제품 자갈톱 표본은 실제 근경 픽셀의 `shelf.cover > 0`을 우선한다. 변화 중 안쪽 비율의 분모는 수심이 바뀐 픽셀이고, 비교용 안쪽 면적 비율의 분모는 두 버전 중 한 번이라도 물이 있는 픽셀이다.

## 지표 읽기

**신규·해소 선분.** 먼저 시트 오른쪽의 분홍색 신규 선분과 왼쪽의 하늘색 해소 선분을 본다. 화면 후보는 실선, 단면 후보는 점선으로 표시한다. 전체 검출 결과는 선택해 겹칠 수 있다. 각 지점의 `summary.json` 항목에서 `seams.image`와 `seams.section`은 개수·좌표를 제공한다. 신규가 있는 종류마다 `addedMap`에 위치 표시 PNG의 상대 경로가 있다.

각 선분을 반대편 **같은 종류·같은 방향**의 선분들과 대조한다. 법선 방향 거리가 2 px 이내인 선분을 접선 위에 투영하고, 픽셀 중심의 반 표본 폭까지 포함해 겹친 격자 표본의 합집합을 센다. 2 px는 경계 양옆에서 강한 반응이 바뀌는 오차를 허용하며, 대각선도 유클리드 수직거리를 쓴다. 60%는 기존 검출기의 중복 제거 기준과 같아 최소 길이 12에서 8개 이상이 겹쳐야 한다. 이 비율에 못 미친 변경 선분은 신규, 기준 선분은 해소다. 분할·병합은 여러 조각의 실제 겹침을 합산한다. 긴 선분의 일부만 남으면 긴 쪽만 미매칭일 수 있다. 두 채널에서 같은 경계를 검출할 수 있어 화면 안의 휘도·색차 채널이나 단면 안의 grade·cut 채널 간 전환은 허용한다. 신규는 **검출 결과의 변화**이므로 원본 화면과 단면을 함께 확인한다.

**직선 이음매.** 수평·수직·양쪽 45°에서 선분의 법선 방향 인접 표본 차이를 구한다. 접선 방향 세 표본의 평균이 임계값을 넘고, 중심 반응도 같은 부호로 임계값의 ¼ 이상인 격자 표본이 12개 이상 연속될 때 한 후보로 센다. 대각선은 법선 간격 √2를 보정한다. 같은 방향에서 법선 좌표의 차가 3 이내이고 짧은 선분의 60% 이상이 겹치면 긴 선분을 남긴다. JSON에는 양 끝 좌표, 방향, 연속 표본 수, 채널이 있다.

- 낮 화면은 감마 부호화 휘도 Y′의 15단계 또는 청색−적색의 9단계 변화를 쓴다. 선분 중점 주위 25 × 25에서 2 px 간격으로 표집한 청색−적색이 15 초과인 표본과 −5 미만인 표본이 각각 9% 이상이면 물가 후보로 표시한다. 나무줄기, 돌, 자연적으로 곧은 물가도 잡힐 수 있어 시트에서 원본 위에 후보를 겹쳐 확인한다.
- 단면은 일정한 경사도 검출되는 것을 줄이기 위해 양옆 기울기로 설명되는 변화량을 뺀다. 인접 임계값은 물리 수심 0.035 m, grade 0.002 m/px, cut 0.16, 광학 수심 0.09다. 7채널 참고 자료는 dryWidth 2와 shelf 0.16도 검사한다. 결측 표본은 구간을 끊는다. 화면 선분과 단면 선분은 별도 집계다.

**수심별 색.** 하천 픽셀의 실수심을 사용한다. 구 형식과 비교하면 양쪽 모두 유효한 둑 단면이 있는 하천 픽셀에서 수위−바닥을 사용한다. 물리 수심 구간은 [0, 2), [2, 5), [5, 10), [10, 20), [20, 40] cm다. 구간별 낮 화면 픽셀 수와 8비트 평균 RGB, Y′ = 0.2126R + 0.7152G + 0.0722B를 제공한다. 식물이 수면을 가린 픽셀에는 관측자가 보는 식물색도 포함된다. 빈 구간의 평균은 `null`이다.

**물 밖 자갈 띠 폭.** 하천수에 상하좌우로 닿은 마른 픽셀마다, 마른 지면만 따라 안정된 둑까지 가는 최단 4방향 격자 거리를 잰다. 잔디가 자리 잡을 수 있는 지면의 대용값으로 둑 단면의 `stable ≥ 0.5` 또는 단면 밖 마른 지면을 사용한다. 식물의 실제 잎 픽셀이나 개별 자갈을 분류하는 지표와는 차이가 있다. 화면 밖을 거치면 더 짧을 수 있거나 안정된 둑에 도달하지 못하면 `censored`로 센다. `histogram`은 폭별 빈도, 시트의 P10·중앙값·P90은 측정 가능한 물선 표본의 분포다.

**변경 픽셀.** 동일 식별자·시드·좌표·관측 조건끼리 비교한다. 물리 수심과 광학 수심은 각 Float32 값의 차이, 낮·원색 화면은 RGBA 중 하나라도 다른 픽셀을 센다. 식물은 제품의 `rootSignature()`로 버퍼 내 배치 전체를 비교한다. 서명이 없는 버전은 확인 불가(`null`)다.

## 검증 결과

기존 좌표의 기준 제품 소스 `6fabb75407729b77a4691163d0f2c4c59a5d6a8d`에서 솔바람과 은모래를 각각 두 번 선택하고 독립 렌더했다. 24곳 모두 좌표가 재현됐고, 물리·광학 수심과 낮·원색 화면의 변경 픽셀은 0개였다. 식물 서명도 모두 일치했다. 74,240 px 중 하천 픽셀은 솔바람 11,260–64,968개, 은모래 10,724–62,661개였으며 24장 모두 육지와 물가를 함께 확인했다. 두 HTML을 오프라인에서 열어 각각 내장 PNG 24장과 두 겹침 표시를 검사했다. [지점 검증 수치](../../.work/ford-audit/initial/sites-check.json)

참고 `product-render.cjs`로 같은 소스를 렌더해 고정 4곳의 낮·원색 이미지 8장, 단면 4개와 식물 서명을 대조했다. 모든 이미지의 차이는 0 px였고 단면 파일은 바이트 단위로 일치했다. [지점별 SHA-256과 서명](../../.work/ford-audit/initial/fixed-parity.json)

| 제공된 장면 | 전체 화면 선분 | 물가 후보 | 단면 선분 | 위치 표시 |
| --- | ---: | ---: | ---: | --- |
| 솔바람 정상 | 20 | 12 | 22 | [화면](../../.work/ford-audit/initial/defects/sol-product-image.png) |
| 솔바람 자갈톱 | 41 | 30 | 50 | [화면](../../.work/ford-audit/initial/defects/sol-shelf-image.png) |
| 은모래 A 정상 | 19 | 12 | 37 | [화면](../../.work/ford-audit/initial/defects/eunA-product-image.png) |
| 은모래 A 자갈톱 | 47 | 36 | 83 | [화면](../../.work/ford-audit/initial/defects/eunA-shelf-image.png) · [단면](../../.work/ford-audit/initial/defects/eunA-shelf-section.png) |
| 은모래 A 다각형 둑 | 37 | 29 | 82 | [화면](../../.work/ford-audit/initial/defects/eunA-before-image.png) |

솔바람 자갈톱에서 (251,137)–(251,174)의 세로 물길을 검출했다. 은모래 A 자갈톱에서는 y=82의 수평 모서리가 화면 (144–164)와 shelf 단면 (123–160)에서 겹쳤다. 다각형 둑에서는 (71,85)–(90,85)의 물가 경계를 검출했다. 동일 위치와 방향의 선분은 각 정상 대조군에서 0개였다. 이 사례에서 물가 후보 수는 정상 대비 2.42–3.00배였다. [검출 좌표와 입력 해시](../../.work/ford-audit/initial/defects/fixtures.json)

전체 검사 `npm run check`는 종료 코드 0, 테스트 291개 통과였다. 원본 작업트리의 `dist/`를 보호하기 위해 작업트리 안의 격리 복사본에서 빌드했다. 기존 미사용 변수와 Vite 청크 크기 경고가 있었다. [검사 원문](../../.work/ford-audit/initial/check.txt)

### 검증 재실행

```powershell
npm run test:ford-audit
$cmp = '<비교 이미지 폴더>'
$out = '.work/ford-audit/재검증'
node scripts/ford-audit/verify-fixtures.mjs "$cmp/img" "$out/결함"
node "$cmp/tool/product-render.cjs" . "$out/참고"
npm run ford-audit -- render . scripts/ford-audit/fixed.json "$out/고정"
node scripts/ford-audit/verify-fixed.mjs "$out/참고" "$out/고정" "$out/고정검증.json"
```
