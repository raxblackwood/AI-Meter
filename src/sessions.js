// Lists active and recent Antigravity chats and running Claude Code sessions on this machine.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_AG_DB = join(homedir(), ".gemini", "antigravity", "conversation_summaries.db");
const DEFAULT_CLAUDE_DIR = join(homedir(), ".claude", "sessions");

const defaultIsAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Lists top-level Antigravity conversations ordered by running state then most recently modified.
 * Reads Antigravity's local SQLite summary DB in read-only mode; returns [] if missing or locked.
 */
export function listAntigravitySessions({ dbPath = DEFAULT_AG_DB, limit = 5 } = {}) {
  if (!existsSync(dbPath)) return [];
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare(`
      SELECT conversation_id, title, status, not_fully_idle, last_modified_time
      FROM conversation_summaries
      WHERE parent_conversation_id = '' AND killed = 0
      ORDER BY (status = 'CASCADE_RUN_STATUS_RUNNING' OR not_fully_idle = 1) DESC, last_modified_time DESC
      LIMIT ?
    `).all(limit);
    return rows.map((row) => ({
      id: row.conversation_id,
      title: row.title || "Untitled chat",
      running: row.status === "CASCADE_RUN_STATUS_RUNNING" || Boolean(row.not_fully_idle),
      updatedAt: Date.parse(row.last_modified_time) || null,
      provider: "antigravity",
    }));
  } catch {
    return [];
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors after read.
    }
  }
}

/**
 * Lists live Claude Code sessions whose PID is still running on this machine.
 */
export function listClaudeSessions({ dir = DEFAULT_CLAUDE_DIR, isAlive = defaultIsAlive } = {}) {
  if (!existsSync(dir)) return [];
  const sessions = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  for (const name of entries) {
    if (!name.endsWith(".json")) continue;
    try {
      const s = JSON.parse(readFileSync(join(dir, name), "utf8"));
      if (typeof s?.pid !== "number" || !isAlive(s.pid)) continue;
      const detail = s.cwd ? basename(s.cwd) : null;
      sessions.push({
        id: s.sessionId || String(s.pid),
        title: s.name || detail || "Claude session",
        detail: s.name && detail ? detail : null,
        running: s.status !== "idle",
        pid: s.pid,
        entrypoint: s.entrypoint || null,
        updatedAt: s.updatedAt ?? 0,
        provider: "claude",
      });
    } catch {
      // Skip malformed session file.
    }
  }
  return sessions
    .sort((a, b) => Number(b.running) - Number(a.running) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .map(({ updatedAt: _u, ...rest }) => rest);
}

/** Returns live/recent sessions grouped by provider. */
export function listActiveSessions() {
  return {
    antigravity: listAntigravitySessions(),
    claude: listClaudeSessions(),
  };
}
