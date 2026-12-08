# 업스트림 업데이트 적용: main에서 컨테이너 이미지 게시 (2026-12)

이 보일러플레이트에서 출발한 저장소(이하 **다운스트림**)에서 일하는 AI 에이전트를 위한 적용 절차입니다.
이 업데이트를 받은 뒤 이 문서를 위에서부터 끝까지 따르세요.

| PR                                                   | 내용                                                        |
| ---------------------------------------------------- | ----------------------------------------------------------- |
| [#36](https://github.com/hwahee/boilerplate/pull/36) | CI가 main에서 검사를 통과하면 컨테이너 이미지를 GHCR에 올림 |

바뀌는 것:

- `.github/workflows/ci.yml`에 `image` job이 생겼습니다. main에 push한 실행에서 `ci` job이 통과하면 저장소의
  `Dockerfile`로 이미지를 빌드해 **그 저장소 자신의** GHCR 패키지 `ghcr.io/<owner>/<repo>`(소문자)에 올립니다.
  PR과 다른 브랜치에서는 돌지 않습니다.
- 태그는 두 개입니다.
  - `sha-<commit 전체>`: 그 커밋의 이미지. 배포는 이 태그로 고정합니다.
  - `main`: main의 최신 이미지. 덮어써집니다.
- `Dockerfile`의 build 단계가 `ARG APP_BUILD_VERSION`을 받습니다. 이미지 안에는 `.git`이 없어서, 지금까지는
  컨테이너 빌드의 버전이 `local-<시각>`이었습니다. CI는 커밋의 짧은 SHA를 넘기므로 롤링 배포 버전 핸드셰이크
  (`src/shared/api/version.ts`)가 커밋 단위로 맞습니다. 로컬 `docker compose` 빌드는 그대로입니다.
- 인증은 워크플로의 `GITHUB_TOKEN`(`packages: write`)만 씁니다. 따로 설정할 비밀 값은 없습니다.

## 0. 작업 원칙

- 다운스트림의 `CLAUDE.md`가 업스트림과 다르면 **다운스트림 것이 우선**입니다.
- **3절의 결정 항목은 에이전트가 정하지 않습니다.** 사람에게 묻고, 답을 받기 전에는 기본값으로 둡니다.

## 1. 이미 적용됐는지 확인

| 확인                                            | 적용됨의 의미                       |
| ----------------------------------------------- | ----------------------------------- |
| `grep -n "^  image:" .github/workflows/ci.yml`  | `image` job이 들어옴                |
| `grep -n "ARG APP_BUILD_VERSION" Dockerfile`    | 빌드 버전 인자가 들어옴             |
| 저장소 페이지 오른쪽의 Packages에 이미지가 보임 | main에서 한 번 이상 이미지가 올라감 |

## 2. 충돌 해결 원칙

- `ci.yml`: 다운스트림이 `ci` job에 더한 단계는 그대로 두고, `image` job을 파일 끝에 받습니다.
- `Dockerfile`: 다운스트림이 build 단계를 바꿨다면 `ARG APP_BUILD_VERSION`을 `RUN bun run build` 바로 위에 둡니다.
  설치 단계 위에 두면 커밋마다 의존성 캐시가 깨집니다.
- 다운스트림에 이미 이미지를 올리는 다른 워크플로가 있으면 같은 패키지에 두 번 올리게 됩니다. 3절의 두 번째
  결정을 따릅니다.

## 3. 사람에게 확인할 결정

| 결정                                                         | 기본값(답을 받기 전)                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| GHCR 패키지 공개 여부. 공개면 누구나 이미지를 받을 수 있음   | GitHub 기본값(비공개)으로 두고, 정해야 한다고 보고               |
| (이미 이미지를 올리는 워크플로가 있을 때만) 어느 쪽을 남길지 | 기존 워크플로를 남기고 `image` job을 지운 뒤, 정해야 한다고 보고 |

공개 여부는 첫 이미지가 올라간 뒤 패키지 페이지의 Package settings → Change visibility에서 사람이 바꿉니다.
공개 저장소라도 패키지는 처음에 비공개로 만들어집니다.

## 4. 조치

1. 업스트림 머지를 main에 push합니다. 검증: Actions에서 그 실행의 `ci`와 `image` job이 모두 성공.
2. 이미지가 올라왔는지 확인합니다. `<owner>/<repo>`는 소문자로 씁니다.

   ```bash
   docker pull ghcr.io/<owner>/<repo>:sha-$(git rev-parse HEAD)
   ```

   비공개 패키지면 먼저 `docker login ghcr.io`가 필요합니다.

3. `image` job이 `denied: permission_denied`로 실패하면, 같은 이름의 패키지가 이미 다른 저장소에 연결돼 있는
   것입니다. 패키지 설정의 Manage Actions access에 이 저장소를 Write로 추가하고 실패한 job을 다시 돌립니다.
4. 3절의 답을 받으면 패키지 공개 여부를 바꿉니다(사람이 함).

## 5. 완료 조건

- main의 최신 커밋에 대해 `ghcr.io/<owner>/<repo>:sha-<commit>`과 `:main`이 있음.
- 패키지 공개 여부가 3절의 답대로이거나, 답을 받지 못했다고 보고함.

## 6. 되돌리기

- `ci.yml`에서 `image` job을, `Dockerfile`에서 `ARG APP_BUILD_VERSION` 줄을 지웁니다. 이미 올라간 패키지는
  저장소의 Packages → Package settings → Delete this package로 지웁니다.
