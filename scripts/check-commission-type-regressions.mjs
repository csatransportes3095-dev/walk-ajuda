// Compare full compiler output with the exact base commit, rather than disabling tsc.
// Locations can move when a file is edited; preserve file, diagnostic code, message and multiplicity.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const base = process.env.COMMISSION_TYPECHECK_BASE;
if (!base || !/^[0-9a-f]{40}$/.test(base)) throw new Error("Missing exact PR base SHA.");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "h2-typecheck-"));
const checkout = path.join(temp, "base");
const compiler = path.join(root, "node_modules", "typescript", "bin", "tsc");

function git(args) {
  const result = spawnSync("git", args, { cwd: root, stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error("git " + args[0] + " failed");
}

function run(directory, label) {
  const result = spawnSync(process.execPath, [
    compiler, "--project", "tsconfig.json", "--pretty", "false", "--incremental", "false", "--noEmit"
  ], { cwd: directory, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (result.error || ![0, 2].includes(result.status)) {
    console.error(result.stdout, result.stderr);
    throw new Error(label + " compiler did not complete normally: " + result.status);
  }
  const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trimEnd();
  const diagnostics = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.match(/^(.*?)\(\d+,\d+\): error (TS\d+): (.*)$/);
    if (match) {
      const filename = path.isAbsolute(match[1]) ? path.relative(directory, match[1]) : match[1];
      diagnostics.push(filename + ": " + match[2] + ": " + match[3].replaceAll(directory, "<repo>"));
    } else if (/^error TS\d+:/.test(line)) {
      diagnostics.push(line);
    } else if (/^\s/.test(line) && diagnostics.length) {
      diagnostics[diagnostics.length - 1] += "\n" + line.replaceAll(directory, "<repo>");
    } else {
      throw new Error("Unrecognized compiler output: " + line);
    }
  }
  if ((result.status === 0) !== (diagnostics.length === 0)) throw new Error("Inconsistent compiler status: " + label);
  console.log("\n=== " + label + " (tsc exit " + result.status + ", " + diagnostics.length + " diagnostics) ===\n" + output);
  return diagnostics;
}

let added = false;
try {
  // Reuse exactly the installed lockfile dependencies only when dependencies and
  // compiler configuration are unchanged between base and candidate.
  git(["diff", "--exit-code", base, "HEAD", "--", "package.json", "pnpm-lock.yaml", "tsconfig.json", "pnpm-workspace.yaml", ".npmrc", "patches"]);
  git(["worktree", "add", "--detach", checkout, base]);
  added = true;
  fs.symlinkSync(path.join(root, "node_modules"), path.join(checkout, "node_modules"), "dir");
  const previous = run(checkout, "BASE " + base);
  const current = run(root, "CANDIDATE");
  const budget = new Map();
  for (const d of previous) budget.set(d, (budget.get(d) || 0) + 1);
  const regressions = [];
  for (const d of current) {
    const count = budget.get(d) || 0;
    if (count) budget.set(d, count - 1);
    else regressions.push(d);
  }
  console.log("Baseline diagnostics: " + previous.length + "; candidate: " + current.length + "; new: " + regressions.length);
  if (regressions.length) {
    console.error("New TypeScript diagnostics:\n" + regressions.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("No new TypeScript diagnostics. Existing baseline debt remains visible above.");
  }
} finally {
  if (added) git(["worktree", "remove", "--force", checkout]);
  fs.rmSync(temp, { recursive: true, force: true });
}
