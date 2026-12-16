import { consentToDiagnostics, diagnosticsEnabled } from "../api/diagnostics";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import {
  preferenceSchema,
  qualities,
  type usePreferences,
} from "./preferences";
export function VideoSettings({
  value,
  update,
  temporary,
  open,
  setOpen,
  restoreFocus,
}: ReturnType<typeof usePreferences> & { restoreFocus: () => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="veil" />
        <Dialog.Content
          className="box modal"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus();
          }}
        >
          <div className="modal-heading">
            <Dialog.Title>동영상 설정</Dialog.Title>
            <Dialog.Close title="닫기">
              <X />
            </Dialog.Close>
          </div>
          <Dialog.Description>이 브라우저에만 적용됩니다.</Dialog.Description>
          <label>
            <input
              type="checkbox"
              checked={value.copies}
              onChange={(e) => update({ copies: e.target.checked })}
            />{" "}
            업로드 시 추가 화질 자동 생성
          </label>
          <label>
            기본 재생 화질{" "}
            <select
              value={value.quality}
              onChange={(e) =>
                update({
                  quality: preferenceSchema.shape.quality.parse(e.target.value),
                })
              }
            >
              <option value="original">원본</option>
              <option value="auto">자동 (추가 화질)</option>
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
                update({
                  mobile: preferenceSchema.shape.mobile.parse(e.target.value),
                })
              }
            >
              <option value="default">기본 설정</option>
              <option value="360">360p 우선</option>
              <option value="auto">자동 (추가 화질)</option>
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
