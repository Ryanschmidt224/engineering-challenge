import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Count both sides of edits and each binary file. NUL separators keep tabs
// and newlines in a filename from changing the size of the patch.
export function plan(stats, requested = false) {
  if (!stats || requested) return { mode: "full" };
  let lines = 0;
  const paths = stats
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(entry);
      if (!match) throw Error("Invalid Git file summary");
      for (const count of match.slice(1, 3))
        if (count !== "-") lines += Number(count);
      return match[3];
    });
  return {
    mode: paths.length <= 8 && lines <= 250 ? "quick" : "full",
    paths,
    lines,
  };
}

function scope(quick) {
  // Explicit local quick runs also pick up staged and unstaged tracked files.
  const base = quick ? "HEAD" : process.env.CHECK_BASE;
  if (
    !base ||
    /^0+$/.test(base) ||
    (process.env.FULL_TEST === "true" && !quick)
  )
    return plan("", true);
  if (!quick && !/^[0-9a-f]{40}$/.test(base))
    throw Error("Expected a Git base commit");
  // Compare the PR merge result with its base. For a push, compare the whole
  // push with the previous main tip, including changes in earlier commits.
  const selected = plan(
    execFileSync(
      "git",
      [
        "diff",
        "--no-renames",
        "--numstat",
        "-z",
        base,
        ...(quick ? [] : ["HEAD"]),
        "--",
      ],
      { encoding: "utf8" },
    ),
  );
  return quick ? { ...selected, mode: "quick" } : selected;
}

export function related(paths, browser) {
  const names = new Set(
    browser
      ? [
          "browser-navigation-home",
          "browser-security-headers",
          "browser-software",
          "browser-software-masters",
        ]
      : ["site-checks", "asset-build", "security-headers", "software-releases"],
  );
  for (const path of paths) {
    const stem = path
      .split("/")
      .at(-1)
      .replace(/(?:\.(?:test|spec))?\.(?:m?js|css|html)$/, "");
    if (!/^[a-z0-9-]+$/i.test(stem)) continue;
    const name = stem.replace(/^browser-/, "");
    names.add(browser ? "browser-" + name : name);
    if (browser && /\.css$|site-header|navigation/.test(path))
      names.add("browser-site-sections");
  }
  const suffix = browser ? ".spec.mjs" : ".test.mjs";
  return [...names]
    .map((name) => "tests/" + name + suffix)
    .filter((path) => existsSync(path));
}

function run(job, quick) {
  if (!["node", "browser"].includes(job))
    throw Error("Choose node or browser checks");
  const { mode, paths = [], lines } = scope(quick);
  const browser = job === "browser";
  const detail =
    lines == null
      ? ""
      : " (" + paths.length + " files, " + lines + " changed lines)";
  console.log("Running " + mode + " " + job + " checks" + detail);
  const npm = (...args) =>
    execFileSync(process.execPath, [process.env.npm_execpath, "run", ...args], {
      stdio: "inherit",
    });
  if (mode === "full") return npm(browser ? "test:browser" : "check");
  const tests = related(paths, browser);
  if (!tests.length) throw Error("No quick tests found");
  if (browser) return npm("test:browser", "--", ...tests);
  for (const path of paths) {
    if (/\.m?js$/.test(path) && existsSync(path))
      execFileSync(process.execPath, ["--check", resolve(path)], {
        stdio: "inherit",
      });
  }
  npm("check:static");
  execFileSync(process.execPath, ["--test", ...tests], { stdio: "inherit" });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  run(process.argv[2], process.argv[3] === "--quick");
