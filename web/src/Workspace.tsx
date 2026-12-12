import { useEffect, useState, useRef, lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import * as Dialog from "@radix-ui/react-dialog";
import { motion, MotionConfig } from "motion/react";
import {
  Folder as FolderIcon,
  Layers,
  PanelLeft,
  Lock,
  KeyRound,
  LogOut,
  Film,
  Image,
  FileText,
  LayoutGrid,
  List,
  Search,
  Trash2,
  Star,
  Upload,
  FolderPlus,
  Download,
  Ellipsis,
  RotateCcw,
  X,
  ChevronRight,
} from "lucide-react";
import KeyPanel from "./KeyPanel";
import * as api from "./generated/client";
import {
  keys,
  lock,
  restore,
  upload,
  type Item,
  type Library,
  type Folder,
} from "./vault";
import { folderResolver } from "./folders";
import { thumbnail } from "./thumbnail";

const Player = lazy(() => import("./Player"));
const useLayout = create<{ compact: boolean; grid: boolean }>(() => ({
  compact: false,
  grid: false,
}));
const sections = [
  "전체 파일",
  "동영상",
  "이미지",
  "문서",
  "휴지통",
  "즐겨찾기",
];
const icons = [FolderIcon, Film, Image, FileText, Trash2, Star];
const category = (i: Item) =>
  i.mime.startsWith("video/") ? 1 : i.mime.startsWith("image/") ? 2 : 3;
function size(bytes: number) {
  const scale = Math.min(
    4,
    Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)),
  );
  return (
    +(bytes / 1024 ** scale).toFixed(1) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][scale]
  );
}
function Wave() {
  return (
    <svg
      className="wave"
      preserveAspectRatio="none"
      viewBox="0 0 700 150"
      aria-hidden
    >
      {Array.from({ length: 48 }, (_, i) => {
        const t = i / 48;
        return (
          <path
            key={i}
            d={`M0 ${78 + t * 97} C130 ${136 + 60 * t} 198 ${7 + 225 * t} 335 ${69 + 60 * t} S490 ${-42 + 233 * t} 612 ${26 + 113 * t} Q660 ${54 + 70 * t} 710 ${22 + 104 * t}`}
            stroke="currentColor"
            fill="none"
            opacity={0.64 - 0.5 * t}
            strokeWidth=".8"
          />
        );
      })}
    </svg>
  );
}
type Panel =
  "키 관리" | "업로드" | "새 폴더" | "폴더 관리" | "파일 정보" | "원본 열기";
type View = Item & { display: string };
export default function Workspace({ logout }: { logout: () => Promise<void> }) {
  const { data, refetch, error } = useQuery({
    queryKey: ["library"],
    queryFn: () => api.browse() as Promise<Library>,
  });
  const { compact, grid } = useLayout();
  const [folder, go] = useState(""),
    [filter, choose] = useState(0),
    [search, query] = useState("");
  const [panel, show] = useState<Panel>(),
    [item, pick] = useState<View>(),
    [dir, edit] = useState<Folder>();
  const [message, notify] = useState(""),
    [busy, wait] = useState(false),
    [percent, progress] = useState(0);
  const [opened, setOpened] = useState(false),
    [names, rename] = useState<Record<string, string>>({});
  const [files, select] = useState<File[]>([]),
    [modes, protect] = useState<boolean[]>([]);
  const [preview, display] = useState<{
    url?: string;
    text?: string;
    mime: string;
  }>();
  const [stream, enableStream] = useState(false);
  const control = useRef(new AbortController());
  const input = useRef<HTMLInputElement>(null);
  const trash = filter === 4;
  const folders = data?.folders.filter((f) => !f.trashed) || [];
  const [selected, mark] = useState<string[]>([]);
  const [multi, toggle] = useState(false);
  const trail: Folder[] = [];
  for (
    let node = folders.find((f) => f.id === folder);
    node;
    node = folders.find((f) => f.id === node?.parentId)
  )
    trail.unshift(node);
  const matches = (name: string) =>
    name.toLowerCase().includes(search.trim().toLowerCase());
  const dirs = trash
    ? data?.folders.filter((f) => f.trashed && matches(f.name)) || []
    : filter === 0
      ? folders.filter((f) => (f.parentId || "") === folder && matches(f.name))
      : [];
  const items = (data?.files || [])
    .filter((f) =>
      trash ? !!f.trashed : !f.trashed && (f.folderId || "") === folder,
    )
    .map((f) => ({
      ...f,
      display: f.mode === "PLAIN" ? f.name : names[f.name] || "암호화된 파일",
    }))
    .filter(
      (f) =>
        (!filter ||
          trash ||
          (filter === 5 ? f.favorite : category(f) === filter)) &&
        matches(f.display),
    );
  useEffect(() => {
    let active = true;
    if (opened && data)
      Promise.all(
        data.files
          .filter((f) => f.mode === "ENCRYPTED")
          .map(async (f) => [f.name, await keys().open("name", f.name)]),
      )
        .then((entries) => {
          if (active) rename(Object.fromEntries(entries));
        })
        .catch(() => {
          if (active) notify("파일명 인증에 실패했습니다.");
        });
    return () => {
      active = false;
    };
  }, [opened, data]);
  useEffect(() => {
    const searchKey = (event: KeyboardEvent) => {
      if (!panel && event.key === "/" && event.target !== input.current) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", searchKey);
    return () => window.removeEventListener("keydown", searchKey);
  }, [panel]);
  useEffect(
    () => () => {
      control.current.abort();
      lock();
    },
    [],
  );
  useEffect(
    () => () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  function close() {
    enableStream(false);
    show(undefined);
    display(undefined);
    select([]);
    protect([]);

    pick(undefined);
    edit(undefined);
  }
  function nav(id: string, index = 0) {
    toggle(false);
    mark([]);
    go(id);
    choose(index);
    query("");
    notify("");
  }
  function start(files: File[], replacement?: View) {
    notify("");
    pick(replacement);
    select(files);
    protect(files.map(() => true));
    show("업로드");
  }
  async function run(
    job: (signal: AbortSignal) => Promise<unknown>,
    keep = false,
  ) {
    if (busy) return;
    control.current = new AbortController();
    wait(true);
    notify("");
    progress(0);
    try {
      await job(control.current.signal);
      if (!keep) close();
    } catch (e) {
      if (e instanceof Error && e.name !== "AbortError")
        notify(
          e instanceof TypeError
            ? "연결을 확인하고 다시 시도하세요."
            : e.message,
        );
    } finally {
      wait(false);
      progress(0);
      await refetch();
    }
  }
  function needsKey(f: View) {
    return f.mode === "ENCRYPTED" && !opened;
  }
  function save(f: View) {
    if (needsKey(f)) {
      show("키 관리");
      return;
    }
    void run((signal) => restore({ ...f, name: f.display }, signal, progress));
  }
  function open(f: View) {
    if (needsKey(f)) {
      show("키 관리");
      return;
    }
    void run(async (signal) => {
      if (f.playback) {
        display({ mime: "stream" });
        show("원본 열기");
        return;
      }
      const blob = await restore(f, signal, progress, true);
      if (!blob) return;
      const mime = blob.type;
      if (mime.startsWith("text/") || mime === "application/json")
        display({ text: await blob.slice(0, 100000).text(), mime });
      else if (
        /^image\/(png|webp|jpeg|avif|gif)$/.test(mime) ||
        mime.startsWith("video/")
      )
        display({ url: URL.createObjectURL(blob), mime });
      else throw Error("지원되지 않는 형식입니다. 원본 다운로드를 이용하세요.");
      show("원본 열기");
    }, true);
  }
  const status = busy ? (
    <div className="notice">
      <progress max="1" value={percent} />
      <button onClick={() => control.current.abort()}>취소</button>
    </div>
  ) : message ? (
    <div className="notice" role="alert">
      {message}
      <button onClick={() => notify("")}>
        <X />
      </button>
    </div>
  ) : null;
  const parent = dir ? dir.parentId || "" : item ? item.folderId || "" : folder;
  const isEdit = panel === "폴더 관리" || panel === "파일 정보";
  return (
    <MotionConfig reducedMotion="user">
      <div className={"workspace " + (compact ? "compact" : "")}>
        <aside>
          <h1>
            <Layers />
            <span>CrypCloud</span>
            <button
              title="사이드바 전환"
              aria-expanded={!compact}
              onClick={() => useLayout.setState({ compact: !compact })}
            >
              <PanelLeft />
            </button>
          </h1>
          <nav>
            {sections.map((title, i) => {
              const Icon = icons[i];
              return (
                <button
                  key={title}
                  title={title}
                  aria-label={title}
                  className={i === filter ? "active" : ""}
                  onClick={() => nav(i === 4 ? "" : folder, i)}
                >
                  <Icon />
                  <span>{title}</span>
                </button>
              );
            })}
          </nav>
          <section>
            <button
              disabled={busy}
              title={opened ? "키 잠금" : "키 관리"}
              onClick={() => {
                if (opened) {
                  lock();
                  setOpened(false);
                  rename({});
                  query("");
                  close();
                } else show("키 관리");
              }}
            >
              {opened ? <Lock /> : <KeyRound />}
              <span>{opened ? "키 잠금" : "키 관리"}</span>
            </button>
            <button
              title="로그아웃"
              onClick={() => {
                control.current.abort();
                void logout().catch(() => location.reload());
              }}
            >
              <LogOut />
              <span>로그아웃</span>
            </button>
          </section>
        </aside>
        <main
          className="library"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy && !trash && e.dataTransfer.files.length)
              start([...e.dataTransfer.files]);
          }}
        >
          {error && <p role="alert">목록을 불러올 수 없습니다.</p>}
          <div className="hero">
            <Wave />
            <small>VAULT STORAGE</small>
            <div>
              <strong>{size(data?.used || 0)}</strong>{" "}
              <small>/ {size(data?.limit || 0)}</small>
            </div>
            <progress value={data?.used || 0} max={data?.limit || 1} />
            <small>{opened ? "로컬 키 사용 중" : "로컬 키 잠김"}</small>
          </div>
          <div className="path">
            <button onClick={() => nav("")}>내 저장소</button>
            {trail.map((f) => (
              <div className="flex" key={f.id}>
                <ChevronRight />
                <button disabled={trash} onClick={() => nav(f.id)}>
                  {f.name}
                </button>
              </div>
            ))}
          </div>
          <div className="tools flex">
            <h2>{sections[filter]}</h2>
            <small>{items.length}개</small>
            {!!items.length && (
              <button
                disabled={busy}
                onClick={() => {
                  toggle(!multi);
                  mark([]);
                }}
              >
                {multi ? "선택 해제" : "선택"}
              </button>
            )}
            <label className="search flex">
              <Search />
              <input
                ref={input}
                value={search}
                onChange={(e) => query(e.target.value)}
                placeholder={trash ? "휴지통 검색" : "현재 폴더 검색"}
              />
              <kbd>/</kbd>
            </label>
          </div>
          <div className="actions flex">
            <button
              title="목록 보기"
              aria-pressed={!grid}
              onClick={() => useLayout.setState({ grid: false })}
            >
              <List />
            </button>
            <button
              title="미리보기 보기"
              aria-pressed={grid}
              onClick={() => useLayout.setState({ grid: true })}
            >
              <LayoutGrid />
            </button>
            {trash ? (
              <p>삭제 후 30일간 보관합니다.</p>
            ) : (
              <>
                <button
                  className="ml-auto"
                  disabled={busy}
                  onClick={() => show("새 폴더")}
                >
                  <FolderPlus />새 폴더
                </button>
                <button
                  className="primary upload"
                  disabled={busy || !data}
                  onClick={() => start([])}
                >
                  <Upload />
                  업로드
                </button>
              </>
            )}
          </div>
          {multi && (
            <div className="actions flex">
              <button onClick={() => mark(items.map((f) => f.id))}>
                전체 선택
              </button>
              <button
                disabled={busy || !items.some((f) => selected.includes(f.id))}
                onClick={() => {
                  const batch = items.filter((f) => selected.includes(f.id));
                  if (
                    !trash &&
                    !window.confirm(
                      batch.length + "개 파일을 휴지통으로 이동할까요?",
                    )
                  )
                    return;
                  void run(async (signal) => {
                    for (const f of batch) {
                      signal.throwIfAborted();
                      await (trash ? api.restore : api.trash)(
                        f.id,
                        { revision: f.revision },
                        { signal },
                      );
                    }
                    toggle(false);
                    mark([]);
                  });
                }}
              >
                {items.filter((f) => selected.includes(f.id)).length}개{" "}
                {trash ? "복원" : "휴지통 이동"}
              </button>
            </div>
          )}
          {!panel && status}
          <section className="dirs">
            {dirs.map((f) => (
              <div key={f.id}>
                <button disabled={trash} onClick={() => nav(f.id)}>
                  <FolderIcon />
                  <b>{f.name}</b>
                </button>
                {trash ? (
                  <button
                    title="폴더 복원"
                    disabled={busy}
                    onClick={() =>
                      run(() =>
                        api.restoreFolder(f.id, { revision: f.revision }),
                      )
                    }
                  >
                    <RotateCcw />
                  </button>
                ) : (
                  <button
                    title="폴더 관리"
                    disabled={busy}
                    onClick={() => {
                      edit(f);
                      show("폴더 관리");
                    }}
                  >
                    <Ellipsis />
                  </button>
                )}
              </div>
            ))}
          </section>
          {!items.length && !dirs.length && (
            <p className="empty">
              {!data
                ? "불러오는 중…"
                : search
                  ? "검색 결과가 없습니다."
                  : trash
                    ? "휴지통이 비어 있습니다."
                    : "표시할 파일이 없습니다."}
            </p>
          )}
          <section className={grid ? "cards" : "rows"}>
            {!grid && items.length > 0 && (
              <div className="row head">
                <span>파일 이름</span>
                <span>크기</span>
                <span className="date">수정일</span>
                <span>보호 방식</span>
              </div>
            )}
            {items.map((f) => {
              const Icon = icons[category(f)];
              return (
                <motion.article
                  key={f.id}
                  className={grid ? "card" : "row"}
                  whileHover={grid ? { y: -4 } : undefined}
                  transition={{ duration: 0.22 }}
                >
                  <button
                    disabled={busy || (trash && !multi)}
                    aria-pressed={multi ? selected.includes(f.id) : undefined}
                    className="filename"
                    onClick={() => {
                      if (multi) {
                        mark(
                          selected.includes(f.id)
                            ? selected.filter((id) => id !== f.id)
                            : [...selected, f.id],
                        );
                        return;
                      }
                      pick(f);
                      show("파일 정보");
                    }}
                  >
                    {grid ? (
                      <div className="tile">
                        {f.mode === "ENCRYPTED" ? (
                          <Lock />
                        ) : f.thumbnail && !trash ? (
                          <img
                            alt=""
                            src={api.getImageUrl(f.version)}
                            loading="lazy"
                          />
                        ) : (
                          <Icon />
                        )}
                      </div>
                    ) : (
                      <Icon />
                    )}
                    <b>
                      {f.favorite ? "★ " : ""}
                      {f.display}
                    </b>
                  </button>
                  <small>{size(f.size)}</small>
                  {!grid && (
                    <small className="date">
                      {new Date(f.modified).toLocaleDateString("ko")}
                    </small>
                  )}
                  <span className="mode">
                    {f.mode === "ENCRYPTED" ? (
                      <>
                        <Lock />
                        암호화
                      </>
                    ) : (
                      "비암호화"
                    )}
                  </span>
                  {trash ? (
                    <button
                      title="복원"
                      disabled={busy}
                      onClick={() =>
                        run(() => api.restore(f.id, { revision: f.revision }))
                      }
                    >
                      <RotateCcw />
                    </button>
                  ) : (
                    <button
                      title="다운로드"
                      className="download"
                      disabled={busy}
                      onClick={() => save(f)}
                    >
                      <Download />
                    </button>
                  )}
                </motion.article>
              );
            })}
          </section>
        </main>
        <Dialog.Root
          open={!!panel}
          onOpenChange={(v) => {
            if (!v && !busy) {
              close();
              notify("");
            }
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="veil" />
            <Dialog.Content aria-describedby={undefined} className="box modal">
              <Dialog.Title>{panel}</Dialog.Title>
              <Dialog.Close disabled={busy} title="닫기">
                <X />
              </Dialog.Close>
              {panel === "키 관리" && data && (
                <KeyPanel
                  busy={busy}
                  data={data}
                  run={run}
                  resume={files.length > 0}
                  onUnlock={() => {
                    setOpened(true);
                    if (files.length) show("업로드");
                  }}
                />
              )}
              {panel === "업로드" && (
                <>
                  <input
                    aria-label="업로드할 파일"
                    disabled={busy}
                    type="file"
                    multiple={!item}
                    onChange={(e) => start([...(e.target.files || [])], item)}
                  />
                  {!item && (
                    <button
                      disabled={busy}
                      onClick={(e) => {
                        const pick = document.createElement("input");
                        pick.type = "file";
                        pick.webkitdirectory = true;
                        pick.onchange = () => {
                          if (pick.files?.length) start([...pick.files]);
                        };
                        e.preventDefault();
                        pick.click();
                      }}
                    >
                      폴더에서 가져오기
                    </button>
                  )}
                  {files.some((f) => f.webkitRelativePath) && (
                    <p>
                      하위 폴더 구조를 유지하고 같은 이름의 폴더에는 파일을
                      추가합니다. 폴더명은 서버에서 볼 수 있습니다.
                    </p>
                  )}
                  {item && (
                    <p>
                      기존 원본을 교체합니다. 이전 원본은 24시간 보관되며 이전에
                      받은 사본은 그대로 남습니다.
                    </p>
                  )}
                  {files.some((f) =>
                    items.some((existing) => existing.display === f.name),
                  ) &&
                    !item && (
                      <p>
                        같은 이름의 파일이 있습니다. 기존 파일을 유지하고 새
                        파일로 추가합니다.
                      </p>
                    )}
                  {files.map((f, i) => (
                    <label key={i}>
                      {f.webkitRelativePath || f.name} · {size(f.size)}
                      <select
                        disabled={busy}
                        value={modes[i] ? "secure" : "plain"}
                        onChange={(e) =>
                          protect(
                            modes.map((m, j) =>
                              j === i ? e.target.value === "secure" : m,
                            ),
                          )
                        }
                      >
                        <option value="secure">암호화 · 썸네일 없음</option>
                        <option value="plain">비암호화 · 썸네일 허용</option>
                      </select>
                    </label>
                  ))}
                  {files.some((f) => f.size > 4194304) && (
                    <p>
                      전송 중 연결이 끊기면 같은 폴더에서 같은 파일과 보호
                      방식을 선택하세요. 이 브라우저에서 24시간 동안 이어서 올릴
                      수 있습니다.
                    </p>
                  )}
                  {files.some((f) => f.type === "video/mp4") && (
                    <label className="stream">
                      <input
                        type="checkbox"
                        checked={stream}
                        disabled={busy}
                        onChange={(e) => enableStream(e.target.checked)}
                      />
                      MP4 재생용 사본 추가 · 저장 공간 별도 사용
                    </label>
                  )}
                  {modes.includes(false) && (
                    <p>
                      비암호화 파일은 서버에서 이름과 원본을 읽을 수 있습니다.
                      웹에서는 로그인한 소유자만 볼 수 있습니다.
                    </p>
                  )}
                  {!opened && modes.includes(true) ? (
                    <button disabled={busy} onClick={() => show("키 관리")}>
                      암호화하려면 먼저 키 설정
                    </button>
                  ) : (
                    <button
                      disabled={busy || !files.length}
                      className="primary"
                      onClick={() =>
                        run(async (signal) => {
                          let failed = false;
                          const resolve = folderResolver(folder, folders);
                          for (let i = 0; i < files.length; i++) {
                            const f = files[i],
                              v = await upload(
                                f,
                                await resolve(f, signal),
                                modes[i],
                                signal,
                                (n) => progress((i + n) / files.length),
                                data!.vaultId,
                                item,
                              );
                            if (stream && f.type === "video/mp4") {
                              try {
                                const { packageVideo } =
                                  await import("./packageVideo");
                                await packageVideo(
                                  f,
                                  v,
                                  modes[i],
                                  signal,
                                  progress,
                                );
                              } catch {
                                failed = true;
                              }
                            }
                            if (!modes[i])
                              await thumbnail(f, v, signal).catch(() => {
                                if (!signal.aborted) failed = true;
                              });
                          }
                          nav(folder);
                          if (failed)
                            notify(
                              "원본을 저장했습니다. 일부 썸네일 또는 재생용 사본을 만들지 못했습니다.",
                            );
                        })
                      }
                    >
                      {files.length}개 업로드
                    </button>
                  )}
                </>
              )}
              {(panel === "새 폴더" || isEdit) && (
                <form
                  className="edit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const values = new FormData(e.currentTarget),
                      title = String(values.get("title")).trim(),
                      location =
                        String(values.get("location") || "") || undefined;
                    if (!title) return;
                    void run(async () => {
                      if (dir)
                        return api.updateFolder(dir.id, {
                          name: title,
                          parentId: location,
                          revision: dir.revision,
                        });
                      if (item)
                        return api.changeFile(item.id, {
                          name:
                            item.mode === "PLAIN"
                              ? title
                              : await keys().seal("name", title),
                          folderId: location,
                          revision: item.revision,
                        });
                      await api.createFolder({
                        name: title,
                        parentId: folder || undefined,
                      });
                      nav(folder);
                    });
                  }}
                >
                  <label>
                    이름
                    <input
                      name="title"
                      required
                      maxLength={255}
                      disabled={!!item && needsKey(item)}
                      defaultValue={item?.display || dir?.name || ""}
                    />
                  </label>
                  {isEdit && (
                    <label>
                      위치
                      <select name="location" defaultValue={parent || ""}>
                        <option value="">내 저장소</option>
                        {folders
                          .filter((f) => f.id !== dir?.id)
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <button
                    className="primary"
                    disabled={busy || (!!item && needsKey(item))}
                  >
                    {isEdit ? "변경 저장" : "만들기"}
                  </button>
                </form>
              )}
              {dir && (
                <button
                  disabled={busy}
                  onClick={() =>
                    window.confirm(
                      "이 폴더와 하위 항목을 모두 휴지통으로 이동할까요?",
                    ) &&
                    run(() =>
                      api.deleteFolder(dir.id, { revision: dir.revision }),
                    )
                  }
                >
                  폴더를 휴지통으로 이동
                </button>
              )}
              {panel === "파일 정보" && item?.playback && (
                <button
                  disabled={busy}
                  onClick={() => run(() => api.removePlayback(item.playback))}
                >
                  재생용 사본만 삭제
                </button>
              )}
              {panel === "파일 정보" && item && (
                <>
                  <p>
                    {size(item.size)} ·{" "}
                    {item.mode === "PLAIN" ? "비암호화" : "암호화"}
                  </p>
                  <div className="flex flex-wrap">
                    <button
                      disabled={busy}
                      onClick={() =>
                        needsKey(item) ? show("키 관리") : open(item)
                      }
                    >
                      원본 열기
                    </button>
                    <button disabled={busy} onClick={() => save(item)}>
                      다운로드
                    </button>
                    <button disabled={busy} onClick={() => start([], item)}>
                      원본 교체
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(() =>
                          api.favorite(item.id, {
                            revision: item.revision,
                            enabled: !item.favorite,
                          }),
                        )
                      }
                    >
                      <Star />
                      {item.favorite ? "즐겨찾기 해제" : "즐겨찾기 추가"}
                    </button>
                  </div>
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(() => api.trash(item.id, { revision: item.revision }))
                    }
                  >
                    휴지통으로 이동
                  </button>
                </>
              )}
              {panel === "원본 열기" &&
                preview &&
                (preview.mime === "stream" && item ? (
                  <Suspense fallback="재생 준비 중…">
                    <Player file={item} />
                  </Suspense>
                ) : preview.text != null ? (
                  <pre>{preview.text}</pre>
                ) : preview.mime.startsWith("video/") ? (
                  <video controls src={preview.url} />
                ) : (
                  <img alt={item?.display} src={preview.url} />
                ))}
              {status}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </MotionConfig>
  );
}
