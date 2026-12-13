import { activeAccount } from "../api/http";
const prefix = "crypcloud:pending:";

const scoped = prefix + "v3:";
const accountPrefix = (account: string) => scoped + account + ":";
export const vaultPrefix = (vault: string) =>
  accountPrefix(activeAccount()) + vault + ":";

// Older formats cannot establish ownership without inspecting another user's data.
export function clearCheckpoints(account?: string) {
  try {
    for (const name of Object.keys(localStorage)) {
      if (
        name.startsWith(prefix) &&
        (!name.startsWith(scoped) ||
          (account && name.startsWith(accountPrefix(account))))
      )
        localStorage.removeItem(name);
    }
  } catch (error) {
    // Blocked browser storage must not interrupt session teardown.
    if (!(error instanceof DOMException)) throw error;
  }
}
