import { expect, type Page } from "@playwright/test";
import { z } from "zod";
import { snapshotSchema } from "../src/api/schemas.ts";

async function prepareMove(page: Page, api: string) {
  const session = z
    .object({ csrf: z.string() })
    .parse(await (await page.request.get(api + "/session")).json());
  const headers = { "X-CSRF-TOKEN": session.csrf };
  async function createFolder(name: string, parentId?: string) {
    const res = await page.request.post(api + "/folders", {
      headers,
      data: { name, parentId },
    });
    return z
      .object({ id: z.uuid(), revision: z.number() })
      .parse(await res.json());
  }
  const parent = await createFolder("archive");
  const child = await createFolder("nested", parent.id);
  const gone = await createFolder("temporary");
  for (const name of ["first", "second", "stale"]) {
    const res = await page.request.post(api + "/uploads", {
      headers,
      data: { name, mode: "PLAIN", mime: "text/plain", size: 0 },
    });
    const { id } = z.object({ id: z.uuid() }).parse(await res.json());
    expect(
      (
        await page.request.post(api + "/uploads/" + id + "/commit", {
          headers,
          data: { manifest: "ok" },
        })
      ).ok(),
    ).toBe(true);
  }
  const snapshot = snapshotSchema.parse(
    await (await page.request.get(api + "/library")).json(),
  );
  const stale = snapshot.files.find((f) => f.name === "stale")!;
  return { headers, parent, child, gone, stale };
}
export async function verifyMoves(page: Page, origin: string) {
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const api = origin + "/api";
  const { headers, parent, child, gone, stale } = await prepareMove(page, api);
  await page.reload();
  await click("archive");
  await click("nested");
  await expect(page.locator(".empty")).toBeVisible();
  await click("내 저장소");
  const selectAll = async () => {
    await click("선택");
    await page.getByLabel("전체 선택").check();
  };
  await selectAll();
  const move = page.getByRole("button", { name: "파일 이동" });
  const search = page.getByPlaceholder("현재 폴더 검색");
  await search.fill("first");
  await expect(move).toBeDisabled();
  await expect(move).toHaveAccessibleDescription(
    /선택한 파일 2개가 보이지 않습니다/,
  );
  await search.clear();
  await expect(page.locator('.filename[aria-pressed="true"]')).toHaveCount(3);
  await move.click();
  const destination = page.getByLabel("대상 폴더");
  await destination.selectOption({ label: "내 저장소 / archive / nested" });
  expect(
    (
      await page.request.put(
        api +
          "/files/" +
          stale.id +
          "/favorite?enabled=true&revision=" +
          stale.revision,
        { headers },
      )
    ).ok(),
  ).toBe(true);
  await click("3개 이동");
  await expect(page.getByRole("alert")).toContainText("stale");
  await click("목록으로 돌아가기");
  const files = page.locator(".filename");
  await expect(files).toHaveCount(1);
  await expect(files).toHaveAttribute("aria-pressed", "true");
  await click("파일 이동");
  await destination.selectOption(gone.id);
  expect(
    (
      await page.request.delete(
        api + "/folders/" + gone.id + "?revision=" + gone.revision,
        { headers },
      )
    ).ok(),
  ).toBe(true);
  await click("1개 이동");
  await expect(page.getByRole("alert")).toContainText("대상 폴더 없음");
  await click("목록으로 돌아가기");
  await expect(files).toHaveAttribute("aria-pressed", "true");
  await click("archive");
  await click("nested");
  await expect(files).toHaveCount(2);
  await selectAll();
  await move.click();
  await destination.selectOption("root");
  await click("2개 이동");
  await expect(page.locator(".empty")).toBeVisible();
  await click("내 저장소");
  await expect(files).toHaveCount(3);

  await verifyRepeatAndRace(page, api, headers, [parent, child]);
}

async function verifyRepeatAndRace(
  page: Page,
  api: string,
  headers: Record<string, string>,
  targets: { id: string }[],
) {
  const current = snapshotSchema.parse(
    await (await page.request.get(api + "/library")).json(),
  );
  const { id, revision } = current.files[0]!;
  const repeat = await page.request.post(api + "/files/move", {
    headers,
    data: [{ id, revision }],
  });
  expect(await repeat.json()).toEqual([]);
  const repeated = snapshotSchema.parse(
    await (await page.request.get(api + "/library")).json(),
  );
  expect(repeated.files).toEqual(current.files);
  const outcomes = await Promise.all(
    targets.map(async (target) => {
      const response = await page.request.post(
        api + "/files/move?folderId=" + target.id,
        { headers, data: [{ id, revision }] },
      );
      expect(response.ok()).toBe(true);
      return z.array(z.uuid()).parse(await response.json());
    }),
  );
  expect(outcomes).toEqual(expect.arrayContaining([[], [id]]));
}
