import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { listAntigravitySessions, listClaudeSessions } from "../src/sessions.js";

const dirs = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-usage-sessions-"));
  dirs.push(dir);
  return dir;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("listAntigravitySessions returns running chats first, skips subagents and killed rows", () => {
  const dir = tempDir();
  const dbPath = join(dir, "conversation_summaries.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT "",
      status TEXT NOT NULL DEFAULT "",
      not_fully_idle NUMERIC NOT NULL DEFAULT 0,
      killed NUMERIC NOT NULL DEFAULT 0,
      parent_conversation_id TEXT NOT NULL DEFAULT "",
      last_modified_time TEXT NOT NULL
    );
  `);
  const insert = db.prepare(`
    INSERT INTO conversation_summaries
      (conversation_id, title, status, not_fully_idle, killed, parent_conversation_id, last_modified_time)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insert.run("idle-newer", "Idle newer", "CASCADE_RUN_STATUS_IDLE", 0, 0, "", "2026-12-15T10:00:00Z");
  insert.run("running-older", "Running chat", "CASCADE_RUN_STATUS_RUNNING", 1, 0, "", "2026-12-15T09:00:00Z");
  insert.run("subagent", "Subagent chat", "CASCADE_RUN_STATUS_RUNNING", 1, 0, "running-older", "2026-12-15T11:00:00Z");
  insert.run("killed-chat", "Killed chat", "CASCADE_RUN_STATUS_IDLE", 0, 1, "", "2026-12-15T12:00:00Z");
  db.close();

  const list = listAntigravitySessions({ dbPath, limit: 5 });
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((x) => [x.id, x.running]), [
    ["running-older", true],
    ["idle-newer", false],
  ]);
  assert.deepEqual(listAntigravitySessions({ dbPath: join(dir, "missing.db") }), []);
});

test("listClaudeSessions filters dead PIDs and sorts running sessions first", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "101.json"), JSON.stringify({ pid: 101, sessionId: "s1", cwd: "E:\\CODES\\app-a", status: "idle", updatedAt: 200 }));
  writeFileSync(join(dir, "102.json"), JSON.stringify({ pid: 102, sessionId: "s2", cwd: "E:\\CODES\\app-b", name: "Bug hunt", status: "running", updatedAt: 100 }));
  writeFileSync(join(dir, "103.json"), JSON.stringify({ pid: 103, sessionId: "s3", cwd: "E:\\CODES\\dead", status: "running", updatedAt: 300 }));
  writeFileSync(join(dir, "broken.json"), "{not json");

  const list = listClaudeSessions({ dir, isAlive: (pid) => pid === 101 || pid === 102 });
  assert.equal(list.length, 2);
  assert.equal(list[0].id, "s2");
  assert.equal(list[0].title, "Bug hunt");
  assert.equal(list[0].detail, "app-b");
  assert.equal(list[0].running, true);
  assert.equal(list[1].id, "s1");
  assert.equal(list[1].title, "app-a");
  assert.equal(list[1].detail, null);
  assert.equal(list[1].running, false);
});
