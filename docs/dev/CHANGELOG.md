# 변경 기록

## 식생 표현 후속 수정

- 세 층의 식생 밀도로 숲바닥과 수관을 함께 그린다. 온대림·타이가·열대우림의 나무 모양과 습지 갈대를 추가하고, 먼 지도에서도 수관의 윗면과 그늘을 표시한다. [두 숲의 전후 화면](../../screenshots/comparisons/forest-understory.png)

## 첫 관측소

- 지형 생성, 식생 천이, 여섯 종의 먹이그물, 기후 사건과 원인 연대기를 구현했다. 자동 카메라로 관찰하거나 저장한 날짜로 되감을 수 있다.
- 일별 식생 회복 평가와 사계절·밤낮 픽셀 시트를 추가했다. 브라우저와 명령줄에서 두 시드의 전체 저장 상태를 매일 대조했다. [측정과 밸런스 조정](BALANCE.md)

## 6단계 보완

- 순록의 계절 이동에서 같은 위도선을 건넌 통로를 전년도와 비교한다. 연대기에서 판정일과 첫 통과일을 확인하고 이동을 관측한 지점으로 돌아갈 수 있다. [PR #21](https://github.com/monancho/pixel-biosphere/pull/21)

## 11단계 마감

- Worker의 고정 격자 전송과 확대 타일 캔버스 할당을 줄였다. 같은 시드·날짜의 다른 파일을 열면 그래프·지도·연대기가 새 관측을 표시한다. 64× 자동 관측 30분 동안 평균 59.83fps, 사전 메모리 기준 통과. [PR #22](https://github.com/monancho/pixel-biosphere/pull/22)

## 관측소 개선

- 숫자가 같은 곳에 길게 번지던 세로 음영을 없앴다. 솔바람 180일의 밀도 지도에서 잘못 어두워진 10,709칸이 0칸이 됐다. [PR #24](https://github.com/monancho/pixel-biosphere/pull/24)
- 같은 15일 동안 멸종한 종마다 원인과 목격 장소를 남긴다. 구버전 원본과 과거 보기의 기록은 보존되고, 과거에서 새로 재생하면 종별 기록이 생긴다. [PR #25](https://github.com/monancho/pixel-biosphere/pull/25)
- 확대 지도에서 대각선 강과 합류점이 실제 하류를 따라 이어진다. 직선 대각선의 256개 단면 모두에서 물폭 9픽셀을 확인했다. [PR #26](https://github.com/monancho/pixel-biosphere/pull/26)
- 자동 카메라가 현재 장부에 있는 여러 사건을 번갈아 비춘다. 같은 종류의 최장 연속 구간이 20분 비교에서 105초에서 21초로 줄었다. [PR #28](https://github.com/monancho/pixel-biosphere/pull/28)
- 지역 먹이 감소 실험에서 여우·늑대의 출생 반응이 함께 개선된 시드가 2/5로 사전 기준 4/5에 미달했다. 번식 계수 변경은 기각했다. [실험 PR #29](https://github.com/monancho/pixel-biosphere/pull/29)
- 물 건너 사냥을 막은 두 후보는 장기 비교 후 보류했다. 은모래 연대기 빈도와 철새곶의 회복에서 각각 후퇴를 기록했다. [비교 PR #30](https://github.com/monancho/pixel-biosphere/pull/30)
- 코어·화면·도감이 종과 바이옴의 같은 이름표를 쓴다. 도감 10개 파일과 고정 화면 19쌍의 SHA-256을 대조했다. [PR #32](https://github.com/monancho/pixel-biosphere/pull/32)
- 그래프의 선·끝표식이 계열을 숨기거나 켠 뒤에도 범례와 일치한다. 390px 흑백 화면에서 15개 계열의 무늬와 마지막 표본을 확인했다. [PR #35](https://github.com/monancho/pixel-biosphere/pull/35)
- 자동 카메라 자막에 장부의 최초 목격일과 위도·경도가 표시된다. 옛 파일의 날짜 미기록과 관측 당시 진행 중이던 기후도 구분한다. [PR #33](https://github.com/monancho/pixel-biosphere/pull/33)
- 확대한 휴대폰 지형 지도에 실제 여섯 종의 실루엣과 같은 칸의 개체 겹침을 표시한다. 솔바람의 이주·사냥·출생 세 장면을 확인했다. [PR #38](https://github.com/monancho/pixel-biosphere/pull/38)
- 반경 3칸 안의 무리를 펼쳐 원하는 개체를 추적한다. 솔바람의 22마리와 정상 파일이 허용하는 8,192마리에서 키보드 선택과 범위 이동을 확인했다. [PR #40](https://github.com/monancho/pixel-biosphere/pull/40)
- 연대기에 보관한 모든 날짜를 두 순서로 찾아간다. 철새곶 25분 관측에서 501개 표본의 개수·최초 항목이 해당 날짜의 원본과 일치했다. [PR #45](https://github.com/monancho/pixel-biosphere/pull/45)
- 2,000개 이상의 진행 메시지 식별자가 있어도 작은 단위로 읽어 수집을 재개한다. 기본 검사에 UTF-8 색인·원문 중복 처리 회귀를 포함했다. [PR #46](https://github.com/monancho/pixel-biosphere/pull/46)
- 저장 파일을 바꾸거나 과거로 이동한 직후에도 지형 단면이 화면의 날짜와 함께 바뀐다. [PR #49](https://github.com/monancho/pixel-biosphere/pull/49)
- 장소가 미기록된 연대기 항목은 날짜만 되감고 기존 지도와 선택을 유지한다. [PR #53](https://github.com/monancho/pixel-biosphere/pull/53)
- 상세 지도에서 호수와 얕은 바다의 무늬와 색을 구분하고, 두 수면이 함께 닿는 모서리까지 이어 그린다. [PR #54](https://github.com/monancho/pixel-biosphere/pull/54)
- 진행 원문을 인코딩해 전달하므로 한국어 인용문·여러 줄·이모지도 로컬 원문 기록으로 이어진다. [PR #56](https://github.com/monancho/pixel-biosphere/pull/56)
- 그래프에서 터치·앞뒤 버튼·키보드로 실제 과거 표본값을 읽고 최신 관측으로 복귀할 수 있다. [PR #58](https://github.com/monancho/pixel-biosphere/pull/58)
- 자동 관측에서 종의 마지막 개체가 사라진 뒤 첫 멸종 표본의 날짜·종과 기록 장소를 한 번 표시한다. [PR #60](https://github.com/monancho/pixel-biosphere/pull/60)
- 기본 검사에서 도감의 픽셀·팔레트·프레임 좌표를 원본과 대조하고 오래된 배포 파일을 알려 준다. [PR #62](https://github.com/monancho/pixel-biosphere/pull/62)
- 그래프 캔버스의 같은 크기 재설정 598회를 제거한 후보가 기존 64배속 30분 메모리 판정을 통과했다. [PR #64](https://github.com/monancho/pixel-biosphere/pull/64)
- 과거 복원이 확인된 뒤에만 사건 좌표를 비추고, 그사이 사람이 선택한 지점이나 개체 추적을 보존한다. [PR #66](https://github.com/monancho/pixel-biosphere/pull/66)
- 작은 축척에서 홍수의 실제 기록 지점에 계절 빗줄기 한 묶음을 표시한다. [PR #68](https://github.com/monancho/pixel-biosphere/pull/68)
- 여우·늑대를 누르면 당일 실제로 먹은 사냥감과 사체를 각각 확인할 수 있다. 옛 파일의 빈 기록도 그대로 읽는다. [PR #69](https://github.com/monancho/pixel-biosphere/pull/69)
- 육지 식생 그래프에서 과거 표본의 식생 피복률과 수관 밀도를 함께 읽는다. 빙원처럼 피복이 낮은 행성에서도 소수 눈금을 구분한다. [PR #71](https://github.com/monancho/pixel-biosphere/pull/71)
- 지도와 그래프가 바다·호수를 합한 바이옴 면적을 칸 단위로 표시한다. 지난 표본도 저장 당시의 값을 읽는다. [PR #73](https://github.com/monancho/pixel-biosphere/pull/73)
- 지도 창의 확대·회전·전체화면 전환에 맞춰 축척을 실제 칸 길이로 갱신한다. 작은 행성의 최대 확대에서도 막대의 양 끝이 보인다. [PR #76](https://github.com/monancho/pixel-biosphere/pull/76)
- 새 행성은 좁은 경도 이음새 너머의 가까운 개체도 찾는다. PB1 공유·버전 1 저장은 원래 규칙으로 읽고 되감거나 분기한다. [PR #77](https://github.com/monancho/pixel-biosphere/pull/77)
- 프로젝트의 다음 작업 채팅도 같은 로컬 진행 원문에 이어 기록한다. 다시 시작할 때 해당 작업에 속한 채팅을 조회한다. [PR #78](https://github.com/monancho/pixel-biosphere/pull/78)
- 식생 지도와 관측 지점에서 육지 그래프와 같은 식생 피복률을 읽는다. 수관과 지형 그림, 원래 수치 경계 음영도 확인했다. [PR #81](https://github.com/monancho/pixel-biosphere/pull/81)
- 개체 밀도 지도에서 빈 바다·호수와 육지·강을 구분하고, 한 칸의 색이 반경 2칸 안의 마릿수를 나타낸다는 범례를 추가했다. [PR #82](https://github.com/monancho/pixel-biosphere/pull/82)
- README에 실제 PB1·PB2 공유값과 순록 멸종 기록 재현 순서를 추가하고, 각 문자열을 복사해 되감기 후 지도 좌표까지 확인하는 브라우저 검사를 남겼다. [PR #85](https://github.com/monancho/pixel-biosphere/pull/85)
- 두 줄 자막이 자동 카메라가 고른 사건 칸을 덮으면 나침반 오른쪽으로 옮긴다. 390px의 실제 사냥과 최소 행성의 큰 칸에서 위치를 확인했다. [PR #87](https://github.com/monancho/pixel-biosphere/pull/87)
- 포식·피식 순환 평가에서 정확히 1마리 또는 봉우리 높이의 5%만큼 돌출된 정수 표본을 보존하고 세 기간의 기존 점수를 대조했다. [PR #88](https://github.com/monancho/pixel-biosphere/pull/88)
- README와 아침 보고서의 솔바람 첫 화면을 현재 개발 서버에서 다시 캡처해 20칸 축척, 호수 범례, 선택 지점의 식생 피복을 반영했다. [PR #90](https://github.com/monancho/pixel-biosphere/pull/90)
- 자동 관측 중 ‘장면 지점 보기’를 누르면 사건이 기록된 칸의 지도 표식·좌표·주변 동물이 함께 바뀐다. 키보드 초점은 새 지점 이름으로 이어진다. [PR #92](https://github.com/monancho/pixel-biosphere/pull/92)
