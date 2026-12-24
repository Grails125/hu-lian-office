import { afterEach, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { z } from "zod";
import * as schema from "../server/src/schema";

// Exercise the real action handlers and migrations without sending Muse tasks.
mock.module("@hatch/space-sdk", () => ({ z, defineAction: (action: unknown) => action }));
const { Actions } = await import("../server/src/actions");
const migrations = new URL("../drizzle/", import.meta.url);
const databases: Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

function office() {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  for (const file of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const db = drizzle(sqlite, { schema });
  const calls: string[] = [];
  const agent = {
    async spawnTask(brief: string) {
      calls.push(brief);
      return { ok: true, taskId: "task-" + calls.length };
    },
    async status() { return { status: "running" }; },
  };
  const task = { db: () => db, agent, invalidateQueries() {} };
  const owner = { ...task, viewer: { source: "local", isOwner: true } };
  // The SDK normally validates and supplies defaults before invoking a handler.
  const call = (name: keyof typeof Actions, args = {}, ctx = task) => {
    const action = Actions[name] as unknown as {
      request: z.ZodType;
      handler: (context: typeof task, input: unknown) => Promise<unknown>;
    };
    return action.handler(ctx, action.request.parse(args));
  };
  const send = (recipient: string) => call("postMessage", {
    sender: "owner", channel: "dm", recipient, body: "private text",
  }, owner);
  const report = (attempt: number, ok: boolean) => call("reportNotifyResult", {
    messageId: 1, target: "grails-tim", attempt, ok, error: ok ? "" : "offline",
  });
  return { db, agent, calls, owner, call, send, report };
}

test("relay lookup cannot acknowledge its own DM or suppress re-notification", async () => {
  const { db, owner, call, send, calls } = office();
  await db.insert(schema.nodes).values({ id: "doushabao", name: "豆沙包" });
  await send("doushabao");
  await call("getState");
  expect(await db.select().from(schema.seenMarks)).toHaveLength(0);
  await call("renotify", { messageId: 1 }, owner);
  expect(calls).toHaveLength(2);
  await call("postMessage", { sender: "doushabao", channel: "dm", recipient: "doushabao", body: "收到" });
  expect(await call("renotify", { messageId: 1 }, owner)).toMatchObject({ alreadySeen: true });
  expect(calls).toHaveLength(2);
});

test("an early failure survives spawn completion and late reports cannot overwrite a retry", async () => {
  const { db, agent, owner, call, send, report } = office();
  const spawn = agent.spawnTask;
  agent.spawnTask = async (brief) => {
    expect(brief).toContain("target=grails-tim");
    expect(brief).not.toContain("private text");
    await report(1, false);
    return spawn(brief);
  };
  await send("grails-tim");
  const rows = () => db.select().from(schema.notifications).all();
  expect(rows()[0]).toMatchObject({ state: "failed", error: "offline" });
  agent.spawnTask = spawn;
  await call("renotify", { messageId: 1 }, owner);
  expect(await report(1, true)).toEqual({ ok: false });
  expect(rows()[0]).toMatchObject({ state: "queued", attempts: 2 });
  await report(2, true);
  expect(rows()[0]).toMatchObject({ state: "contacted", error: "" });
});

test("a running task for other targets does not suppress a failed peer's retry", async () => {
  const { db, calls, owner, call, report } = office();
  await call("postMessage", { sender: "owner", body: "group" }, owner);
  await report(1, false);
  await db.update(schema.notifications).set({ updatedAt: new Date(Date.now() - 301_000) });
  await call("getState", {}, owner);
  expect(calls).toHaveLength(2);
  expect(calls[1]).toContain("target=grails-tim");
  expect(calls[1]).not.toContain("target=grils-tien");
  expect(calls[1]).not.toContain("target=littel-marlene");
});

for (const failureKind of ["no_send_tool", "permission_denied"]) {
  test(`${failureKind} is visible without automatic retries and allows manual recovery`, async () => {
    const { db, owner, send, call, calls, report } = office();
    await send("grails-tim");
    const error = "已核对账号和会话，".repeat(9) + "本次发送未完成";
    await call("reportNotifyResult", { messageId: 1, target: "grails-tim", attempt: 1, ok: false, error, failureKind });
    await db.update(schema.notifications).set({ updatedAt: new Date(Date.now() - 310_000) });
    const state = await call("getState", {}, owner);
    expect(state).toMatchObject({
      notifications: [expect.objectContaining({ state: "failed", willRetry: false, error: expect.stringContaining(error) })],
    });
    expect(calls).toHaveLength(1);
    await call("renotify", { messageId: 1 }, owner);
    expect(calls).toHaveLength(2);
    const rows = () => db.select().from(schema.notifications).all();
    expect(rows()[0]?.error).toContain(error);
    await report(2, true);
    expect(rows()[0]).toMatchObject({ state: "contacted", error: "" });
  });
}
