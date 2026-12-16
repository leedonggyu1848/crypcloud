# 프론트엔드 구조

[main.tsx](../web/src/main.tsx)가 React 앱을 시작한다. [App.tsx](../web/src/App.tsx)는 세션을 조회해 로그인 화면, 개인 파일 공간, `#admin` 관리 화면을 선택한다. 세션 변경은 BroadcastChannel로 다른 탭에 알린다. 계정이 바뀌면 이전 계정의 키와 재개 기록을 정리한다.

## 모듈

| 경로 | 역할 |
|---|---|
| [library](../web/src/library) | 파일 탐색 화면과 상태, 폴더 경로, 목록·미리보기, 업로드 대화상자 |
| [vault](../web/src/vault) | 키 관리 화면, 키 파일 생성·잠금 해제, 암호화 워커 |
| [transfer](../web/src/transfer) | 업로드, 이어 올리기, 조각 전송, 다운로드와 원본 복원 |
| [media](../web/src/media) | 썸네일 생성, MP4 분할, 기기 내 변환, HLS·DASH 재생 |
| [api](../web/src/api) | HTTP·CSRF 처리, 런타임 스키마, [OpenAPI](../web/openapi.json) 기반 [Orval 클라이언트](../web/src/api/generated/client.ts) |
| [shared](../web/src/shared) | 브라우저에서 파일 저장과 SHA-256 계산에 쓰는 공통 함수 |

## 파일 탐색 기능 추가

파일 탐색 기능은 [library/features](../web/src/library/features) 아래에서 기능별로 관리한다. [경계 검사](../web/scripts/check-boundaries.mts)는 기능 모듈에서 `useWorkspace`를 직접 가져오거나 다른 기능의 내부 파일을 참조하면 `npm run lint`를 실패시킨다. 모듈 간에 공개할 계약은 디렉터리의 `index.ts`로 제공한다.

화면별 입력은 [viewProps.ts](../web/src/library/viewProps.ts)에서 선택한다. 기능별로는 [featureProps.ts](../web/src/library/featureProps.ts)의 `fileAction`, `headerAction`, `panelBody`에 필요한 필드만 선언한다. 예를 들어 [즐겨찾기 버튼](../web/src/library/features/favorite/actions.tsx)은 대상 파일과 `busy`, `run`만 받는다. 이 제한은 타입 검사와 실행 시 모두 적용된다.

| 기능 안에 추가할 파일 | 자동으로 연결되는 위치 |
|---|---|
| [section.ts](../web/src/library/features/favorite/section.ts) | 사이드바 항목, 파일 필터 조건, 목록 배지. 메뉴 ID는 고유해야 한다. |
| [actions.tsx](../web/src/library/features/download/actions.tsx) | [ActionSlot](../web/src/library/ActionSlot.tsx) 이름과 일치하는 컴포넌트를 내보내면 해당 위치에 표시된다. |
| [menu.ts](../web/src/library/features/download/menu.ts) | [menuContributor](../web/src/library/menuContract.ts)를 기본 내보내기로 등록하면 파일 목록 컨텍스트 메뉴에 항목이 합쳐진다. |
| [panel.ts](../web/src/library/features/move/panel.ts) | `feature:`로 시작하는 고유 ID와 제목, 본문 컴포넌트를 등록한다. 버튼에서 `state.show(id)`로 연다. |
| [uploadQueue.ts](../web/src/library/features/upload/uploadQueue.ts) | 파일 탐색 화면에서 사용할 전송 대기열과 진행 표시를 등록한다. 이 모듈을 제외해도 폴더 탐색이 가능하다. |
| [listing.tsx](../web/src/library/features/search/listing.tsx) | 기본 폴더 탐색에 검색창과 필터·정렬을 추가한다. |

목록을 구성하는 `listing.tsx`와 드롭한 파일을 받는 `acceptsFiles` 패널은 각각 최대 하나만 등록한다. 등록된 목록 기능이 없으면 [기본 폴더 탐색](../web/src/library/useListing.ts)을 사용한다. 전송을 시작하기 전까지 업로드 설정은 [업로드 패널](../web/src/library/features/upload/UploadPanel.tsx)이 소유한다. 키를 요청하면 해당 패널의 입력 상태를 유지하고 잠금 해제 후 복귀한다. [추가 화질 선택](../web/src/library/features/upload/videoSelection.ts)에서 실제 생성할 화질을 한 번 고르고 이를 예상 용량과 전송 일정, 화질별 진행 표시에 함께 쓴다. 업로드를 시작하면 [작업 대기열](../web/src/library/features/upload/queue.ts)에 파일과 목적지, 보호 방식, 영상 설정을 넘기고 패널을 닫는다. 대기열은 파일 탐색 화면에서 유지하고 [진행 표시](../web/src/library/features/upload/UploadStatus.tsx)만 전송 진행률을 구독한다. 전송 결과의 성공 여부로 일반 완료 알림과 확인이 필요한 경고를 구분한다. 목록을 갱신할 때 현재 경로와 검색어, 열려 있는 대화상자를 유지한다.

`web`에서 `node scripts/check-optional.mts`를 실행하면 임시 복사본에서 모든 기능 모듈을 제외하고 타입 검사와 프로덕션 빌드를 수행한다. Chrome에서 모의 API로 폴더 진입과 루트 복귀를 확인한다. CI에서도 이 검사를 실행한다.

검색 조건은 [search.ts](../web/src/library/features/search/search.ts)의 `criteria`에 입력 형식과 판별 함수를 함께 정의한다. 초기값과 화면 입력 필드는 이 정의에서 생성한다. 파일 변경 작업에는 기존 `state.run`을 사용하고 여러 파일을 변경할 때는 대상 목록을 넘겨 리비전을 검증한다.

웹 단위 테스트는 대상 코드 옆에 `*.test.ts`로 두고, 브라우저 통합 테스트는 [e2e](../web/e2e)에 둔다. [Oxlint](../web/.oxlintrc.json)는 전송이나 미디어 처리 코드가 파일 탐색 화면을 직접 가져오는 등의 역방향 참조를 검사한다.

## 텍스트 편집

[미리보기](../web/src/library/usePreview.ts)는 검증한 첫 조각에서 최대 100,000바이트를 읽는다. MIME과 확장자를 [공통 함수](../web/src/library/textFormat.ts)로 판별하고 [인코딩 모듈](../web/src/library/text/encoding.ts)에서 UTF-8을 먼저 확인한다. UTF-8이 아니면 브라우저의 EUC-KR 디코더로 CP949를 확인한다. 두 인코딩 모두 유효한 바이트열은 UTF-8로 해석한다. 형식이 불분명하고 제어 문자가 많거나 UTF-8이 아니면 ‘텍스트로 열기’를 제공한다. 잘린 파일, NUL이 들어 있는 파일과 인코딩을 판별할 수 없는 파일은 읽기 전용이다.

‘편집’을 누르면 [CodeMirror 편집기](../web/src/library/text/TextEditor.tsx)와 해당 형식의 문법을 동적으로 읽는다. 긴 행은 편집 영역의 폭에 맞춰 표시하고 실제 줄바꿈은 그대로 둔다. Markdown은 읽기 전용 미리보기와 같은 렌더러를 사용한다. 데이터 형식의 문법 오류는 경고만 표시한다. 편집 내용은 탭 메모리에만 두며, 변경이 있으면 화면을 떠날 때 `workspace-leave` 이벤트로 취소할 수 있다. 탭 종료에는 `beforeunload` 경고를 쓴다. 키를 잠그거나 세션을 초기화하면 편집 상태를 버린다.

JSON, JSONC, JSON5, JavaScript, JSX, TypeScript, TSX, HTML, CSS, Markdown, YAML에서는 ‘Prettier’로 초안의 서식을 정리한다. [형식 등록표](../web/src/library/textFormatRegistry.ts)의 `formatter`로 파서를 선택하고 [전용 워커](../web/src/library/text/format.worker.ts)에서 필요한 플러그인만 불러온다. 문서는 브라우저 안에서 처리하며 실행 취소 한 번으로 이전 초안으로 돌아간다. 오류나 취소 시 초안을 유지한다.

저장 버튼과 Ctrl/Cmd+S는 [저장 함수](../web/src/library/text/save.ts)를 호출한다. 원래 BOM, 줄바꿈(LF 또는 CRLF), 마지막 줄바꿈 유무를 복원하고 CP949로 표현할 수 없는 글자는 UTF-8 변환 동의를 받는다. 인코딩 후에도 100,000바이트를 넘길 수 없다. 편집한 파일 한 개를 기존 업로드 대기열에 넣고 게시 결과를 기다린다. 오류가 나면 대기열의 재시도 목록에 평문 사본을 남기지 않고 편집기에서 다시 시도한다. 충돌 처리 기준은 [업무 규칙](domain.md)을 따른다.

## 컨텍스트 메뉴에 동작 추가

파일 목록 컨텍스트 메뉴는 [contextMenu.ts](../web/src/library/contextMenu.ts)가 기본 동작과 각 기능의 `menu.ts`를 합쳐 `order` 오름차순으로 구성한다. 기본 버튼과 메뉴가 같은 실행 경로를 쓰도록 공통 동작은 기본 기능은 [libraryActions.ts](../web/src/library/libraryActions.ts)에, 확장 기능은 각 기능 디렉터리 안의 별도 모듈(예: `features/favorite/favoriteAction.ts`)에 둔다. `actions.tsx`는 [ActionSlot](../web/src/library/ActionSlot.tsx) 슬롯 이름만 내보내야 하므로 공유 함수는 `actions.tsx` 바깥에 둔다.

확인이 필요한 동작에는 [공통 확인창](../web/src/shared/decisionStore.ts)의 `confirmAction`을 사용한다. 메뉴의 `run`은 비동기 동작의 Promise를 반환할 수 있다.

새 기능에서 컨텍스트 메뉴 항목을 추가하려면 기능 디렉터리에 `menu.ts`를 만들고 [menuContributor](../web/src/library/menuContract.ts)를 기본 내보내기(`export default`)로 등록한다.

```ts
import { Pencil } from "lucide-react";
import { menuContributor } from "../../menuContract";

export default menuContributor(
  ["busy", "trash", "pick", "show"],
  (target, state) => {
    if (state.trash || target.kind !== "file") return [];
    return [
      {
        id: "feature:example:edit",
        label: "편집",
        icon: Pencil,
        disabled: state.busy,
        order: 15,
        run: () => {
          state.pick(target.file);
          state.show("feature:example");
        },
      },
    ];
  },
);
```

- `target.kind`는 `"empty"`, `"file"`, `"folder"`, `"selection"` 네 가지다. 휴지통 여부는 `state.trash`로 구분한다.
- 실행할 수 없는 상태(진행 중, 권한·키 잠금, 휴지통, 숨겨진 선택 항목 등)에서는 항목을 숨기지 않고 `disabled: true`로 표시한다.
- 첫 번째 인자 배열에 선언한 [featureProps.ts](../web/src/library/featureProps.ts) 필드만 런타임에 전달된다. 새 필드가 필요하면 `publicKeys`에 추가하고 `useWorkspace`를 직접 가져오지 않는다.
- 기본 메뉴 항목은 10 단위 `order`(예: 열기 `10`, 다운로드 `20`, 이름 변경 `30`, 이동 `40`, 즐겨찾기 `50`, 버전 기록 `60`, 휴지통 이동 `70`)를 쓰므로, 중간 번호를 지정하면 원하는 위치에 끼워 넣을 수 있다.

## 목록에서 검색까지

[useWorkspace](../web/src/library/useWorkspace.ts)가 화면 상태와 작업을 연결한다. 일반 탐색은 현재 폴더를 페이지 단위로 읽고, 저장소 전체 검색은 [indexSync](../web/src/library/indexSync.ts)가 별도로 동기화한다. 두 결과를 섞지 않는다.

[목록과 격자](../web/src/library/FileList.tsx)는 폴더를 먼저 표시하고 파일을 같은 행이나 다음 칸에 이어서 배치한다. [가상 목록](../web/src/library/useWindowedRows.ts)과 [영역 선택](../web/src/library/useBoxSelection.ts)은 폴더와 파일을 합친 순번을 사용한다. 파일 순번은 전체 순번에서 폴더 수를 뺀 값이다. 폴더와 파일의 행 높이를 같게 유지해야 스크롤과 드래그 범위가 일치한다.

- 좁은 화면에서는 ‘저장소 메뉴’로 분류 목록을 연다. ‘계정 및 설정’에서 동영상 설정, 관리 콘솔(관리자만), 로그아웃을 연다. 용량 옆 버튼은 처음에는 ‘키 설정’, 키를 등록하면 ‘키 잠금’, 잠근 뒤에는 ‘키 잠금 해제’로 바뀐다.
- 세 단계 이상 들어가면 현재 폴더와 바로 위 폴더만 경로에 표시한다. ‘전체 경로 보기’를 누르거나 파일을 그 위로 끌면 상위 폴더가 모두 펼쳐진다. 경로에서 `Esc`를 누르면 경로가 접히고 펼치기 버튼으로 초점이 돌아간다.
- 입력 중이 아닐 때 `/`를 누르면 검색창으로 이동한다. 검색창에서 `Esc`를 누르면 검색어가 지워진다. 검색 범위, 정렬과 필터는 ‘정렬 및 필터’에서 바꾼다.
- 크기나 수정일 범위에 오류가 있으면 해당 입력은 수정할 수 있도록 남겨 두고, 검색어와 나머지 유효한 조건만 적용한다. 유효한 파일 필터가 있을 때만 폴더를 숨기고, 잘못된 입력만 있어도 ‘필터 초기화’를 사용할 수 있다.
- 웹은 스크롤할 때 다음 페이지를 읽는다. 검색, 파일 필터, 즐겨찾기와 다중 선택은 해당 범위의 남은 페이지도 읽는다.
- 파일명·크기·수정일을 오름차순이나 내림차순으로 정렬한다. 기본 수정일 내림차순 외에는 모든 페이지를 읽어 정렬한다. 동률은 ID 오름차순이며 파일명 정렬에서는 잠긴 이름을 양방향 모두 맨 뒤에 ID순으로 둔다. 이름 인증에 실패하면 해당 목록 대신 경고를 표시한다. 복호화한 이름은 브라우저 메모리에서만 처리한다.
- ‘선택’ → ‘파일 이동’에서 루트(내 저장소)나 하위 폴더를 고른다. 500개씩 처리하며 변경된 파일이나 삭제된 대상 등으로 이동하지 못한 항목은 결과에 표시하고 선택을 유지한다. 연결이 끊기면 이동 여부를 목록에서 확인한다.
- 검색 범위를 ‘현재 폴더’에서 ‘전체 저장소’로 바꾸면 휴지통을 제외한 모든 폴더와 파일을 검색한다. 결과 아래의 상위 경로를 누르면 해당 폴더로 이동한다. 보호된 폴더명과 암호화된 파일명은 키를 연 브라우저에서만 검색할 수 있으며 키를 잠그면 검색어와 복호화한 이름을 지운다.
- ‘정렬 및 필터’에서 유형, 크기(바이트), 수정일, 암호화 여부를 조합할 수 있다. 크기와 수정일은 양쪽 경계를 포함하고 날짜는 브라우저의 현지 시간 기준이다. ‘필터 초기화’는 검색어와 검색 범위를 유지한다.

동기화 중 오류가 나면 이전 결과를 읽기 전용으로 유지한다. [검증 기록](../web/src/shared/highWater.ts)은 선택 후 다른 탭에서 파일이 바뀐 경우를 감지한다. [암호화 구조](encryption.md)에 기록의 범위와 한계를 설명한다.

## 마우스로 여러 항목 선택하기

[영역 선택](../web/src/library/useBoxSelection.ts)은 목록 양옆 여백이나 카드 사이에서 마우스 왼쪽 버튼을 누르고 5픽셀 이상 끌면 시작한다. 사각형과 겹치는 파일을 선택하며 휴지통에서는 폴더도 포함한다. Ctrl, ⌘ 또는 Shift를 누른 채 시작하면 기존 선택에 추가한다. 잠금을 해제해야 하는 항목은 건너뛴다.

화면 위아래에서 자동으로 스크롤할 때도 시작점은 목록 안에 고정된다. [가상 목록](../web/src/library/useWindowedRows.ts)과 같은 행 높이, 간격, 열 수로 [겹치는 항목의 순번](../web/src/library/boxSelection.ts)을 계산하므로 화면 밖으로 사라진 행도 선택할 수 있다.

## 파일을 끌어 이동하기

[이동 기능](../web/src/library/features/move/fileDrag.tsx)은 파일 행의 `data-drag-file`과 폴더·경로 버튼의 `data-drop-folder`를 사용한다. 루트 폴더 ID는 빈 문자열이다. 마우스로 끌 때만 파일 행을 드래그 대상으로 만든다. 폴더와 다운로드 버튼은 끌 수 없다. 터치나 키보드 사용자는 기존 파일 이동 패널을 쓸 수 있다.

선택한 파일을 끌면 선택 전체, 선택 밖의 파일을 끌면 해당 파일만 대상으로 삼는다. 필터 때문에 일부 선택이 보이지 않으면 이동하지 않는다. 끌기 시작 시점의 파일과 리비전은 탭 메모리에만 둔다. `DataTransfer`에는 내부 이동을 나타내는 `application/x-crypcloud-files` 표지만 넣는다. 외부에서 끌어온 파일은 폴더 위에 놓아도 현재 위치의 업로드 패널로 전달한다.

화면 위아래 경계에서는 페이지를 자동으로 스크롤한다. 가상 목록이 행을 다시 그릴 수 있으므로 놓는 순간 이벤트 대상에서 폴더 ID를 다시 확인한다. 현재 위치, 휴지통, 작업 중이거나 검증되지 않은 목록은 이동 대상에서 제외한다. `run`과 `moveSelection`으로 리비전을 검증하고 이동하며, 일부 실패하면 해당 파일명과 이유를 알리고 실패한 선택만 유지한다. 충돌이나 응답 유실 때 자동으로 재시도하지 않는다.

## 검증

`web/`에서 `npm ci` 후 `npm run check`로 포맷, 린트, 타입과 단위 테스트를 확인한다. Chrome에서 `node scripts/check-index.mjs`는 모의 응답으로 전체 검색과 키 잠금 동작을 확인한다. 통합 검증은 [루트 안내](../README.md)를 따른다.

## 브라우저 뒤로가기와 앞으로가기

[useWorkspaceHistory](../web/src/library/useWorkspaceHistory.ts)가 열린 폴더·보기와 검색, 다중 선택, 대화상자의 변경을 [Visits](../web/src/library/navigation.ts)에 전달한다. 다른 폴더나 보기로 이동하면 방문 기록을 추가한다. 실시간 검색은 첫 검색 결과에서 기록을 추가하고 이후 입력과 범위 변경은 같은 기록에 반영한다. 다중 선택과 대화상자, 오른쪽 클릭 메뉴를 열면 각각 한 단계씩 추가한다. 메뉴에서 폴더를 열면 그 폴더가 메뉴의 기록을 대체한다. 파일 정보에서 미리보기로 바꿀 때는 같은 대화상자를 사용한다. 닫기 버튼이나 Esc로 닫으면 `history.go`로 열린 단계만큼 되돌아간다.

URL에는 관리자 화면을 나타내는 `#admin`만 사용한다. `history.state`에는 임의의 방문 ID만 넣고, 폴더 경로의 ID, 선택한 ID, 검색어, 스크롤 위치는 탭 메모리에서 관리한다. 키를 잠그면 기록의 검색어를 지운다. 앞으로가기로 미리보기를 다시 열면 현재 목록에서 파일을 찾아 내용을 새로 읽는다. 새로고침하면 파일 화면은 루트에서 시작하고, 로그아웃하면 이전 세션의 기록을 복원할 수 없다. 관리 콘솔을 열면 같은 탭에서 파일 화면을 숨기고 업로드 대기열과 영상 변환 작업을 유지한다. 콘솔의 ‘내 저장소’ 또는 브라우저 뒤로가기로 돌아오면 이전 위치에서 진행 상황과 결과를 확인할 수 있다.

폴더로 돌아갈 때 디렉터리를 다시 조회한다. 경로가 달라졌으면 마지막으로 일치하는 상위 폴더에서 안내하고, 이름이 암호화된 폴더에서는 잠금 해제를 요청한다. 브라우저 이동 전에 `window`의 취소 가능한 `workspace-leave` 이벤트로 편집 중인 작업을 확인한다. 화면에 종속된 작업이 진행 중이면 이동을 되돌린다. 업로드와 추가 화질 생성은 탐색 중에도 계속하며 탭을 닫을 때는 `beforeunload`로 경고한다.

## 텍스트 미리보기

[형식 판별](../web/src/library/textFormat.ts)은 파일명·확장자·MIME 순으로 [등록표](../web/src/library/textFormatRegistry.ts)의 표준 형식을 찾는다. 등록표는 파일 미리보기 종류, 편집기 문법, 원문과 Markdown 코드 블록에 쓰는 강조 방식을 지정한다. 편집기와 강조 워커는 [문법 로더](../web/src/library/text/grammarLoaders.ts)에서 필요한 문법을 동적으로 가져온다. CSV·TSV·로그는 [전용 강조 함수](../web/src/library/highlightCustom.ts)를 사용한다. 줄 번호는 CSS로 표시해 복사에서 제외한다.

[Markdown](../web/src/library/MarkdownPreview.tsx)은 CommonMark와 GFM 파서의 구문 트리에서 지원하는 노드만 React 요소로 변환한다. 원시 HTML은 렌더링하지 않는다. [URL 검사](../web/src/library/markdownSanitize.ts)를 거친 HTTP·HTTPS·메일 링크만 새 탭에서 열고 문서 내부 링크는 미리보기 안에서 이동한다. CSP의 `img-src`를 유지한다. 외부 HTTPS 이미지는 사용자가 ‘이미지 불러오기’를 누르면 `noopener,noreferrer`로 새 탭에서 연다. 열기 전에 외부 서버에 IP 주소가 전달된다고 안내한다. 내장 이미지는 256 KiB 이하의 Base64 래스터 데이터 URI만 허용한다. SVG와 상대 경로는 표시하지 않는다.

Markdown과 JSON은 원문과 서식 또는 트리 화면 사이를 버튼 하나로 전환한다. 좁은 화면에서 Markdown 목차는 처음에 접혀 있다. JSON 트리는 모두 접기와 모두 펼치기 버튼을 제공한다. 각 객체와 배열은 개별적으로 접거나 펼칠 수 있다.

읽기 한도는 `TEXT_LIMIT`이다. Markdown이 32,768 UTF-16 코드 단위나 1,000줄을 넘으면 원문으로 표시한다. 원문은 500줄씩 표시하며, 강조 워커가 2.5초 안에 응답하지 않거나 한 줄이 8,000자를 초과하면 강조를 생략한다. 한 페이지에 토큰이 6,000개를 넘으면 해당 페이지만 원문으로 표시한다. [JSON 미리보기](../web/src/library/JsonPreview.tsx)는 별도 워커에서 구문 트리를 만들고 값의 시작·끝 위치로 원문 표기를 유지한다. 일부만 읽은 파일은 정렬과 접기를 비활성화한다.
