import { deepStrictEqual, ok } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { isMap, isSeq, parseDocument } from "yaml";

const workflow = parseDocument(
  readFileSync("../.github/workflows/ci.yml", "utf8"),
);
const jobs = workflow.getIn([
  "jobs",
  "integration",
  "strategy",
  "matrix",
  "include",
]);
ok(isSeq(jobs));
const assigned = jobs.items.flatMap((job) => {
  ok(isMap(job));
  const specs = job.get("specs");
  ok(typeof specs === "string");
  return specs.split(" ").map((spec) => spec + ".spec.ts");
});
const discovered = readdirSync("e2e", {
  recursive: true,
  encoding: "utf8",
}).filter((file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file));

// Sorting preserves duplicates, so a missing or repeated spec shows up in the diff.
deepStrictEqual(assigned.toSorted(), discovered.toSorted());
