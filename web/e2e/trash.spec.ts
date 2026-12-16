import { decide } from "./decision.ts";
import { mockIndex } from "./indexFixture.ts";
import { test, expect } from "@playwright/test";
test.use({ channel: "chrome" });

for (const restore of [false, true]) {
  const action = restore ? "복원" : "휴지통 이동";
  test(
    action + " keeps only the unresolved selection after 500 commits",
    async ({ page }) => {
      const vaultId = crypto.randomUUID();
      const files = Array.from({ length: 501 }, (_, i) => ({
        id: crypto.randomUUID(),
        version: crypto.randomUUID(),
        folderId: null,
        name: i + ".txt",
        modified: new Date(1800000000000 - i).toISOString(),
        revision: 1,
        mode: "PLAIN",
        size: 1,
        mime: "text/plain",
        trashed: restore ? "today" : null,
        thumbnail: false,
        favorite: false,
        playback: null,
      }));
      await page.route("**/api/session", (route) =>
        route.fulfill({
          json: { username: "viewer", csrf: "mock", accountId: vaultId },
        }),
      );
      await mockIndex(page, vaultId, files);
      await page.route("**/api/library*", (route) => {
        const params = new URL(route.request().url()).searchParams;
        const visible = files.filter(
          (file) =>
            !params.has("trash") ||
            !!file.trashed === (params.get("trash") === "true"),
        );
        const offset =
          visible.findIndex((file) => file.id === params.get("after")) + 1;
        return route.fulfill({
          json: {
            vaultId,
            keyCheck: null,
            used: 501,
            limit: 1000,
            folders: [],
            files: visible.slice(offset, offset + 200),
          },
        });
      });
      const requests: unknown[] = [];
      await page.route("**/api/files/trash-batch?*", (route) => {
        requests.push(route.request().postDataJSON());
        if (requests.length === 2) {
          files[500]!.revision++;
          return route.fulfill({ status: 409 });
        }
        for (const file of requests.length === 1
          ? files.slice(0, 500)
          : files.slice(500))
          file.trashed = restore ? null : "today";
        return route.fulfill({ status: 204 });
      });
      await page.goto(process.env.E2E_ORIGIN!);
      const click = (name: string) =>
        page.getByRole("button", { name, exact: true }).click();
      if (restore) await click("휴지통");
      await click("선택");
      await page.getByRole("checkbox", { name: "전체 선택" }).check();
      await click("501개 " + action);
      if (!restore) await decide(page);
      await expect(page.getByRole("alert")).toContainText(
        "완료 500개 · 남은 항목 1개",
      );
      await click("1개 " + action);
      if (!restore) await decide(page);
      await expect(
        page.getByText(
          restore ? "휴지통이 비어 있습니다." : "표시할 파일이 없습니다.",
        ),
      ).toBeVisible();
      expect(requests).toHaveLength(3);
      expect(requests[2]).toEqual([{ id: files[500]!.id, revision: 2 }]);
    },
  );
}
