import { OpenLock } from "../../OpenLock";
import type { VideoSelection } from "./videoSelection";
import {
  displayName,
  needsUpload,
  uploadStatusLabel,
  type UploadRow,
} from "./uploads";
import { Lock, X } from "lucide-react";
import type { UploadState } from "./useUploadDraft";
import { size } from "../../library";
import { isVideo } from "./useVideoPlans";
import type { VideoOptions } from "../../../media/packageVideo";
import { CopyDetails } from "./CopyDetails";

export type ProtectionProps = {
  row: UploadRow;
  busy: boolean;
  options?: VideoOptions;
  offer: boolean;
  multiple?: boolean;
  remove?: () => void;
  change: (
    patch: Partial<
      Pick<
        UploadRow,
        "includeBase" | "skipCopy" | "heights" | "secure" | "resumable"
      >
    >,
  ) => void;
};
function ProtectionRow(props: ProtectionProps) {
  const { row, busy, change, offer } = props;
  const { file: f, secure, status } = row;
  return (
    <div className="upload-row">
      <span>
        {displayName(f)}
        <small>
          {size(f.size)} · {uploadStatusLabel[status]}
        </small>
      </span>
      {secure ? <Lock /> : <OpenLock />}
      <select
        aria-label={f.name + " 암호화 여부"}
        disabled={busy || !needsUpload(row)}
        value={secure ? "secure" : "plain"}
        onChange={(e) =>
          change({
            secure: e.target.value === "secure",
            resumable: false,
            heights: [],
            includeBase: false,
          })
        }
      >
        <option value="secure">암호화</option>
        <option value="plain">비암호화</option>
      </select>
      {props.remove && (
        <button
          title="목록에서 제외"
          aria-label={displayName(f) + " 목록에서 제외"}
          disabled={busy}
          onClick={props.remove}
        >
          <X />
        </button>
      )}
      {offer && <CopyDetails {...props} />}
    </div>
  );
}

export function Protection({
  plans,
  uploads,
  setUploads,
  remove,
  busy,
  stream,
  enableStream,
}: Pick<
  UploadState,
  "uploads" | "setUploads" | "remove" | "busy" | "stream" | "enableStream"
> & { plans?: VideoSelection }) {
  const offer = (row: UploadRow) =>
    stream && needsUpload(row) && isVideo(row.file);
  const videos = uploads.some(({ file }) => isVideo(file));
  return (
    <>
      {videos && (
        <CopySwitch busy={busy} stream={stream} enableStream={enableStream} />
      )}
      {uploads.map((row, i) => (
        <ProtectionRow
          key={i}
          row={row}
          busy={busy}
          options={plans?.options.get(row.file)}
          offer={offer(row)}
          multiple={uploads.length > 1}
          remove={() => remove(i)}
          change={(patch) =>
            setUploads((current) =>
              current.map((entry, j) =>
                i === j ? { ...entry, ...patch } : entry,
              ),
            )
          }
        />
      ))}
      {videos &&
      stream &&
      (uploads.length > 1 || uploads[0]?.heights?.length) ? (
        <div className="copy-estimate">
          {plans ? (
            <span>
              예상 추가 용량 <b>{size(plans.bytes)}</b>
            </span>
          ) : (
            "영상 확인 중…"
          )}
        </div>
      ) : null}
    </>
  );
}

function CopySwitch({
  busy,
  stream,
  enableStream,
}: Pick<UploadState, "busy" | "stream" | "enableStream">) {
  return (
    <div className="copy-switch">
      <label className="stream">
        추가 화질
        <input
          type="checkbox"
          role="switch"
          aria-checked={stream}
          checked={stream}
          disabled={busy}
          onChange={(e) => enableStream(e.target.checked)}
        />
      </label>
    </div>
  );
}
