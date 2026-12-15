import { consentToDiagnostics, diagnosticsEnabled } from "../api/diagnostics";
import { createContext, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Settings, X } from "lucide-react";
import { z } from "zod";
import { qualityHeights } from "../shared/playbackQuality";

const qualities = qualityHeights.toReversed().map((h) => `${h}` as const);
const schema = z.object({
  copies: z.boolean(),
  quality: z.enum(["original", "auto", ...qualities]),
  mobile: z.enum(["default", "auto", "360"]),
});
type Preferences = z.infer<typeof schema>;
const defaults: Preferences = {
  copies: false,
  quality: "original",
  mobile: "default",
};
export const VideoPreferences = createContext(defaults);
export function preferredQuality(p: Preferences) {
  const connection = (
    navigator as Navigator & { connection?: { type?: string } }
  ).connection;
  return connection?.type === "cellular" && p.mobile !== "default"
    ? p.mobile
    : p.quality;
}
export function usePreferences(account: string) {
  const key = "crypcloud.video." + account;
  const [value, set] = useState(() => {
    try {
      return schema.parse(JSON.parse(localStorage.getItem(key) ?? "null"));
    } catch {
      return defaults;
    }
  });
  const [open, setOpen] = useState(false);
  const [temporary, warn] = useState(false);
  function update(patch: Partial<Preferences>) {
    const next = { ...value, ...patch };
    set(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      warn(false);
    } catch {
      warn(true);
    }
  }
  return {
    value,
    open,
    setOpen,
    settings: settingsDialog({ value, update, temporary, open, setOpen }),
  };
}
function settingsDialog({
  value,
  update,
  temporary,
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  value: Preferences;
  update: (patch: Partial<Preferences>) => void;
  temporary: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger title="동영상 설정" aria-label="동영상 설정">
        <Settings />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="veil" />
        <Dialog.Content className="box modal">
          <Dialog.Title>동영상 설정</Dialog.Title>
          <Dialog.Close title="닫기">
            <X />
          </Dialog.Close>
          <Dialog.Description>이 브라우저에만 적용됩니다.</Dialog.Description>
          <label>
            <input
              type="checkbox"
              checked={value.copies}
              onChange={(e) => update({ copies: e.target.checked })}
            />{" "}
            업로드 시 MP4 사본 자동 생성
          </label>
          <label>
            기본 재생 화질{" "}
            <select
              value={value.quality}
              onChange={(e) =>
                update({ quality: schema.shape.quality.parse(e.target.value) })
              }
            >
              <option value="original">원본</option>
              <option value="auto">자동 (사본)</option>
              {qualities.map((h) => (
                <option key={h} value={h}>
                  {h}p
                </option>
              ))}
            </select>
          </label>
          <label>
            모바일 데이터 사용 시{" "}
            <select
              value={value.mobile}
              onChange={(e) =>
                update({ mobile: schema.shape.mobile.parse(e.target.value) })
              }
            >
              <option value="default">기본 설정</option>
              <option value="360">360p 우선</option>
              <option value="auto">자동 (사본)</option>
            </select>
          </label>
          {diagnosticsChoice()}
          {temporary && (
            <p role="alert">설정을 저장하지 못해 이번만 적용됩니다.</p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function diagnosticsChoice() {
  if (!diagnosticsEnabled()) return null;
  return (
    <label>
      <input
        type="checkbox"
        defaultChecked={consentToDiagnostics()}
        onChange={(e) => consentToDiagnostics(e.target.checked)}
      />{" "}
      오류 진단 정보 보내기 (이 탭에서만)
    </label>
  );
}
