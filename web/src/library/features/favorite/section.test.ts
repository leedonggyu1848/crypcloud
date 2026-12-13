import { expect, test } from "vitest";
import { data } from "../../libraryFixture";
import { fileBadges, sections } from "../../sections";
import { visibleEntries } from "../../library";
import favorite from "./section";
test("favorite navigation and badge agree on locked and unmarked files", () => {
  expect(sections).toContain(favorite);
  const file = data.files[0]!;
  expect(fileBadges(file)).toContain("★");
  const unmarked = { ...file, favorite: false };
  expect(fileBadges(unmarked)).not.toContain("★");
  expect(
    visibleEntries({ ...data, files: [unmarked] }, "", "", favorite, {}).items,
  ).toHaveLength(0);
  expect(
    visibleEntries(data, "", " TAX ", favorite, {
      ciphertext: "Tax.pdf",
    }).items,
  ).toHaveLength(1);
});
