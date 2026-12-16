import { useState, useEffect } from "react";
import { loadLocation, updateLocation, watchLocation } from "./keyLocation";

export function useKeyLocation(account: string, vault: string) {
  // undefined is still loading. A completed lookup with no handle is null.
  const [saved, setSaved] = useState<FileSystemFileHandle | null>();
  const [unavailable, setUnavailable] = useState(false);
  const supported =
    !!account &&
    typeof window.showOpenFilePicker === "function" &&
    !unavailable;
  useEffect(() => {
    if (!supported) return undefined;
    let version = 0;
    // Only the initial lookup can delay manual selection. Keep the last
    // result visible when another tab changes the remembered location.
    const timeout = window.setTimeout(() => setSaved(null), 3000);
    function refresh() {
      const current = ++version;
      void loadLocation(account, vault).then(
        (value) => {
          if (current !== version) return undefined;
          window.clearTimeout(timeout);
          setSaved(value ?? null);
          return undefined;
        },
        () => {
          if (current !== version) return;
          setSaved(null);
          setUnavailable(true);
        },
      );
    }
    const stop = watchLocation(account, vault, refresh);
    refresh();
    return () => {
      window.clearTimeout(timeout);
      version++;
      stop();
    };
  }, [account, vault, supported]);
  async function forget(stale?: FileSystemFileHandle) {
    try {
      if (await updateLocation(account, vault, { remove: stale }))
        setSaved(null);
    } catch {
      throw Error(
        "키 파일 위치를 지울 수 없습니다. 브라우저의 사이트 데이터를 확인하세요.",
      );
    }
  }
  return {
    saved,
    supported,
    forget,
    pending: supported && saved === undefined,
  };
}
