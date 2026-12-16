import { confirmAction } from "../../../shared/decisionStore";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { activeAccount, ApiError } from "../../../api/http";
import { versions, restoreVersion } from "../../../api/generated/client";
import { fileAction } from "../../featureProps";
import { fileSize, originalNameNotice, size, type View } from "../../library";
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
  if (v.mode === "PLAIN") return size(v.size) + " · 비암호화";
  return (
    "암호화 · " + ("display" in v ? fileSize(v) : "저장 크기 " + size(v.size))
  );
}
const date = (time: string) => new Date(time).toLocaleString("ko");

function confirmRestore(file: View, v: z.infer<typeof schema>[number]) {
  return confirmAction(
    `${date(v.replaced)} 버전으로 복원할까요?\n현재 원본은 24시간 보관됩니다.` +
      originalNameNotice(file.mode, v.mode),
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
    async function restore(v: z.infer<typeof schema>[number]) {
      if (!(await confirmRestore(file, v))) return;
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
            throw Error("파일이 변경되었습니다. 다시 열어 확인하세요.", {
              cause,
            });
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
        <summary>
          이전 버전 <ChevronDown />
        </summary>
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
