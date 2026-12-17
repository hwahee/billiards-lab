# Billiards Lab

결정론적 당구 시뮬레이션 실험실입니다. 캐롬(4구, 포켓 없음)과 포켓볼(15구+큐볼, 포켓 6개)
두 프리셋 중에서 고를 수 있습니다. 타격 변수(속도 벡터, 스핀 축/세기)와 물리 계수를 정하면
미끄러짐→구름 전환, 쿠션 반사, 공끼리의 충격량 교환까지 전체 진행이 고정 타임스텝 순수
연산으로 계산됩니다. 엔진이 완전히 결정론적이므로 화면의 "예측 경로"는 근사가 아니라 실제
시뮬레이션이 따라갈 궤적 그 자체입니다.

모든 당구는 서버의 **룸(room)** 위에서 돕니다. 룸은 두 종류입니다. **실험실**은 회원 한 사람의
개인 룸으로 종목·계수·재생 속도를 언제든 바꿀 수 있고, **게임**은 만들 때 정한 설정으로 고정된
2인 대전 룸입니다. 룸은 여러 개를 둘 수 있고, 모든 서버 인스턴스가 같은 룸을 공유합니다.
렌더링은 three.js / @react-three/fiber, 물리는 렌더링 의존성이 없는 순수 TypeScript입니다.

![타격 전 예측 경로 오버레이 — 스핀 조합에 따라 휘어지는 궤적까지 그대로 미리 보여줍니다](docs/images/billiards-prediction.png)

## 서비스 정보

| 항목             | 내용                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------- |
| 대상 사용자      | TODO: 누구를 위한 서비스인지 (당구 학습자, 물리 실험용, 내부 데모 등)                         |
| 운영 담당        | TODO: 담당자/연락처                                                                           |
| 서비스 id · 주소 | TODO: `OIDC_CLIENT_ID`와 `https://{id}.hwahee.com` 주소 (`.env.example`은 아직 `boilerplate`) |
| 배포 환경        | TODO: 어디에 어떻게 배포하는지 (`Dockerfile`은 있으나 배포 대상·절차는 저장소에 없음)         |

## 주요 기능

- **결정론적 물리 엔진** — 고정 스텝(1/600 s) 순수 함수. 같은 입력은 언제나 같은 궤적을
  만들고, 그 덕분에 예측 경로 오버레이가 실제 결과와 정확히 일치합니다.
- **쿼터니온 기반 회전** — 각 공은 단위 쿼터니온으로 자세(orientation)를 유지하며, 매
  스텝 각속도로부터 `q ← Δq(ω·dt) ⊗ q`로 적분됩니다. 구르기, 쿠션 반사, 공끼리 충돌로
  각속도가 바뀌면 그대로 눈에 보이는 회전에 반영됩니다.
- **샷 덱** — 화면 아래 카드 하나에서 샷을 정하고 칩니다. 왼쪽의 큰 정사각형 **스핀 패드**
  (위 탑스핀, 아래 백스핀, 좌우 사이드스핀 — 사이드스핀은 미끄러지는 동안 공을 휘게도
  함), 원 하나로 방향과 세기를 정하는 **조준 원**(바깥 휠을 돌리면 방향, 가운데를 위아래로 끌면 세기),
  그 아래 작은 **치기** 버튼. 누르고 바로 끌면 값이 손가락을 따라가고, 누른 채 잠깐 기다렸다 끌면 조금씩(1/4)
  움직이는 **미세 조정**이 됩니다. 휴대폰을 가로로 들면 덱이 화면 양옆으로 나뉩니다.
- **물리 계수 실시간 튜닝** — 마찰(미끄럼/구름/스핀 감쇠), 쿠션·공 반발/마찰 계수를
  조절하면 예측 경로가 즉시 다시 계산됩니다.
- **시뮬레이션 제어** — 재생 속도(0.1–3×), 일시정지/재개, 1/60 s 단위 스텝 실행, 리셋.
  멈춰 있는 공은 끌어서 자유롭게 옮길 수 있습니다.
- **라이브 상태 판독** — 공별 속도·각속도, 시뮬레이션 시계, 충돌 로그(쿠션/공/포켓, 타임스탬프).
- **캐롬 · 포켓볼 프리셋** — 캐롬(4구)과 포켓볼(15구+큐볼, 표준 삼각 랙) 중 선택. 포켓볼
  테이블에는 네 코너와 두 가로변 중앙에 포켓 6개가 있어, 일정 속도 이하로 포켓 안에 들어온
  공은 그 자리에서 테이블 밖으로 순간이동(포켓인)해 더 이상 물리 연산에 관여하지 않습니다.
  들어간 공은 줄어드는 애니메이션 뒤 테이블 옆 트레이에 모입니다.
- **실험실과 게임 분리** — 로비(`/billiards`)에서 게임을 만들거나 열린 게임에 들어갑니다.
  실험실은 회원만 만들 수 있고(장차 어드민 전용), 만든 사람만 보고 조작합니다. 위의 계수 튜닝,
  재생 제어, 공 배치는 실험실에서만 됩니다.
- **2인 턴제 게임** — 게스트도 게임을 만들 수 있습니다. 들어온 사람이 빈 자리(1·2번)를 골라
  앉고, 나머지는 관전합니다. 두 자리가 다 차야 칠 수 있고, 자기 차례가 아니면 칠 수 없으며,
  공이 모두 멈추면 서버가 규칙대로 판정해 계속 칠지 차례를 넘길지 정합니다. 종목과 계수는
  만들 때 고정됩니다.
- **경기 규칙과 게임 오버** — 캐롬은 4구 규칙입니다. 1번 자리는 흰 공, 2번 자리는 노란 공을
  치고, 빨간 공 둘을 맞히면 +1점, 상대 공을 맞히거나 헛치면 −1점이며 10점을 먼저 내면
  이깁니다. 포켓볼은 8볼 규칙입니다(솔리드/스트라이프 그룹, 파울이면 상대에게 **볼 인 핸드**,
  자기 그룹을 다 넣고 8번을 넣으면 승리, 그 전에 넣으면 패배). 점수판과 직전 샷 판정이 화면
  위에 보이고, 경기가 끝나면 앉은 사람끼리 **다시 하기**로 새 판을 시작합니다.
  링크를 공유해 상대를 부릅니다.
- **보이는 큐** — 치는 사람이 조준하는 동안 그 방향·세기·스핀이 상대와 관전자 화면에도
  조준선과 큐대로 실시간으로 보입니다. 치기를 누르면 모든 화면에서 큐대가 뒤로 당겼다
  미는 연출(0.7초)이 끝난 뒤 공이 움직입니다.

## 스크린샷

시뮬레이션 진행 중 — 충돌 로그에 쿠션·공 충돌이 시간순으로 쌓입니다:

![시뮬레이션 진행 화면과 충돌 로그](docs/images/billiards-running.png)

공 표면의 마크로 회전이 그대로 보입니다(쿼터니온 자세를 three.js에 매핑):

![회전하는 공 클로즈업](docs/images/billiards-spin.png)

## 요구 사항

| 런타임 | 버전        |
| ------ | ----------- |
| Bun    | **1.4.2**   |
| Node   | **24.19.0** |

버전은 `package.json` 한 곳에만 적혀 있습니다 — `packageManager`(`bun@1.4.2`)와
`engines`(`bun`/`node`). CI는 이 필드를 그대로 읽고(`setup-bun`은 `packageManager`,
`setup-node`는 `engines.node`), Docker 이미지도 같은 버전(`oven/bun:1.4.2`)을 씁니다.
버전을 올릴 때는 `package.json`과 `Dockerfile`만 고치면 됩니다.

애플리케이션은 Bun으로 실행·빌드·테스트합니다. Node는 Bun 밖에서 도는 에디터
플러그인·툴링(ESLint/TypeScript 언어 서버 등)이 쓰는 런타임이라 함께 고정합니다.

## 시작하기

```bash
bun install               # 의존성 설치
cp .env.example .env      # 환경 설정

DB_DRIVER=memory AUTH_DRIVER=none bun run dev   # 외부 서비스 없이 바로 실행 → http://localhost:3000
```

`.env.example`은 `DB_DRIVER=postgres`, `AUTH_DRIVER=oidc`(회원 서버 `hwahee/boilerplate-auth`가
떠 있어야 함)로 되어 있어서, 아무것도 띄우지 않고 당구만 보려면 위처럼 두 값을 덮어씁니다.
당구는 DB도 로그인도 필요 없습니다. Todos 데모까지 Postgres로 쓰려면 `bun run db:setup` 후
`bun run dev`를 실행하고, 로그인까지 쓰려면 회원 서버를 함께 띄웁니다.

| 경로                  | 화면                                              |
| --------------------- | ------------------------------------------------- |
| `/`                   | `/billiards`로 이동                               |
| `/billiards`          | 당구 로비 — 게임 목록·만들기, 회원의 실험실 목록  |
| `/billiards/game/:id` | 게임 룸 (누구나)                                  |
| `/billiards/lab/:id`  | 실험실 룸 (만든 회원만)                           |
| `/todos`              | 보일러플레이트의 Todos·채팅·업로드 데모 (DB 사용) |
| `/design-system`      | 보일러플레이트의 디자인 시스템 카탈로그           |

| 명령                                  | 설명                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------- |
| `bun run dev`                         | 개발 모드 (서버 watch + 클라이언트 HMR)                                 |
| `bun test`                            | 단위 + 통합 테스트 — 물리 엔진의 결정론/스핀/충돌 테스트 포함           |
| `bun run check`                       | prettier + eslint + tsc + knip + test 전체 게이트 (CI와 같은 검사)      |
| `bun run build`                       | 프로덕션 빌드 → `dist/` (`bun run start`로 실행)                        |
| `bun run scripts/billiards-bench.ts`  | 예측 경로 계산 비용 벤치마크 (조준 중에 도는 연산이라 체감 성능과 직결) |
| `bun run scripts/billiards-golden.ts` | 골든 픽스처 재생성 — 아래 "결정론 회귀 검사" 참고. 테스트 통과용 금지   |

## 구조: 룸과 결정론 타임라인

물리 스텝의 권위는 서버에 있습니다. 클라이언트는 명령을 보내고, 돌아온 상태(snapshot)를 그립니다.

- 룸 = **룸 정보**(id, 종류, 실험실 소유자) + **설정**(종목, 계수, 재생 속도) + **테이블 상태** +
  게임이면 **좌석·차례**. 테이블 상태는 룸에 매이지 않은 순수 값(`TableState`, 테이블 종류
  꼬리표 + 공 목록)이라 같은 테이블 종류의 룸끼리 옮길 수 있습니다(옮기는 기능은 아직 없음).
- `GET /api/billiards/rooms` — 로비(게임 목록, 내 실험실). `POST /api/billiards/rooms` — 룸 만들기.
  `GET`/`POST /api/billiards/rooms/:id` — 룸 상태 / 명령 하나. 룸 종류마다 받는 명령이 다릅니다
  (게임: `join`·`leave`·`strike`·`settleIntoTray`만). 형식과 값 범위는
  `src/shared/billiards/room.ts`가 경계에서 검증합니다.
- 실시간 갱신은 `/ws`로 받습니다. 소켓이 `{type:'subscribe', channel:'billiards', roomId}`를 보낸
  룸의 상태만 옵니다.
- **서버는 공을 타이머로 굴리지 않습니다.** 룸에는 "기준 상태 + 기준 시각 + 재생 속도"만
  저장하고, 어느 인스턴스든 필요할 때 지금 시점의 상태를 결정론적으로 계산해 냅니다. 명령은
  버전 비교(낙관적 잠금)로 기록합니다. 그래서 룸을 "소유"하는 인스턴스가 없고, 인스턴스가
  죽어도 진행 중인 샷이 끊기지 않습니다.
- 룸 저장소는 `PUBSUB_DRIVER`를 따릅니다. `redis`면 모든 인스턴스가 한 Redis의 룸을 공유하고,
  `memory`면 한 프로세스 안에만 있습니다. DB에는 저장하지 않으며, 접속자가 없는 룸은 30분 뒤
  사라집니다.
- 엔진이 결정론적이라 굴러가는 공을 스트리밍하지 않습니다. 한 번의 타격에 방송은 두 번 —
  타격 직후 상태와, 공이 모두 멈춘 뒤의 최종 상태(차례 전환 포함) — 이고, 그 사이 궤적은
  각 클라이언트가 똑같이 재생합니다.
- 게임에서 차례가 아닌 플레이어의 `strike`는 **403 FORBIDDEN**입니다. 플레이어 식별자는 탭이
  만든 값(`sessionStorage`)이고 신원 증명이 아닙니다. 실험실은 게스트 401, 다른 회원 403입니다.

자세한 동기화 규칙(도착한 상태를 로컬 재생과 맞추는 방법 등)은
**[docs/billiards.md](docs/billiards.md)** 의 "Rooms", "Server-authoritative architecture",
"Game rooms: seats and turns"에 있습니다.

## 코드 배치

| 구성 요소                                              | 경로                                                                       |
| ------------------------------------------------------ | -------------------------------------------------------------------------- |
| 물리 엔진 (순수 TS, 렌더링 의존성 없음, 포켓 포함)     | `src/shared/billiards/physics.ts`                                          |
| 엔진 테스트 (결정론, 스핀, 쿠션, 충돌, 포켓)           | `src/shared/billiards/physics.test.ts`                                     |
| 비트 일치 검사 + 최적화 전 엔진 사본                   | `src/shared/billiards/physics.determinism.test.ts`, `physics.reference.ts` |
| 골든 픽스처                                            | `src/shared/billiards/__fixtures__/golden-steps.json`                      |
| 직렬화 가능한 게임 상태 (배치·타격·진행·트레이)        | `src/shared/billiards/game-state.ts`                                       |
| 룸 통신 규약 (룸 종류, 스냅샷, 종류별 명령 검증, 로비) | `src/shared/billiards/room.ts`                                             |
| 룸에 매이지 않은 테이블 상태 (테이블 종류 꼬리표)      | `src/shared/billiards/table-state.ts`                                      |
| 룸 타임라인 (기준 상태에서 지금 상태 계산, 명령 적용)  | `src/server/services/billiards/room-timeline.ts`                           |
| 공유 룸 저장소 (memory / redis, 버전 비교 쓰기)        | `src/server/services/billiards/room-store*.ts`                             |
| 룸 서비스 (생성·조회·명령, 권한, 정지 방송)            | `src/server/services/billiards/room-service.ts`                            |
| 룸 HTTP 라우트 (`/api/billiards/rooms`)                | `src/server/routes/billiards.ts`                                           |
| 룸 통합 테스트 (HTTP, `/ws`, 인스턴스 두 개)           | `src/server/http/billiards*.integration.test.ts`                           |
| 표시용 설정 (공 스펙·색, 기본 타격값)                  | `src/client/billiards/config.ts`                                           |
| 클라이언트 룸 상태 (명령 전송, 로컬 궤적 재생)         | `src/client/billiards/use-billiards.ts`                                    |
| 전체화면 (네이티브 / 페이지 안 대체)                   | `src/client/billiards/use-stage-fullscreen.ts`                             |
| 게임 HUD (좌석·차례, 초대)                             | `src/client/billiards/game-status.tsx`, `share-room-button.tsx`            |
| 샷 덱 (스핀 패드, 조준 원, 치기)                       | `src/client/billiards/shot-deck.tsx`                                       |
| 스핀 패드와 모델 (정사각형, 휨)                        | `src/client/billiards/spin/`                                               |
| 조준 원(휠 + 가운데), 조준선, 조준 모델                | `src/client/billiards/aim/`                                                |
| UI 바탕 (HUD 층, 씬 드래그, 미세 조정 드래그)          | `src/client/billiards/ui/`                                                 |
| 3D 씬 (테이블, 포켓, 공, 조준선, 예측 경로)            | `src/client/billiards/scene.tsx`                                           |
| 실험실 패널 (테이블, 시뮬레이션, 물리)                 | `src/client/billiards/controls.tsx`                                        |
| 로비 / 룸 페이지                                       | `src/client/pages/billiards-lobby-page.tsx`, `billiards-page.tsx`          |

## 물리 모델 (요약)

좌표는 테이블 평면 x/y, z 위쪽, SI 단위. 균일 밀도 동일 질량 구(`I = 2/5·m·R²`) 가정.

- **타격**: 조준 방향 쿼터니온 하나가 조준 좌표계(전방·좌측·상방)의 속도
  `(speed, lateral, ·)`와 스핀 `(−rollspin, topspin, sidespin)`을 월드 좌표로 회전.
- **미끄럼 구간**: 접점 슬립 반대 방향으로 천 마찰이 작용 — 탑스핀/백스핀이
  밀어치기/끌어치기가 되고, 롤스핀이 곡선 구질이 되는 원리.
- **구름 구간**: 무슬립 제약 아래 구름 저항으로 감속.
- **쿠션**: 법선 반발 + 접선 마찰 충격량 — 사이드스핀이 반사각을 눈에 띄게 바꿉니다.
- **공–공**: 법선 반발 충격량 + 접선 마찰 충격량(스핀 전달, "스로우").
- **회전 상태**: 공마다 단위 쿼터니온을 매 스텝 각속도로 적분 — 자세한 내용은 아래 문서로.

전체 수식과 계수 설명은 **[docs/billiards.md](docs/billiards.md)** 를 참고하세요.
엔진의 핫 패스를 "정리"하기 전에는 같은 문서의 "Engine cost"를 먼저 읽으세요.

## 결정론 회귀 검사와 CI

- `physics.determinism.test.ts`는 엔진을 최적화 전 사본(`physics.reference.ts`)과 스텝마다
  비트 단위로 비교하고, 최적화 전에 녹화해 둔 골든 픽스처(`__fixtures__/golden-steps.json`)를
  다시 재생해 비교합니다. 엔진과 사본을 함께 고쳐도 픽스처에서 걸리도록 한 장치입니다.
- **실패하는 테스트를 통과시키려고 픽스처를 재생성하지 않습니다.** 물리를 일부러 바꿀 때만
  `bun run scripts/billiards-golden.ts`로 다시 만들고, 커밋 메시지에 그렇게 밝힙니다.
- CI(`.github/workflows/ci.yml`)는 `ubuntu-24.04`에 고정되어 있습니다(보일러플레이트는
  `ubuntu-latest`). 엔진의 `Math.sin`/`Math.cos`가 시스템 glibc libm을 거치는데, ubuntu-26.04의
  새 glibc는 마지막 비트가 달라져 픽스처가 그 이미지에서는 재생되지 않습니다. 러너를 올리려면
  픽스처와 함께 판단해야 합니다.

## 기반 스택

이 저장소는 React + Bun 풀스택 모노레포 보일러플레이트(`hwahee/boilerplate`) 위에 만들어졌습니다
(검증 파사드, i18n, 디자인 시스템, in-memory/Postgres 리포지토리, OIDC 로그인, 채팅, 파일 저장소,
CI 게이트 등). 보일러플레이트 자체의 구조와 아키텍처 결정은 **[docs/boilerplate.md](docs/boilerplate.md)**,
UI 자동화/테스트 규약은 **[docs/ui-automation.md](docs/ui-automation.md)** 에 정리되어
있습니다. 업스트림 변경을 받은 뒤 따라야 할 가이드는
**[docs/upgrade-guides/](docs/upgrade-guides/README.md)** 에 있습니다.

Palette 색상 입력과 Modal/BottomSheet/Sidebar 오버레이 계열의 설계 근거는 각각
**[docs/palette-design.md](docs/palette-design.md)**,
**[docs/overlay-design.md](docs/overlay-design.md)** 에 있습니다.
