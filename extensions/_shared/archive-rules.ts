<value#93f1c9d4>
import * as path from "node:path";
import type { AgentConfigFile } from "./agent-dirs";

/**
 * Archive entry validation rules for pi-sync backups.
 *
 * Shared between the sync extension and tests. Defines:
 *   - which core config files are packed/restored
 *   - which agent-root files are reserved (never enter/leave an archive)
 *   - the conservative shape of a valid archive entry list
 *
 * Import: import { validateArchiveEntries, CORE_CONFIG_FILES, … } from "../_shared/archive-rules"
 */

/** Core agent-dir config files packed under the "Config" toggle. */
export const CORE_CONFIG_FILES = ["models.json", "settings.json", "auth.json", "mcp.json"];

/** Never packed or restored: sync credentials must not enter the archive. */
export const RESERVED_CONFIG_FILES = new Set(["sync_config.json"]);

/** Conservative portable filename for config/<name>.json archive entries. */
export const SAFE_CONFIG_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/;

/**
 * Agent-level config files packed under agent-config/ (toggle backupAgentConfig).
 * `archive` is the path inside the backup; `dest` describes where it restores.
 */
export const AGENT_CONFIG_FILES: ReadonlyArray<{ archive: string; dest: "pi-home" | "agent-dir"; file: string }> = [
  { archive: "agent-config/web-search.json", dest: "pi-home", file: "web-search.json" },
  { archive: "agent-config/agent/AGENTS.md", dest: "agent-dir", file: "AGENTS.md" },
  {
    archive: "agent-config/agent/pi-blackhole/pi-blackhole-config.json",
    dest: "agent-dir",
    file: "pi-blackhole/pi-blackhole-config.json",
  },
  // Legacy layout from the pre-1.4 master branch: mcp.json lived here.
  // New backups pack mcp.json under config/; restore accepts both.
  { archive: "agent-config/agent/mcp.json", dest: "agent-dir", file: "mcp.json" },
];

/** Exact set of allowed agent-config/ entry paths (files + parent dirs). */
const AGENT_CONFIG_ALLOWED = new Set<string>([
  "agent-config",
  "agent-config/agent",
  "agent-config/agent/pi-blackhole",
  ...AGENT_CONFIG_FILES.map((f) => f.archive),
]);

/**
 * Validate normalized archive entries before extraction.
 *
 * Layout contract:
 *   manifest.json                  (optional, exactly at root)
 *   config/<name>.json             (flat; safe portable names; no reserved files)
 *   skills/…  extensions/…          (directories)
 *
 * Rejects absolute paths, `..`, drive letters, nested config paths,
 * reserved config files (sync credentials), and case-colliding config names.
 */
export function validateArchiveEntries(entries: string[]): void {
  if (!entries || entries.length === 0) {
    throw new Error("Backup archive is empty or unreadable");
  }

  // Ignore empty / root-only noise and macOS resource fork metadata (._*)
  const meaningful = entries.filter(
    (e) => e && e !== "." && e !== "./" && !path.basename(e).startsWith("._"),
  );

  if (meaningful.length === 0) {
    throw new Error("Backup archive is empty or unreadable");
  }

  // lowercased name → original name, to reject case-colliding destinations
  const configNames = new Map<string, string>();

  const allowedTopLevel = new Set([
    "manifest.json",
    "config",
    "skills",
    "extensions",
    "tools",
    "workspace",
    "logs",
    "sessions",
    "agent-config",
  ]);

  for (const entry of meaningful) {
    const pathParts = entry.split("/").filter(Boolean);
    if (entry.startsWith("/") || /^[a-zA-Z]:\//.test(entry) || pathParts.includes("..")) {
      throw new Error(`Unsafe archive path rejected: ${entry}`);
    }

    const [topLevel, secondPart] = pathParts;
    if (!topLevel || !allowedTopLevel.has(topLevel)) {
      throw new Error(`Unexpected top-level archive entry rejected: ${entry}`);
    }

    if (topLevel === "manifest.json") {
      if (pathParts.length > 1) {
        throw new Error(`Unexpected archive entry rejected: ${entry}`);
      }
      continue;
    }

    if (topLevel === "agent-config") {
      // Exact whitelist of agent-config paths (files + parent dir entries).
      if (!AGENT_CONFIG_ALLOWED.has(entry)) {
        throw new Error(`Unexpected agent-config entry rejected: ${entry}`);
      }
      continue;
    }

    if (topLevel === "config") {
      if (pathParts.length !== 2) {
        throw new Error(`Nested config path rejected: ${entry}`);
      }
      const fileName = pathParts[1];
      if (RESERVED_CONFIG_FILES.has(fileName)) {
        throw new Error(`Reserved config file rejected: ${entry}`);
      }
      if (!SAFE_CONFIG_NAME_RE.test(fileName)) {
        throw new Error(`Unsafe config file rejected: ${entry}`);
      }
      const lower = fileName.toLowerCase();
      if (configNames.has(lower)) {
        throw new Error(`Case-colliding config filenames rejected: ${configNames.get(lower)} vs ${fileName}`);
      }
      configNames.set(lower, fileName);
      continue;
    }

    // logs, sessions, skills, extensions, tools, workspace — allow any nested path
    // that stays within its top-level directory.
  }
}