import { execFileSync } from "node:child_process";
export function monitor(jvm, report) {
  let browser = 0,
    server = 0;
  const sample = () => {
    const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .filter((row) => !row.endsWith(" ps") && !row.endsWith("/ps"))
      .map((row) => row.trim().split(/\s+/, 3).map(Number));
    const tree = (root) =>
      rows.reduce(
        (sum, [id, parent]) => (parent === root ? sum + tree(id) : sum),
        rows.find(([id]) => id === root)?.[2] ?? 0,
      );
    // Only the launched browser and ps are children of the Node probe.
    const rss = rows.reduce(
      (sum, [id, parent]) => (parent === process.pid ? sum + tree(id) : sum),
      0,
    );
    browser = Math.max(browser, rss);
    server = Math.max(server, tree(Number(jvm)));
  };
  sample();
  const timer = setInterval(sample, 250);
  return () => {
    clearInterval(timer);
    report({ browserTreeKiB: browser, jvmTreeKiB: server });
  };
}
