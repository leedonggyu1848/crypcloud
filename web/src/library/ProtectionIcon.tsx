import { OpenLock } from "./OpenLock";
import { Lock } from "lucide-react";
import type { View } from "./library";
export function ProtectionIcon({
  mode,
  folder,
}: {
  mode: View["mode"];
  folder?: boolean;
}) {
  const label =
    (folder ? "폴더명 " : "") + (mode === "PLAIN" ? "비암호화" : "암호화");
  return (
    <span className="mode" title={label}>
      <span className="sr-only">{label}</span>
      {mode === "PLAIN" ? <OpenLock /> : <Lock />}
    </span>
  );
}
