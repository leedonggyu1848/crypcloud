import { createContext, useState } from "react";
import { z } from "zod";
import { qualityHeights } from "../shared/playbackQuality";

export const qualities = qualityHeights
  .toReversed()
  .map((h) => `${h}` as const);
export const preferenceSchema = z.object({
  copies: z.boolean(),
  quality: z.enum(["original", "auto", ...qualities]),
  mobile: z.enum(["default", "auto", "360"]),
});
type Preferences = z.infer<typeof preferenceSchema>;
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
      return preferenceSchema.parse(
        JSON.parse(localStorage.getItem(key) ?? "null"),
      );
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
    update,
    temporary,
  };
}
