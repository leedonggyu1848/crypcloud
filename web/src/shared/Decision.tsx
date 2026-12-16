import { SESSION_RESET_EVENT } from "./sessionEvents";
import * as Dialog from "@radix-ui/react-dialog";
import { CircleHelp } from "lucide-react";
import { useEffect, useRef } from "react";
import { useDecision, answer } from "./decisionStore";
function useDecisionDismiss() {
  useEffect(() => {
    const cancel = () => answer(null);
    // On the first frame Radix can still route Escape to the dialog underneath.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !useDecision.getState()) return;
      event.stopPropagation();
      if (event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      cancel();
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener(SESSION_RESET_EVENT, cancel);
    return () => {
      window.removeEventListener(SESSION_RESET_EVENT, cancel);
      window.removeEventListener("keydown", escape, true);
    };
  }, []);
}

export function DecisionDialog() {
  const pending = useDecision();
  const opener = useRef<Element | null>(null);
  useDecisionDismiss();
  if (!pending) return null;
  const { message, initial } = pending;
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) answer(null);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="veil decision-veil" />
        <Dialog.Content
          className="box modal decision"
          role="alertdialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = opener.current;
            if (target instanceof HTMLElement && target.isConnected)
              target.focus({ preventScroll: true });
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => {
            opener.current = document.activeElement;
            if (initial === undefined) return;
            event.preventDefault();
            document
              .querySelector<HTMLInputElement>(".decision input")
              ?.select();
          }}
        >
          <Dialog.Title>
            <CircleHelp />
            {initial === undefined ? "작업 확인" : "다른 이름으로 저장"}
          </Dialog.Title>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              answer(event.currentTarget.querySelector("input")?.value ?? "");
            }}
          >
            <Dialog.Description>{message}</Dialog.Description>
            {initial !== undefined && (
              <input
                name="name"
                aria-label={message}
                defaultValue={initial}
                required
              />
            )}
            <div className="flex">
              <button type="button" onClick={() => answer(null)}>
                취소
              </button>
              <button className="primary" type="submit">
                확인
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
