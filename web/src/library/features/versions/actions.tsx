import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { activeAccount, ApiError } from "../../../api/http";
import { versions, restoreVersion } from "../../../api/generated/client";
import { fileAction } from "../../featureProps";
import { fileSize, size, type View } from "../../library";
const schema = z.array(
  z.object({
    id: z.uuid(),
    size: z.number(),
    mode: z.enum(["ENCRYPTED", "PLAIN"]),
    replaced: z.string(),
    expires: z.string(),
  }),
);
function describe(v: View | z.infer<typeof schema>[number]) {
  if (v.mode === "PLAIN") return size(v.size) + " · 일반";
  return (
    "암호화 · " + ("display" in v ? fileSize(v) : "저장 크기 " + size(v.size))
  );
}
const date = (time: string) => new Date(time).toLocaleString("ko");

function confirmRestore(file: View, v: z.infer<typeof schema>[number]) {
  const policy =
    file.mode === v.mode
      ? "현재 이름을 유지합니다."
      : "보호 방식이 바뀌므로 선택한 원본의 업로드 이름을 사용합니다.";
  return window.confirm(
    [
      `현재 원본 · ${describe(file)} · ${date(file.modified)} 수정`,
      `선택한 원본 · ${describe(v)} · ${date(v.replaced)} 교체`,
      `복원 기한 · ${date(v.expires)}`,
      "",
      "현재 원본은 24시간 보관하며 위치와 즐겨찾기는 유지됩니다.",
      policy,
      "선택한 버전을 복원할까요?",
    ].join("\n"),
  );
}
export const Details = fileAction(
  ["busy", "run", "close", "dialogSection"],
  function Details({ file, state }) {
    const [expanded, setExpanded] = useState(
      () => state.dialogSection === "versions",
    );
    const { data, error } = useQuery({
      queryKey: [
        "library",
        activeAccount(),
        "versions",
        file.id,
        file.revision,
      ],
      queryFn: async ({ signal }) =>
        schema.parse(await versions(file.id, { signal })),
      enabled: expanded,
      refetchInterval: 60000,
    });
    function restore(v: z.infer<typeof schema>[number]) {
      if (!confirmRestore(file, v)) return;
      void state.run(async (signal) => {
        try {
          await restoreVersion(
            file.id,
            v.id,
            { revision: file.revision },
            { signal },
          );
        } catch (cause) {
          if (cause instanceof ApiError && [404, 409].includes(cause.status)) {
            // The dialog holds the revision selected before the library refresh.
            state.close();
            throw Error(
              "이미 복원되었거나 파일이 변경되었을 수 있습니다. 파일 정보를 다시 열어 현재 버전과 만료 여부를 확인하세요.",
              { cause },
            );
          }
          throw cause;
        }
      });
    }
    return (
      <details
        open={expanded}
        className="more"
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <summary>이전 버전</summary>
        {error
          ? "버전을 불러올 수 없습니다."
          : !data
            ? "조회 중…"
            : !data.length
              ? "복원 가능한 이전 버전이 없습니다."
              : data.map((v) => (
                  <div key={v.id}>
                    <p>
                      {date(v.replaced)} 교체 · {describe(v)}
                      <br />
                      {date(v.expires)} 만료
                    </p>
                    <button disabled={state.busy} onClick={() => restore(v)}>
                      버전 복원
                    </button>
                  </div>
                ))}
      </details>
    );
  },
);
