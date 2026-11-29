<div align="center">

<img src="screenshots/logo.gif" width="120" alt="구름이 낀 작은 픽셀 아트 행성 로고">

# Pixel Biosphere

**개념 증명(PoC): 시드 하나로 만든 픽셀 아트 행성을 궤도에서 강가 하나까지 끊김 없이 확대해 보는 실험. 브라우저에서 WebGPU로 실시간 생성·렌더링한다.**

### [▶ 라이브 데모 열기](https://monancho.github.io/pixel-biosphere/)

<sub>설치·가입 없음 · 데스크톱 Chrome·Edge · [작동 방식](#작동-방식) · [자주 묻는 질문](#자주-묻는-질문) · [English](README.md)</sub>

[![License: MIT](https://img.shields.io/badge/code-MIT-3b7d6e)](LICENSE)
[![Assets: All rights reserved](https://img.shields.io/badge/assets-all%20rights%20reserved-6b5a3a)](ASSETS.md)
![WebGPU](https://img.shields.io/badge/renderer-WebGPU-2f5f8f)
![Status: proof of concept](https://img.shields.io/badge/status-proof%20of%20concept-8a6d2f)

<a href="https://monancho.github.io/pixel-biosphere/"><img src="screenshots/zoom.gif" alt="지구본에서 숲속 여울까지 브라우저에서 실시간으로 생성하며 확대하는 화면" width="640"></a>

<sub>녹화 영상이 아니다. 브라우저에서 행성을 생성·렌더링하며 궤도에서 강가까지 한 번에 확대한 화면이다.</sub>

<a href="https://youtu.be/bp2Saqk6pbA"><img src="screenshots/trailer.png" alt="YouTube에서 트레일러 보기" width="480"></a>

<sub>▶ <a href="https://youtu.be/bp2Saqk6pbA">1분 트레일러 보기</a></sub>

</div>

## 무엇인가

Pixel Biosphere는 TypeScript와 **WebGPU**로 만든 오픈소스 **절차적 행성 생성기**이자, 한 가지 생각을 확인하는 개념 증명이다. 대부분의 월드 생성기는 지도에서 멈추지만 이것은 더 내려간다. 행성은 날아다닐 수 있는 완전한 구이고, 그 위 모든 픽셀을 걸어서 탐험할 수 있다. 강, 자갈톱, 숲, 설원이 어느 배율에서도 같은 픽셀 아트로 그려진다.

- **시드 하나, 행성 하나.** 대륙, 산맥, 해안선, 하천망, 기후대, 식생이 시드 하나로 결정된다. 어디서 열어도 같은 시드는 같은 세계다.
- **궤도에서 땅까지, 로딩 화면 없이.** 지구본이 지도로 이어지고 다시 손으로 그린 듯한 근경으로 이어진다. 세부는 조각 단위로 흘러 들어오고 빈 화면을 보지 않는다.
- **낮과 밤, 그리고 날씨.** 해는 계속 움직여 새벽빛에서 저녁노을까지 이어진다. 날씨는 땅을 따른다. 극지와 고산에는 눈이, 습지와 습한 골짜기에는 안개가, 습한 곳에는 지나가는 비가, 건조한 땅에는 맑은 하늘이 있고, 지구본 위로 구름이 흐른다.
- **행성 전체를 걷는다.** 행성 하나가 근경 기준 262,144 × 131,072픽셀(약 340억 픽셀)이다. 계속 걸으면 한 바퀴 돌아오고, 극을 넘으면 반대편으로 나온다.
- **앰비언트 소리.** 높은 곳의 바람, 강물, 낮의 새와 밤의 숲, 비가 오는 곳의 빗소리를 화면에 맞춰 섞는다(켜기 전까지는 꺼져 있음).
- **브라우저 탭에서 돈다.** TypeScript, Web Worker, WebGPU. 한 번 간 곳은 로컬에 저장되어 바로 다시 열린다.

## 쇼케이스

![여울, 자갈톱, 하구, 강변, 습지, 고산, 툰드라, 극지](screenshots/gallery.png)

<sub>위: 숲속 여울 · 굽이 안쪽 자갈톱 · 하구 · 강변. 아래: 습지 · 고산 암벽 · 툰드라 · 극지 설원. 모두 같은 생성기가 만든 장면이다.</sub>

| 시간 | 날씨 |
|---|---|
| ![고산 사면의 새벽, 한낮, 저녁](screenshots/daylight.png) | ![강변의 맑은 날, 안개 낀 저녁, 눈 온 날](screenshots/weather.png) |

## 직접 해 보기

배포된 데모는 미리 구운 행성을 함께 실어 WebGPU 브라우저(최신 Chrome, Edge)에서 바로 열린다.

로컬 실행(Node.js 24 이상):

```bash
npm install
npm run dev
# 표시된 주소 뒤에 /explore.html 을 붙여 연다
```

| 조작 | 입력 |
|---|---|
| 이동 | 방향키 / WASD 또는 끌기(Shift로 빠르게) |
| 확대·축소 | E / Q 또는 휠. 커서 쪽으로 확대하고 손을 떼면 또렷한 배율에 맞춘다 |
| 장소 이동 | **관측 지점**에서 고르면 그곳으로 날아간다 |
| 빛과 시간 | **근경 조명과 날씨**: 시각과 흐르는 속도, 빛, 물결, 바람 |
| 소리 | 소리 버튼 또는 `M`(기본 꺼짐) |

`?x=86476&y=27148&level=0`처럼 시작 위치를 정할 수 있고(`level` 0 = 근경, 11 = 지구본), `?seed=<아무 글자>`로 다른 행성을 열 수 있다. 새 시드를 처음 열면 배경에서 지역 지도를 굽고(약 2분) 그동안에도 돌아다닐 수 있다. 배포된 데모는 행성을 미리 구워 두었다.

## 작동 방식

```mermaid
flowchart LR
  S[시드] --> G[생성<br/>지형 · 물길 · 기후대 · 식생]
  G --> W[워커 풀<br/>256×256 조각 굽기]
  W --> C[(IndexedDB<br/>조각 저장)]
  C --> P[픽셀 아트 축소<br/>촘촘한 단계에서 거친 단계로]
  P --> R[WebGPU 렌더러]
  R --> V[지구본 → 지도 → 근경<br/>낮밤 · 물 · 날씨 · 구름]
```

| 문제 | 해결 |
|---|---|
| 걸으면서 생성하면 멈칫한다 | 생성은 워커 풀이 조각으로 굽고 메인 스레드는 그리기만 한다. 30초 걷는 동안 50ms 넘는 멈춤 60회 → 0회. |
| 픽셀마다 빛·물·안개 계산이 무겁다 | 변하지 않는 지면·물·식생은 굽고, 해·그림자·물결·안개·구름은 WGSL 셰이더가 매 프레임 계산한다(근경 약 0.8ms/프레임). |
| 배율을 바꾸면 그림이 바뀐 것처럼 보인다 | 거친 단계를 촘촘한 단계에서 픽셀 아트를 지키는 방식으로 줄여 만들어, 같은 숲이 같은 자리에 남는다. |
| 지구본과 지도의 모양이 다르다 | 구면 투영을 여러 배율에 걸쳐 평면 지도로 서서히 섞는다. |
| 확대 중 점 크기가 출렁인다 | 배율 소수부만큼 인접 단계를 디더로 섞고, 손을 떼면 정배율로 맞춘다. |

코드 구성: `src/core`(생성), `src/ui`(근경 기준 렌더러), `src/engine`(조각·워커·WebGPU 탐사).

## 자주 묻는 질문

<details><summary><b>어떤 브라우저에서 되나?</b></summary>

윈도우 데스크톱의 최신 Chrome·Edge에서 확인했다. WebGPU가 필요하며, 지원하지 않는 브라우저에서는 안내와 미리보기를 보여 준다. [WebGPU 지원 현황](https://caniuse.com/webgpu)
</details>

<details><summary><b>같은 시드는 늘 같은 행성인가?</b></summary>

그렇다. 같은 시드와 좌표는 같은 지형·물·식물을 만든다. 낮밤과 날씨는 시간에 따라 바뀌지만 같은 시드면 같은 일정을 따른다.
</details>

<details><summary><b>얼마나 무거운가?</b></summary>

시험 장비(AMD Ryzen 7 PRO 8840U, Radeon 780M, Edge)에서 근경 한 프레임의 GPU 시간은 약 0.8ms다. 새 시드는 배경에서 지역 지도를 약 2분 동안 굽고, 배포된 데모는 행성을 미리 구워 두었다. 구운 조각은 브라우저에 저장된다.
</details>

<details><summary><b>그림을 써도 되나?</b></summary>

코드는 MIT다. 이미지·스프라이트는 모든 권리를 보유하고, 앰비언트 소리는 퍼블릭 도메인·CC0 녹음이다. [ASSETS.md](ASSETS.md)
</details>

<details><summary><b>AI로 만들었나?</b></summary>

그렇다. 사람이 방향을 정하고 모든 변경을 검토하며, AI 코딩 에이전트(Claude Code, OpenAI Codex, Google Antigravity)가 구현과 검증을 맡는다. `src/art`의 식물 원화는 AI 이미지 도구로 만들었다. 자세한 방식: [docs/HOW-WE-BUILD.md](docs/HOW-WE-BUILD.md)
</details>

## 라이선스

- **코드:** [MIT](LICENSE).
- **아트와 이미지**(식물 원화, 스프라이트 시트, 스크린샷, 애니메이션): 모든 권리 보유. [ASSETS.md](ASSETS.md) 참고. 이 프로젝트를 실행하며 보는 것은 자유이고, 다른 곳에서 쓰려면 허락이 필요하다.
