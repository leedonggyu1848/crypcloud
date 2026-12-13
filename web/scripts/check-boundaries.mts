import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import { parseSync } from "vite";

// Include type-only imports, re-exports and literal dynamic imports.
function check(source: string, target: string): string | undefined {
  const [layer = ""] = source.split(sep);
  const [dest, area, owner, ...internal] = target.split(sep);
  if (layer === "shared" && dest !== layer) return "shared must be independent";
  if (dest !== "library") return undefined;
  if (["api", "vault", "media", "transfer"].includes(layer))
    return "lower layers cannot depend on library";
  if (area !== "features") return undefined;
  if (owner && source.startsWith(join(dest, area, owner) + sep))
    return undefined;
  if (internal.length) return "use the feature's public entry point";
  return undefined;
}

for (const source of readdirSync("src", {
  recursive: true,
  encoding: "utf8",
})) {
  if (!/\.tsx?$/.test(source) || source.startsWith("api/generated/")) continue;
  const code = readFileSync(join("src", source), "utf8");
  const { module, errors } = parseSync(source, code);
  if (errors.length) throw Error("Cannot parse " + source);
  const paths = [
    ...module.staticImports.map((entry) => entry.moduleRequest.value),
    ...module.staticExports.flatMap((block) =>
      block.entries.map((entry) => entry.moduleRequest?.value),
    ),
    ...module.dynamicImports.map(({ moduleRequest: { start, end } }) =>
      code.slice(start + 1, end - 1),
    ),
  ];
  for (const fileName of paths) {
    if (!fileName?.startsWith(".")) continue;
    const target = normalize(join(dirname(source), fileName));
    const issue = check(source, target);
    if (issue) throw Error(source + " -> " + target + " " + issue);
  }
}
