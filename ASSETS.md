# 이미지 리소스 권리 / Asset rights

이 저장소의 소스 코드는 [MIT](LICENSE)다. 아래 이미지·아트 리소스는 MIT에 포함되지 않으며 **모든 권리를 보유한다(All rights reserved)**. 이 저장소를 내려받아 실행하고 화면을 보는 것은 자유지만, 아래 파일을 다른 프로젝트·게임·서비스·데이터셋에 복사하거나 재배포·수정·학습 데이터로 쓰려면 사전에 허락을 받아야 한다.

The source code is MIT-licensed. The image and art assets listed below are **not** covered by the MIT license; **all rights are reserved**. You may clone, run and view them as part of this project, but copying, redistributing, modifying, or using them in other projects, games, services or datasets (including AI training data) requires prior permission.

| 경로 / Path | 내용 / Contents | 출처 / Origin |
|---|---|---|
| `src/art/` (`*.png`, `field-plants.json`, `field-kelp.ts`의 형태 데이터) | 근경 식물·바위 원화와 재질 맵, 잘라 쓰는 좌표 | AI 이미지 생성 도구로 만든 원화 / AI-generated artwork |
| `art/` | 지도용 스프라이트의 픽셀 격자 정의(동물·지면·식생·효과) | 이 프로젝트를 위해 작성 / created for this project |
| `public/sprites/` | `art/`에서 만든 스프라이트 시트와 좌표 | 생성 결과 / generated from `art/` |
| `screenshots/` | 스크린샷, 비교판, 애니메이션 | 이 생성기의 렌더 결과 / renders of this generator |

생성기가 실행 중에 만드는 지형·물·식생 화면 자체(사용자가 직접 찍은 스크린샷 등)는 위 원화를 포함하므로, 공유할 때는 출처(이 저장소 링크)를 함께 밝혀 주면 좋겠다. 허락이 필요하면 GitHub 이슈로 문의한다.

Screens produced while running the generator include these assets; when sharing your own screenshots, please credit this repository. For permission requests, open a GitHub issue.

## 소리 / Audio

`public/audio/`의 앰비언트 반복음(바람, 강, 새, 밤 숲, 비)은 Wikimedia Commons의 퍼블릭 도메인 녹음과 OpenGameArt의 CC0 녹음을 잘라 다시 인코딩한 것이다. 위의 "모든 권리 보유" 대상이 아니며 원본 라이선스(퍼블릭 도메인·CC0)를 따른다. 출처와 사용 구간은 [public/audio/LICENSES.md](public/audio/LICENSES.md)에 있다.

The ambient loops in `public/audio/` are trimmed re-encodes of public-domain (Wikimedia Commons) and CC0 (OpenGameArt) recordings. They are not covered by the all-rights-reserved terms above; they keep their original public-domain/CC0 status. Sources: [public/audio/LICENSES.md](public/audio/LICENSES.md).
