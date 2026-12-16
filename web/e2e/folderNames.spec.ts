import { decide } from "./decision.ts";
import { test, expect, type Page } from "@playwright/test";
import { prepare } from "./prepare.ts";
import { mkdir, writeFile } from "node:fs/promises";
import { directorySchema } from "../src/api/schemas.ts";
test.use({ channel: "chrome" });
const origin = process.env.E2E_ORIGIN!;
const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();

async function create(p: Page, name: string, protect = false) {
  await click(p, "새 폴더");
  await p.fill("[name=title]", name);
  if (protect) await p.check("[name=protect]");
  await click(p, "만들기");
}
test("folder protection, mixed siblings, paths, local and global search", async ({
  page: p,
}, info) => {
  const unlock = await prepare(p);
  const requests: string[] = [];
  p.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(r.url(), r.postData() ?? "");
  });
  await create(p, "private-node", true);
  await p.locator(".dirs").getByText("private-node", { exact: true }).click();
  await expect(p.locator(".path")).toContainText("private-node");
  await click(p, "업로드");
  await p.locator("input[type=file]").setInputFiles({
    name: "private-entry.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("test"),
  });
  await click(p, "1개 업로드");
  await click(p, "private-entry.txt");
  await p.click('[title="이름 및 위치 편집"]');
  await p.fill("[name=title]", "private-display.txt");
  await click(p, "저장");
  await expect(p.locator(".filename")).toHaveText("private-display.txt");
  const directory = info.outputPath("private-import");
  await mkdir(directory, { recursive: true });
  await writeFile(directory + "/plain.txt", "body");
  await click(p, "업로드");
  const choose = p.waitForEvent("filechooser");
  await click(p, "폴더 선택");
  await (await choose).setFiles(directory);
  await p.getByLabel(/새 폴더명 암호화/).check();
  await p.locator(".upload-row select").selectOption("plain");
  await click(p, "1개 업로드");
  await expect(p.locator(".dirs")).toContainText("private-import");
  await p.locator(".search input").fill("private-import");
  await expect(p.locator(".dirs")).toContainText("private-import");
  await click(p, "정렬 및 필터");
  await p.getByLabel("검색 범위").selectOption("vault");
  await expect(p.locator(".dirs .location")).toContainText("private-node");
  await p.locator(".search input").fill("private-display");
  await expect(p.locator(".filename")).toHaveText("private-display.txt");
  await expect(p.locator(".location")).toContainText("private-node");
  await p.click('[title="키 잠금"]');
  await expect(p.locator(".path")).toContainText("암호화된 폴더");
  await expect(p.locator(".library")).not.toContainText("private-");
  await p.getByLabel("검색 범위").selectOption("vault");
  await p.locator(".search input").fill("private");
  await expect(p.locator(".dirs")).toBeEmpty();
  await p.click('[title="키 관리"]');
  await unlock();
  await expect(p.locator(".dirs")).toContainText("private-import");
  await p.locator(".path").getByText("내 저장소").click();
  await create(p, "private-node");
  await expect(p.getByRole("alert")).toContainText("동일");
  await p.click('[title="닫기"]');
  expect(requests.join("")).not.toContain("private-");
  const response = await p.request.get(origin + "/api/directories");
  expect(await response.text()).not.toContain("private-");
  expect(
    directorySchema
      .parse(await response.json())
      .every((f) => f.sealedName?.startsWith("f1.")),
  ).toBe(true);
});

test("confirmed conversion can resume after a failed write", async ({
  page: p,
}) => {
  await prepare(p);
  for (const name of ["one", "two"]) {
    await create(p, name);
    await expect(p.locator(".dirs")).toContainText(name);
  }
  await click(p, "새 폴더");
  await click(p, "남은 일반 폴더명 전환 (2)");
  await decide(p, false);
  let writes = 0;
  await p.route("**/api/folders/*", async (route) => {
    if (++writes === 2) await route.fulfill({ status: 409 });
    else await route.continue();
  });
  await click(p, "남은 일반 폴더명 전환 (2)");
  await decide(p);
  await expect(p.getByRole("alert")).toContainText("1/2");
  await expect(p.locator(".dirs")).toContainText("one");
  await expect(p.locator(".dirs")).toContainText("two");
  await click(p, "남은 일반 폴더명 전환 (1)");
  await decide(p);
  await expect(p.getByRole("alert")).toContainText("전환 완료");
  expect(writes).toBe(3);
  await p.click('[title="키 잠금"]');
  await expect(p.locator(".dirs")).not.toContainText(/one|two/);
});

test("protected rename, move and restore collision", async ({ page: p }) => {
  await prepare(p);
  await create(p, "target");
  await expect(p.locator(".dirs")).toContainText("target");
  await create(p, "source", true);
  await expect(p.locator(".dirs")).toContainText("source");
  await p
    .locator(".dirs > div")
    .filter({ hasText: "source" })
    .getByTitle("폴더 관리")
    .click();
  await p.fill("[name=title]", "renamed");
  await p
    .locator("[name=location]")
    .selectOption({ label: "내 저장소 / target" });
  await click(p, "저장");
  await expect(p.locator("[role=dialog]")).toHaveCount(0);
  await click(p, "target");
  await expect(p.locator(".dirs")).toContainText("renamed");
  await p.getByTitle("폴더 관리").click();
  await p.getByTitle("폴더를 휴지통으로 이동").click();
  await decide(p);
  await expect(p.locator(".dirs")).not.toContainText("renamed");
  await create(p, "renamed");
  await expect(p.locator(".dirs")).toContainText("renamed");
  await click(p, "휴지통");
  await p.getByTitle("폴더 복원").click();
  await expect(p.locator(".dirs")).not.toContainText("renamed");
  await click(p, "전체 파일");
  await click(p, "target");
  await expect(p.locator(".dirs")).toContainText("renamed (복원 1)");
});

test("refetch preserves an authenticated folder and excludes descendants from move targets", async ({
  page: p,
}) => {
  await prepare(p);
  await create(p, "visible-name", true);
  const dirs = p.locator(".dirs");
  await expect(dirs).toContainText("visible-name");
  const flashes: string[] = [];
  await p.exposeFunction("reportFallback", (label: string) =>
    flashes.push(label),
  );
  await dirs.evaluate((node) => {
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        const labels = [
          change.oldValue,
          node.textContent,
          ...Array.from(change.removedNodes, (n) => n.textContent),
        ];
        for (const label of labels)
          if (
            label &&
            /암호화된 폴더|폴더명 확인 중|폴더명 인증 실패/.test(label)
          )
            void Reflect.get(window, "reportFallback")(label);
      }
    });
    observer.observe(node, {
      subtree: true,
      childList: true,
      characterData: true,
      characterDataOldValue: true,
    });
  });
  await create(p, "another");
  await expect(dirs).toContainText("another");
  await expect(dirs).toContainText("visible-name");
  expect(flashes).toEqual([]);
  await dirs.getByText("visible-name").click();
  await create(p, "child");
  await expect(dirs).toContainText("child");
  await click(p, "내 저장소");
  await dirs
    .locator("> div")
    .filter({ hasText: "visible-name" })
    .getByTitle("폴더 관리")
    .click();
  await expect(p.locator("[name=location] option")).toHaveText([
    "내 저장소",
    "내 저장소 / another",
  ]);
});
test("a delayed file picker keeps folder protection in sync with the remaining rows", async ({
  page,
}, info) => {
  await prepare(page);
  const directory = info.outputPath("Docs");
  await mkdir(directory, { recursive: true });
  await writeFile(directory + "/child.txt", "child");
  const pick = async (name: string) => {
    const chooser = page.waitForEvent("filechooser");
    await click(page, name);
    return chooser;
  };
  await click(page, "업로드");
  await (await pick("폴더 선택")).setFiles(directory);
  const protect = page.getByLabel("새 폴더명 암호화");
  await protect.check();
  const pending = await pick("파일 추가");
  await click(page, "Docs/child.txt 목록에서 제외");
  await pending.setFiles({
    name: "single.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("single"),
  });
  await expect(page.locator(".upload-row")).toHaveCount(1);
  await expect(protect).toHaveCount(0);
  await (await pick("폴더 추가")).setFiles(directory);
  await expect(protect).not.toBeChecked();
  await protect.check();
  await click(page, "single.txt 목록에서 제외");
  await expect(protect).toBeChecked();
});

test("locked plain import asks for the key before any writes and resumes the selection", async ({
  page: p,
}, info) => {
  const unlock = await prepare(p);
  await create(p, "parent");
  await click(p, "parent");
  await create(p, "protected", true);
  await expect(p.locator(".dirs")).toContainText("protected");
  await click(p, "내 저장소");
  await p.click('[title="키 잠금"]');
  const directory = info.outputPath("parent");
  await mkdir(directory + "/incoming", { recursive: true });
  await writeFile(directory + "/incoming/child.txt", "child");
  await writeFile(directory + "/direct.txt", "direct");
  const writes: string[] = [];
  p.on("request", (r) => {
    if (r.method() === "POST" && /\/api\/(uploads|folders)$/.test(r.url()))
      writes.push(r.url());
  });
  await click(p, "업로드");
  const chooser = p.waitForEvent("filechooser");
  await click(p, "폴더 선택");
  await (await chooser).setFiles(directory);
  for (const row of await p.locator(".upload-row select").all())
    await row.selectOption("plain");
  await expect(p.getByRole("alert")).toContainText("폴더명을 비교");
  await expect(p.getByRole("button", { name: "2개 업로드" })).toHaveCount(0);
  await click(p, "키 잠금 해제");
  await click(p, "업로드로 돌아가기");
  await expect(p.locator(".upload-row select")).toHaveCount(2);
  await expect(p.locator(".upload-row select").first()).toHaveValue("plain");
  await click(p, "키 잠금 해제");
  await unlock();
  await expect(p.getByRole("alert")).toHaveCount(0);
  await expect(p.locator(".upload-row select").first()).toHaveValue("plain");
  expect(writes).toEqual([]);
  await click(p, "2개 업로드");
  await expect(p.getByLabel("업로드 진행률")).toBeHidden({ timeout: 90000 });
  await click(p, "parent");
  await expect(p.locator(".dirs")).toContainText("incoming");
  await expect(p.locator(".filename")).toHaveText("direct.txt");
});
