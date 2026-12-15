import { expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loaded: vi.fn(),
  markdown: vi.fn<() => unknown>(),
}));

vi.mock("@codemirror/lang-markdown", () => {
  mocks.loaded("markdown");
  return { markdown: mocks.markdown };
});

vi.mock("@codemirror/lang-python", () => {
  mocks.loaded("python");
  return { python: () => ({ extension: [] }) };
});

test("loads only the requested grammar and retries a failed shared load", async () => {
  const { textFormatOptions } = await import("../textFormatRegistry");
  const { highlightText } = await import("../highlight");
  const { loadGrammar } = await import("./grammarLoaders");
  expect(textFormatOptions("md")?.preview).toBe("markdown");
  await expect(highlightText("a,b", "csv")).resolves.toMatchObject({
    highlighted: true,
  });
  expect(mocks.loaded).not.toHaveBeenCalled();

  const error = new Error("grammar unavailable");
  const grammar = { extension: [] };
  mocks.markdown
    .mockImplementationOnce(() => {
      throw error;
    })
    .mockReturnValueOnce(grammar);

  const pending = loadGrammar("md");
  expect(loadGrammar("md")).toBe(pending);
  await expect(pending).rejects.toThrow(error);
  expect(mocks.loaded.mock.calls).toEqual([["markdown"]]);

  const retried = loadGrammar("md");
  await expect(retried).resolves.toBe(grammar);
  expect(loadGrammar("md")).toBe(retried);
  expect(mocks.markdown).toHaveBeenCalledTimes(2);

  await loadGrammar("py");
  expect(mocks.loaded.mock.calls).toEqual([["markdown"], ["python"]]);
});
