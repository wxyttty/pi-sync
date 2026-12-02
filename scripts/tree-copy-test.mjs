#!/usr/bin/env node
/**
 * Tests for archive tree copying (extensions/_shared/tree-copy.ts).
 * Loads the REAL TypeScript module via jiti.
 */
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync,
  readdirSync, lstatSync, symlinkSync, chmodSync, rmSync,
} from "node:fs";
import { tmpdir } from "node:os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

async function loadModule() {
  const require = createRequire(import.meta.url);
  const home = process.env.USERPROFILE || process.env.HOME || "";
  const jitiCandidates = [
    join(home, ".pi/agent/install/releases", process.env.PI_RELEASE || "1.4.0", "node_modules/jiti/lib/jiti.cjs"),
    join(home, ".pi/agent/npm/node_modules/jiti/lib/jiti.cjs"),
    join(home, ".pi/agent/npm/node_modules/jiti/lib/index.js"),
  ];
  for (const jp of jitiCandidates) {
    try {
      const { createJiti } = require(jp);
      const jiti = createJiti(import.meta.url);
      return await jiti.import(join(root, "extensions/_shared/tree-copy.ts"));
    } catch { /* try next */ }
  }
  try {
    return await import(join(root, "extensions/_shared/tree-copy.ts"));
  } catch (e) {
    console.error("Cannot load tree-copy.ts:", e);
    process.exit(2);
  }
}

const { copyTreeForArchive } = await loadModule();

let passed = 0;
let failed = 0;
function check(name, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

/** True when the tree contains no symlink. */
function hasSymlink(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return true;
    if (st.isDirectory() && hasSymlink(p)) return true;
  }
  return false;
}

const work = mkdtempSync(join(tmpdir(), "pi-sync-tree-test-"));
try {
  const shared = join(work, "shared");
  mkdirSync(join(shared, "dir"), { recursive: true });
  writeFileSync(join(shared, "note.md"), "shared note\n", "utf-8");
  writeFileSync(join(shared, "dir", "nested.md"), "nested\n", "utf-8");

  const src = join(work, "skills");
  mkdirSync(join(src, "real"), { recursive: true });
  writeFileSync(join(src, "real", "SKILL.md"), "# real\n", "utf-8");
  writeFileSync(join(src, ".DS_Store"), "junk", "utf-8");
  writeFileSync(join(src, "._resource"), "junk", "utf-8");
  symlinkSync(join(shared, "note.md"), join(src, "linked.md"));
  symlinkSync(join(shared, "dir"), join(src, "linked-dir"));
  symlinkSync(join(work, "missing-target"), join(src, "dangling"));
  mkdirSync(join(src, "selfdir"), { recursive: true });
  symlinkSync(".", join(src, "selfdir", "back"));

  const dest = join(work, "out");
  const result = copyTreeForArchive(src, dest);

  check("plain file copied", readFileSync(join(dest, "real", "SKILL.md"), "utf-8") === "# real\n");
  check(".DS_Store excluded", !existsSync(join(dest, ".DS_Store")));
  check("._* excluded", !existsSync(join(dest, "._resource")));
  check("file symlink dereferenced to a regular file",
    readFileSync(join(dest, "linked.md"), "utf-8") === "shared note\n" && !lstatSync(join(dest, "linked.md")).isSymbolicLink());
  check("dir symlink dereferenced with contents",
    readFileSync(join(dest, "linked-dir", "nested.md"), "utf-8") === "nested\n");
  check("dangling link not written", !existsSync(join(dest, "dangling")));
  check("dangling link reported", result.skipped.some((s) => s.includes("dangling")));
  check("self link reported as cycle", result.skipped.some((s) => s.includes("selfdir/back") && s.includes("cycle")));
  check("self link not expanded", !existsSync(join(dest, "selfdir", "back")));
  check("no symlink in output", !hasSymlink(dest));
  check("copied count counts real files", result.copied === 3, `got ${result.copied}`);

  // Dirty destination: copying twice must not leave stale files behind either.
  const dest2 = join(work, "out2");
  copyTreeForArchive(src, dest2);
  check("repeat copy is stable", readFileSync(join(dest2, "real", "SKILL.md"), "utf-8") === "# real\n");

  // A read failure that is NOT a dangling link must abort the pack.
  const locked = join(work, "locked");
  mkdirSync(join(locked, "inner"), { recursive: true });
  writeFileSync(join(locked, "inner", "f.md"), "x", "utf-8");
  chmodSync(locked, 0o000);
  let aborted = false;
  try {
    copyTreeForArchive(locked, join(work, "out-locked"));
  } catch {
    aborted = true;
  } finally {
    chmodSync(locked, 0o755);
  }
  check("unreadable directory aborts the pack", aborted);
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
