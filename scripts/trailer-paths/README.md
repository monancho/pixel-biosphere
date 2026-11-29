# 트레일러 촬영 경로

```powershell
npm run dev
# 다른 터미널에서 실행
node scripts/capture-trailer.mjs --path scripts/trailer-paths/ford-zoom.json --out .work/morph-capture/ford-zoom
```

기본 출력은 1920×1080 PNG다. 촬영 화면은 384×216을 5배로 그린다. `--url`에 Pages 빌드를 서비스하는 주소를 전달하면 해당 빌드의 미리 구운 자료를 사용한다. `--fps`, `--scale`, `--channel`로 촬영 속도, 픽셀 배율, 브라우저를 고를 수 있다. 출력 폴더에 촬영 순서대로 이름 붙인 PNG와 `frames.json`을 남긴다. 끝 키프레임을 포함하므로 영상의 프레임 수를 FPS로 나눈 시간은 경로 시간보다 길 수 있다.

| 키프레임 필드 | 의미 |
| --- | --- |
| `at` | 경로 시작부터의 초. 첫 키는 0이며 이후 키의 시간은 순서대로 증가한다. |
| `x`, `y`, `level` | 펼친 세계 좌표와 L0~L11 확대 단계. 소수 단계도 지정할 수 있다. |
| `solar` | 해당 위치의 현지 태양시. 0 이상 24 미만이다. 생략하면 앞 구간의 시계를 이어 받는다. 첫 키에서 생략하면 URL의 `solar` 또는 정오를 사용한다. |
| `timeSpeed` | 다음 키까지의 낮밤·날씨 속도. 1배는 하루 360초, 0배는 정지다. |
| `curve` | 다음 키까지 `linear`는 일정 속도, `smoothstep`은 매끄러운 출발과 정지, `flight`는 이동 거리와 확대를 함께 조절한다. 기본은 `smoothstep`이다. |

`?capture=1`에서 `window.__capture.setPath(json)`으로 경로를 설정하고 `window.__capture.step(dt)`에 초를 전달한다. `await window.__capture.ready()`는 화면에 필요한 굽기와 GPU 제출이 끝난 뒤 카메라·촬영 시간·태양시를 반환한다. 촬영 시계가 물결과 바람도 진행시키며, 자료 준비를 기다리는 동안 시계는 고정된다.
