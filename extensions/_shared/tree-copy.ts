/**
 * Copy a directory tree into the backup staging area.
 *
 * Symlinks are dereferenced: the archive holds real files, so a restored
 * skills/extensions tree works on a machine where the link target does not
 * exist. The restore side rejects link members outright, so packing must never
 * emit one.
 *
 * macOS Finder junk is skipped: .DS_Store, ._* AppleDouble files, __MACOSX.
 * Everything else is packed, so a hand-installed extension keeps its files.
 *
 * Import: import { copyTreeForArchive } from "../_shared/tree-copy"
 */

import * as fs from "node:fs";
import * as path from "node:path";

export interface CopyTreeResult {
  copied: number;
  /** Human-readable notes for entries that could not be packed. */
  skipped: string[];
}

const EXCLUDED_NAMES = new Set([".DS_Store", "__MACOSX"]);

function isJunkName(name: string): boolean {
  return EXCLUDED_NAMES.has(name) || name.startsWith("._");
}

interface Pending {
  from: string;
  to: string;
  /** Path inside the source tree, for notes. */
  rel: string;
  /** Realpaths of the directories above this entry, for link-cycle detection. */
  ancestors: string[];
}

/**
 * Resolve a symlink target. A dangling link is reported and skipped; any
 * other failure (permissions, I/O) aborts the pack.
 */
function followLink(from: string, rel: string, result: CopyTreeResult): fs.Stats | undefined {
  try {
    return fs.statSync(from);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") {
      result.skipped.push(`${rel} (dangling link)`);
      return undefined;
    }
    throw e;
  }
}

export function copyTreeForArchive(src: string, dest: string): CopyTreeResult {
  const result: CopyTreeResult = { copied: 0, skipped: [] };
  const stack: Pending[] = [{ from: src, to: dest, rel: "", ancestors: [] }];

  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) break;

    // lstat first: only a member that really is a symlink can be dangling.
    // A vanished or unreadable regular file must abort the pack, not be
    // skipped as if it were a broken link.
    const lst = fs.lstatSync(cur.from);
    const st = lst.isSymbolicLink() ? followLink(cur.from, cur.rel, result) : lst;
    if (!st) continue;

    if (st.isDirectory()) {
      const real = fs.realpathSync(cur.from);
      if (cur.ancestors.includes(real)) {
        result.skipped.push(`${cur.rel} (link cycle)`);
        continue;
      }
      fs.mkdirSync(cur.to, { recursive: true });
      const ancestors = [...cur.ancestors, real];
      for (const name of fs.readdirSync(cur.from)) {
        if (isJunkName(name)) continue;
        stack.push({
          from: path.join(cur.from, name),
          to: path.join(cur.to, name),
          rel: cur.rel ? `${cur.rel}/${name}` : name,
          ancestors,
        });
      }
      continue;
    }

    if (st.isFile()) {
      fs.mkdirSync(path.dirname(cur.to), { recursive: true });
      fs.copyFileSync(cur.from, cur.to);
      result.copied++;
      continue;
    }

    result.skipped.push(`${cur.rel} (not a regular file)`);
  }

  return result;
}
