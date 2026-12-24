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
  const muse = { ...task, viewer: { source: "local", isOwner: true, delegate: "agent" } };
  const claim = async () => await call("claimMuseNotifications", {}, muse) as {
    items: { target: string; museId: string; attempt: number; text: string }[];
  };
  const report = (attempt: number, ok: boolean) => call("reportNotifyResult", {
    messageId: 1, target: "grails-tim", attempt, ok, error: ok ? "" : "offline",
  }, muse);
  return { db, agent, calls, owner, muse, call, send, report, claim };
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

test("the owner Muse claims the exact @ target once, without a detached task", async () => {
  const { call, owner, claim, calls, report } = office();
  await call("postMessage", { sender: "owner", body: "@grails tim 22" }, owner);
  expect(calls).toHaveLength(0);
  const delivered = (await Promise.all([claim(), claim()])).flatMap((r) => r.items);
  expect(delivered).toHaveLength(1);
  expect(delivered[0]).toMatchObject({
    target: "grails-tim", attempt: 1,
    museId: "muse1rgghvxy9l4r2ew47y2h304tup85r8ec2hsq9mae07ruhjjwzh5mqy9talq",
  });
  expect(delivered[0]?.text).toContain("群聊的消息 #1");
  expect(delivered[0]?.text).not.toContain("22");
  await expect(call("renotify", { messageId: 1 }, owner)).rejects.toThrow();
  expect(await report(1, true)).toEqual({ ok: true });
  expect(await report(1, false)).toEqual({ ok: false });
  expect((await claim()).items).toHaveLength(0);
});

test("no outbox access from a page, connection or detached task", async () => {
  const { call, owner, send, claim } = office();
  await send("grails-tim");
  await expect(call("claimMuseNotifications")).rejects.toThrow();
  await expect(call("claimMuseNotifications", {}, owner)).rejects.toThrow();
  const peer = { ...owner, viewer: { source: "peer", isOwner: false, delegate: "agent" } };
  await expect(call("claimMuseNotifications", {}, peer)).rejects.toThrow();
  const { items } = await claim();
  expect(items).toHaveLength(1);
  expect(items[0]?.text).not.toContain("private text");
  await expect(call("reportNotifyResult", { messageId: 1, target: "grails-tim", ok: true })).rejects.toThrow();
});

test("read marks, unknown mentions and disabled notifications cannot leak into delivery", async () => {
  const { db, call, owner, claim, muse } = office();
  await call("postMessage", { sender: "owner", body: "group" }, owner);
  await call("postMessage", { sender: "owner", body: "@someone" }, owner);
  await call("postMessage", { sender: "owner", body: "@grails tim", notify: false }, owner);
  await call("postMessage", { sender: "doushabao", body: "reply" }, muse);
  await db.insert(schema.seenMarks).values({ nodeId: "grails-tim", convKey: "group", seenAt: new Date() });
  expect((await claim()).items.map((r) => r.target).sort()).toEqual(["grils-tien", "littel-marlene"]);
  expect((await claim()).items).toHaveLength(0);
});

test("the owner schedule retries only confirmed transient failures without page polling", async () => {
  const { db, call, muse, send, report, claim } = office();
  await send("grails-tim");
  const schedule = { ...muse, viewer: { ...muse.viewer, delegate: "schedule" } };
  expect(await call("claimMuseNotifications", {}, schedule)).toMatchObject({ items: [expect.objectContaining({ attempt: 1 })] });
  await report(1, false);
  expect((await claim()).items).toHaveLength(0);
  await db.update(schema.notifications).set({ updatedAt: new Date(Date.now() - 30_000) });
  expect((await claim()).items[0]?.attempt).toBe(2);
  expect(await report(1, true)).toEqual({ ok: false });
  expect(await report(2, true)).toEqual({ ok: true });
});

for (const failureKind of ["no_send_tool", "permission_denied", "unconfirmed"]) {
  test(`${failureKind} prevents automatic resend but allows manual recovery`, async () => {
    const { db, owner, muse, send, call, claim, report } = office();
    await send("grails-tim");
    await claim();
    const error = "已核对账号和会话，".repeat(9) + "本次发送未完成";
    await call("reportNotifyResult", { messageId: 1, target: "grails-tim", attempt: 1, ok: false, error, failureKind }, muse);
    await db.update(schema.notifications).set({ updatedAt: new Date(Date.now() - 310_000) });
    expect(await call("getState", {}, owner)).toMatchObject({
      notifications: [expect.objectContaining({ state: "failed", willRetry: false, error: expect.stringContaining(error) })],
    });
    expect((await claim()).items).toHaveLength(0);
    await call("renotify", { messageId: 1 }, owner);
    expect((await claim()).items[0]?.attempt).toBe(2);
    const rows = () => db.select().from(schema.notifications).all();
    expect(rows()[0]?.error).toContain(error);
    await report(2, true);
    expect(rows()[0]).toMatchObject({ state: "contacted", error: "" });
  });
}

test("retrying a mixed group does not resend to successful or in-flight recipients", async () => {
  const { call, owner, muse, claim, report } = office();
  await call("postMessage", { sender: "owner", body: "group" }, owner);
  expect((await claim()).items).toHaveLength(3);
  await report(1, true);
  await expect(call("renotify", { messageId: 1 }, owner)).rejects.toThrow();
  await call("reportNotifyResult", {
    messageId: 1, target: "grils-tien", attempt: 1, ok: false, failureKind: "no_send_tool",
  }, muse);
  await call("renotify", { messageId: 1 }, owner);
  expect((await claim()).items.map((item) => item.target)).toEqual(["grils-tien"]);
});
