import { headerAction } from "../../featureProps";
import {
  canPurgeEntries,
  purgeEntries,
  purgeFields,
  purgeTargets,
  type PurgeState,
} from "./purgeAction";

function purgeButton({
  state,
  all = false,
}: {
  state: PurgeState;
  all?: boolean;
}) {
  const { files, folders } = purgeTargets(state, all);
  return (
    <button
      className="danger"
      title={all ? "휴지통 비우기" : "영구 삭제"}
      disabled={!canPurgeEntries(files, folders, state, all)}
      onClick={() => purgeEntries(files, folders, all, state)}
    >
      {all ? "휴지통 비우기" : "영구 삭제"}
    </button>
  );
}

export const Toolbar = headerAction(purgeFields, function Toolbar({ state }) {
  return state.trash ? purgeButton({ state, all: true }) : null;
});
export const Selection = headerAction(
  purgeFields,
  function Selection({ state }) {
    return state.trash ? purgeButton({ state }) : null;
  },
);
