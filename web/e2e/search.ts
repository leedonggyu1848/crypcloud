import { indexFixture } from "./indexFixture.ts";
import { verifyRename } from "./display.ts";
import { expect, type Page } from "@playwright/test";
import type { Library, Item } from "../src/api/schemas.ts";

async function mockPages(page: Page, snapshot: Library, encrypted: Item) {
  const root = {
    id: crypto.randomUUID(),
    parentId: null,
    revision: 1,
    name: "Trips",
    trashed: false,
  };
  const leaf = {
    ...root,
    id: crypto.randomUUID(),
    parentId: root.id,
    name: "Photos",
  };
  const folders = [
    root,
    leaf,
    { ...root, id: crypto.randomUUID(), name: "Photos", trashed: true },
  ];
  const plain = snapshot.files.find((f) => f.mode === "PLAIN")!;
  const first = Array.from({ length: 200 }, (_, i) => ({
    ...plain,
    id: crypto.randomUUID(),
    name: "image-" + i,
    folderId: root.id,
  }));
  const nested = { ...encrypted, folderId: leaf.id };
  const second = [
    first[199],
    nested,
    // A scoped encrypted name belongs to one file. Use a separate plain
    // trash row so this search fixture contains only valid observations.
    { ...plain, id: crypto.randomUUID(), trashed: encrypted.modified },
  ];
  const requests: string[] = [];
  const route = "**/api/library*";
  await page.route(route, (r) => {
    const url = new URL(r.request().url());
    requests.push(url.search + (r.request().postData() ?? ""));
    const files = url.searchParams.has("trash")
      ? url.searchParams.get("folder") === leaf.id
        ? [nested]
        : url.searchParams.get("folder") === root.id
          ? [first[0]]
          : snapshot.files.map((file) =>
              file.id === encrypted.id ? encrypted : file,
            )
      : url.searchParams.has("after")
        ? second
        : first;
    return r.fulfill({ json: { ...snapshot, folders, files } });
  });
  await page.route("**/api/search-index*", (r) => {
    requests.push(r.request().url());
    return r.fulfill({
      json: indexFixture(
        snapshot.vaultId,
        folders,
        new URL(r.request().url()).searchParams.has("directories")
          ? []
          : [...first, ...second],
      ),
    });
  });
  return { route, requests };
}
export async function verifyVaultSearch(
  page: Page,
  snapshot: Library,
  initial: Item,
  originalBytes: number,
) {
  const encrypted = await verifyRename(page, initial);
  const { route, requests } = await mockPages(page, snapshot, encrypted);
  await page.getByRole("button", { name: "정렬 및 필터" }).click();
  const scope = page.getByLabel("검색 범위");
  const search = page.getByPlaceholder("전체 저장소 검색");
  await scope.selectOption("vault");
  await expect(page.getByText("201개", { exact: true })).toBeVisible();
  // Browse a folder without the encrypted file, then sort the independent index.
  await page.getByRole("button", { name: "Trips", exact: true }).click();
  await expect(page.locator(".filename")).toHaveText("image-0");
  await scope.selectOption("vault");
  await page.getByLabel("정렬 기준").selectOption("name");
  await expect(page.locator(".filename").first()).toHaveText("secret.txt");
  await search.fill("Photos");
  await expect(page.locator(".dirs .location")).toHaveText("내 저장소 / Trips");
  await search.fill("SECRET.txt");
  const path = page.locator("article .location");
  await expect(path).toHaveText("내 저장소 / Trips / Photos");
  await page.getByRole("combobox", { name: "유형" }).selectOption("document");
  await page
    .getByRole("combobox", { name: "암호화" })
    .selectOption("ENCRYPTED");
  await page.getByLabel("최소 크기 (B)").fill(String(originalBytes));
  await page.getByLabel("최대 크기 (B)").fill(String(originalBytes));
  await page.getByLabel("수정 시작일").fill("2000-01-01");
  await page.getByLabel("수정 종료일").fill("2099-12-31");
  await expect(path).toBeVisible();
  await page.getByLabel("최대 크기 (B)").fill("0");
  await expect(page.getByLabel("최대 크기 (B)")).toHaveAccessibleDescription(
    /최소 크기 이상/,
  );
  await expect(path).toHaveText("내 저장소 / Trips / Photos");
  await page.getByText("필터 초기화").click();
  await path.click();
  await expect(scope).toHaveValue("folder");
  await expect(page.locator(".path button")).toHaveText([
    "내 저장소",
    "Trips",
    "Photos",
  ]);
  await expect(page.locator(".filename")).toHaveText("secret.txt");
  await scope.selectOption("vault");
  await search.fill("secret.txt");
  await expect(path).toBeVisible();
  await page.click('[title="키 잠금"]');
  await expect(page.getByPlaceholder("현재 폴더 검색")).toHaveValue("");
  await expect(page.locator(".filename")).toHaveText("암호화된 파일");
  await scope.selectOption("vault");
  await expect(page.locator(".filename").first()).toHaveText("image-199");
  await search.fill("secret.txt");
  await expect(page.getByText("검색 결과가 없습니다.")).toBeVisible();
  expect(requests.join("").toLowerCase()).not.toContain("secret.txt");
  await page.unroute(route);
  await page.unroute("**/api/search-index*");
}

export async function verifyPageSort(page: Page) {
  await page.reload();
  await page.getByRole("button", { name: "정렬 및 필터" }).click();
  const sort = page.getByLabel("정렬 기준");
  await sort.selectOption("size");
  const first = page.locator(".filename").first();
  await expect(first).toHaveText("row-404.txt");
  await sort.selectOption("name");
  await expect(first).toHaveText("row-404.txt");
  await page.getByRole("button", { name: "내림차순" }).click();
  await expect(first).toHaveText("row-0.txt");
  await sort.selectOption("modified");
  await expect(first).toHaveText("row-404.txt");
}
