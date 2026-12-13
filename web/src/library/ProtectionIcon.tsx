import { Lock, LockOpen } from "lucide-react";
import type { View } from "./library";
export function ProtectionIcon({ mode }: { mode: View["mode"] }) {
  const label = mode === "PLAIN" ? "비암호화" : "암호화";
  return (
    <span className="mode" title={label}>
      <span className="sr-only">{label}</span>
      {mode === "PLAIN" ? <LockOpen /> : <Lock />}
    </span>
  );
}
