import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { activeAccount } from "../api/http";
import { versions, restoreVersion } from "../api/generated/client";
import type { WorkspaceState } from "./useWorkspace";
import { size, type View } from "./library";
const schema = z.array(
  z.object({
    id: z.uuid(),
    size: z.number(),
    mode: z.enum(["ENCRYPTED", "PLAIN"]),
    replaced: z.string(),
    expires: z.string(),
  }),
);
function describe(v: Pick<View, "size" | "mode">) {
  return size(v.size) + " · " + (v.mode === "PLAIN" ? "일반" : "암호화");
}
const date = (time: string) => new Date(time).toLocaleString("ko");

export function Versions({
  file,
  state,
}: {
  file: View;
  state: WorkspaceState;
}) {
  const { data, error, refetch } = useQuery({
    queryKey: ["library", activeAccount(), "versions", file.id, file.revision],
    queryFn: async ({ signal }) =>
      schema.parse(await versions(file.id, { signal })),
    refetchInterval: 60000,
  });
  return (
    <details className="more">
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
                  <button
                    disabled={state.busy}
                    onClick={() => {
                      if (
                        !window.confirm(
                          "현재 " +
                            describe(file) +
                            " (" +
                            date(file.modified) +
                            ") → " +
                            describe(v) +
                            " (" +
                            date(v.replaced) +
                            " 교체, " +
                            date(v.expires) +
                            " 만료)\n현재 원본은 24시간 보관합니다. 위치와 즐겨찾기는 유지됩니다. 보호 방식이 바뀌면 해당 버전의 업로드 이름을 사용합니다. 복원할까요?",
                        )
                      )
                        return;
                      void state.run(async (signal) => {
                        try {
                          await restoreVersion(
                            file.id,
                            v.id,
                            { revision: file.revision },
                            { signal },
                          );
                        } catch {
                          await refetch();
                          throw Error(
                            "버전이 만료되었거나 파일이 변경되었을 수 있습니다. 파일 정보를 다시 열어 확인하세요.",
                          );
                        }
                      });
                    }}
                  >
                    버전 복원
                  </button>
                </div>
              ))}
    </details>
  );
}
