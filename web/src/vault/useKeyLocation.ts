import { useState, useEffect } from "react";
import { loadLocation, updateLocation, watchLocation } from "./keyLocation";

export function useKeyLocation(account: string, vault: string) {
  const [saved, setSaved] = useState<FileSystemFileHandle>();
  const [unavailable, setUnavailable] = useState(false);
  const supported =
    !!account &&
    typeof window.showOpenFilePicker === "function" &&
    !unavailable;
  useEffect(() => {
    if (!supported) return undefined;
    let version = 0;
    function refresh() {
      const current = ++version;
      setSaved(undefined);
      void loadLocation(account, vault).then(
        (value) => {
          if (current === version) setSaved(value);
          return undefined;
        },
        () => {
          if (current === version) setUnavailable(true);
        },
      );
    }
    const stop = watchLocation(account, vault, refresh);
    refresh();
    return () => {
      version++;
      stop();
    };
  }, [account, vault, supported]);
  async function forget(stale?: FileSystemFileHandle) {
    try {
      if (await updateLocation(account, vault, { remove: stale }))
        setSaved(undefined);
    } catch {
      throw Error(
        "키 파일 위치를 지울 수 없습니다. 브라우저의 사이트 데이터를 확인하세요.",
      );
    }
  }
  return { saved, supported, forget };
}
