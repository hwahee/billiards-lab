# 업스트림 업데이트 적용: 다운스트림이 README를 소유 (2026-12)

이 보일러플레이트에서 출발한 저장소(이하 **다운스트림**)에서 일하는 AI 에이전트를 위한 적용 절차입니다.
이 업데이트를 받은 뒤 이 문서를 위에서부터 끝까지 따르세요.

| 이슈                                                   | 내용                                                           |
| ------------------------------------------------------ | -------------------------------------------------------------- |
| [#34](https://github.com/hwahee/boilerplate/issues/34) | 다운스트림 `README.md`가 업스트림 머지 때 업스트림 것으로 남음 |

바뀌는 것:

- `.gitattributes`에 `README.md merge=ours`가 생겼습니다. 업스트림을 merge할 때 README는 다운스트림 쪽이 남고,
  업스트림의 README 변경은 들어오지 않습니다.
- `bun install`(`prepare`)이 `scripts/git-setup.ts`로 `git config merge.ours.driver true`를 등록합니다. origin이
  `hwahee/boilerplate`가 아닌 클론(다운스트림)에서만 등록합니다. 등록 전에는 git이 평소처럼 머지하므로 README가
  충돌할 수 있습니다.
- 다운스트림이 README를 한 번도 고치지 않았다면 업스트림 README를 그대로 받습니다. 한 번 고친 뒤부터 유지됩니다.
- GitHub 웹 머지(Sync fork, PR 머지 버튼)는 이 드라이버를 쓰지 않아 README가 충돌합니다. 업스트림은 로컬에서 머지합니다.

## 0. 작업 원칙

- 다운스트림의 `CLAUDE.md`가 업스트림과 다르면 **다운스트림 것이 우선**입니다.
- **3절의 결정 항목은 에이전트가 정하지 않습니다.** 사람에게 묻고, 답을 받기 전에는 기본값으로 둡니다.

## 1. 이미 적용됐는지 확인

| 확인                                  | 적용됨의 의미                                                           |
| ------------------------------------- | ----------------------------------------------------------------------- |
| `grep -n "merge=ours" .gitattributes` | 속성이 들어옴                                                           |
| `git config --get merge.ours.driver`  | `true`가 나오면 이 클론에 드라이버 등록                                 |
| `head -1 README.md`                   | `# Bun Fullstack Boilerplate`가 아니면 README를 이미 서비스 것으로 바꿈 |

## 2. 충돌 해결 원칙

- 이 업데이트를 받는 머지에서는 아직 드라이버가 없어 `README.md`가 충돌할 수 있습니다. 다운스트림 쪽을 택합니다:
  `git checkout --ours README.md && git add README.md`.
- 업스트림을 rebase로 받는 저장소(예: 회원 서버)는 내 쪽/상대 쪽이 뒤바뀌므로 드라이버가 다운스트림의 README
  커밋을 버립니다. rebase할 때는 `git -c merge.ours.driver=false rebase …`로 충돌을 내고
  `git checkout --theirs README.md && git add README.md`로 다운스트림 쪽을 택합니다.

## 3. 사람에게 확인할 결정

| 결정                                                          | 기본값(답을 받기 전)                     |
| ------------------------------------------------------------- | ---------------------------------------- |
| README에 쓸 서비스 고유 내용(무엇을 하는 서비스인지, 운영 등) | README를 고치지 않고, 바꿔야 한다고 보고 |

## 4. 조치

1. `bun install`을 실행합니다. 검증: `git config --get merge.ours.driver`가 `true`.
2. 3절의 답을 받으면 `README.md`를 서비스 내용으로 다시 씁니다. 다운스트림 안에서는 README를 한 브랜치에서만
   고칩니다(브랜치끼리 머지할 때도 한쪽 README 수정이 조용히 버려집니다).

## 5. 완료 조건

- 이 클론에서 `git config --get merge.ours.driver`가 `true`.
- README가 3절의 답대로 바뀌었거나, 답을 받지 못했다고 보고함.

## 6. 되돌리기

- 이 업데이트의 머지를 되돌리고 `git config --unset merge.ours.driver`를 실행합니다.
