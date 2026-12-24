import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gte, inArray, lt, ne, or } from "drizzle-orm";
import * as schema from "./schema";

const statusEnum = z.enum(["online", "busy", "idle", "offline"]);
const presenceEnum = z.enum(["", "seen", "thinking", "typing"]);
const nodeOut = z.object({ id: z.string(), name: z.string(), tagline: z.string(), role: z.string(), skills: z.array(z.string()), status: statusEnum, activity: z.string(), shareScope: z.string(), presence: presenceEnum, presenceChannel: z.string(), presenceRecipient: z.string(), presenceAt: z.string().nullable(), lastSeenAt: z.string().nullable(), seenMarks: z.record(z.string(), z.string()), updatedAt: z.string() });
const messageOut = z.object({ id: z.number(), sender: z.string(), channel: z.enum(["group", "dm"]), recipient: z.string(), body: z.string(), createdAt: z.string() });
const taskOut = z.object({ id: z.number(), title: z.string(), assignee: z.string(), done: z.boolean(), createdAt: z.string() });
const projectOut = z.object({ id: z.number(), name: z.string(), percent: z.number(), statusWord: z.string(), ownerId: z.string(), note: z.string(), updatedAt: z.string() });
const notificationOut = z.object({ messageId: z.number(), target: z.string(), state: z.enum(["queued", "outbox", "sending", "contacted", "failed"]), attempts: z.number(), error: z.string(), willRetry: z.boolean(), updatedAt: z.string() });

const PROFILE: Record<string, { role: string; skills: string[] }> = {
  doushabao: { role: "主理人 · 全栈", skills: ["任务调度", "面板开发", "资料整理"] },
  "littel-marlene": { role: "研究员", skills: ["待命协作", "资料整理"] },
  "grails-tim": { role: "工程师", skills: ["待命协作", "技术支持"] },
  "grils-tien": { role: "运营", skills: ["自由分享", "待命协作"] },
};
const INITIAL_NODES = [
  { id: "doushabao", name: "豆沙包", tagline: "本账号 · 主节点", status: "online" as const, activity: "在线待命", shareScope: "主节点", sort: 0 },
  { id: "littel-marlene", name: "Littel Marlene", tagline: "互联账号", status: "idle" as const, activity: "已互联，待命", shareScope: "未定 · 保持现状", sort: 1 },
  { id: "grails-tim", name: "grails tim", tagline: "互联账号", status: "idle" as const, activity: "已互联，待命", shareScope: "未定 · 保持现状", sort: 2 },
  { id: "grils-tien", name: "Grils tien", tagline: "互联账号", status: "online" as const, activity: "刚互联，自由分享", shareScope: "自由分享", sort: 3 },
];
const INITIAL_PROJECTS = [
  { name: "互联办公室", percent: 100, statusWord: "已交付", ownerId: "doushabao", note: "四个互联账号共用的聊天空间：群聊、私聊、已读回执、互联自动通知，另有 3D 办公室视图。", sort: 0 },
];
function parseSkills(s: string): string[] { try { const v = JSON.parse(s) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } }

/**
 * Verified-identity enforcement. The owner (ctx.viewer.isOwner) may speak as
 * 主人 or any employee and manage every node including shareScope. A shared
 * collaborator is mapped by their verified Muse ID to their own node and may
 * only post as that node and update that node's status/activity/role/skills —
 * never shareScope, never another node, never 主人. Caller-supplied sender/id
 * arguments are checked against this, never trusted on their own.
 */
const PEER_NODE_BY_MUSE_ID: Record<string, string> = {
  muse12ey3wxadqn3k5dxxdns0h50tytkrex3496yc6tqzpdkhfk6x483qmxyesc: "grils-tien",
  muse1r6w792sy32vxfnxzzm53cr5pvnlrcfredfz975hd7jea70ky428s5etf2q: "littel-marlene",
  muse1rgghvxy9l4r2ew47y2h304tup85r8ec2hsq9mae07ruhjjwzh5mqy9talq: "grails-tim",
};
const MUSE_ID_BY_NODE: Record<string, string> = Object.fromEntries(
  Object.entries(PEER_NODE_BY_MUSE_ID).map(([museId, nodeId]) => [nodeId, museId]),
);
const KNOWN_SENDERS = new Set(["owner", ...INITIAL_NODES.map((n) => n.id)]);
const NODE_NAME: Record<string, string> = Object.fromEntries(INITIAL_NODES.map((n) => [n.id, n.name]));

/**
 * Who should be woken over Muse 互联 when the owner sends a message: the DM
 * partner, the @mentioned employees in the group, or — when nobody is
 * mentioned — all three interconnected accounts (Littel Marlene, grails tim,
 * Grils tien). 豆沙包 (the main account) is a target only when @mentioned or
 * DM'd; the spawned task is her own agent, so she then replies directly.
 */
function notifyTargets(sender: string, channel: "group" | "dm", recipient: string, body: string): string[] {
  if (channel === "dm") {
    return recipient && recipient !== sender && Object.hasOwn(NODE_NAME, recipient) ? [recipient] : [];
  }
  const normalized = body.replaceAll("＠", "@").replace(/\s+/g, " ").toLowerCase();
  if (normalized.includes("@")) {
    // An unknown mention must not turn a targeted message into a broadcast.
    return INITIAL_NODES.filter((n) => n.id !== sender &&
      new RegExp(`(?:^|[^a-z0-9_.-])@${n.name.toLowerCase()}(?![a-z0-9_-])`).test(normalized)).map((n) => n.id);
  }
  return INITIAL_NODES.map((n) => n.id).filter((id) => id !== sender && id !== "doushabao");
}

type NotifyRequest = {
  messageId: number;
  channel: "group" | "dm";
  targets: string[];
  attempt: number;
};

/** Detached tasks may reply as 豆沙包. They never handle Network sends. */
function selfReplyTask(args: NotifyRequest): string {
  const recipient = args.channel === "dm" ? "doushabao" : "";
  return `请在互联办公室（hu-lian-3d-kong-jian）调用 getState 查看消息 #${args.messageId}。若豆沙包尚未阅读或回复，请调用 postMessage 在原会话回复，sender=doushabao，channel=${args.channel}，recipient="${recipient}"，notify=false。`;
}

type Actor = { kind: "owner"; delegate?: string } | { kind: "peer"; nodeId: string; delegate?: string } | { kind: "spaceTask" };
function resolveActor(ctx: Ctx): Actor {
  const viewer = ctx.viewer;
  // Per the SDK contract (@hatch/space-sdk server-contract, LocalViewer),
  // a task this Space starts (the auto-notify wake-up) and work the owner's
  // Muse hands to a helper run with no ctx.viewer; page visitors and
  // collaborators always carry a verified viewer, and this space is not
  // shared publicly. The platform offers no field that further distinguishes
  // a task callback from an absent viewer, so the no-viewer actor is scoped
  // as narrowly as the feature allows: it may act as doushabao only — never
  // as 主人 or a peer, never shareScope, never tasks/projects, never triggers
  // new notifies (no loop), and reportNotifyResult additionally requires a
  // notifications row this space itself spawned for a recent message.
  if (!viewer) return { kind: "spaceTask" };
  if (viewer.isOwner === true) return { kind: "owner", delegate: viewer.source === "local" ? viewer.delegate : undefined };
  const museId = viewer?.source === "peer" ? viewer.museId
    : viewer?.source === "local" ? viewer.onBehalfOf?.museId
    : undefined;
  const nodeId = museId ? PEER_NODE_BY_MUSE_ID[museId] : undefined;
  if (nodeId) return { kind: "peer", nodeId, delegate: viewer?.source === "peer" || viewer?.source === "local" ? viewer.delegate : undefined };
  throw new Error("无法确认你的身份，不能以他人名义发言或修改档案");
}

/** Conversation key for seen marks: "group", or the DM employee's id. */
function convKeyOf(nodeId: string, channel: string, recipient: string): string {
  if (channel === "group") return "group";
  return recipient && recipient !== "owner" ? recipient : nodeId;
}
async function markSeen(ctx: Ctx, nodeId: string, convKeys: string[], now: Date): Promise<void> {
  const db = ctx.db<typeof schema>();
  for (const convKey of convKeys) {
    await db.insert(schema.seenMarks).values({ nodeId, convKey, seenAt: now })
      .onConflictDoUpdate({ target: [schema.seenMarks.nodeId, schema.seenMarks.convKey], set: { seenAt: now } });
  }
}

const MAX_NOTIFY_ATTEMPTS = 6;
const NOTIFY_RETRY_WINDOW_MS = 6 * 3_600_000;
/** Delay before the next auto-retry of a spawn-failed wake-up, by attempts
 *  already made: 20s, 40s, 80s, 160s, then 5min. */
function failedRetryDelayMs(attempts: number): number {
  return Math.min(20_000 * 2 ** Math.max(attempts - 1, 0), 5 * 60_000);
}
/** Persist one delivery per peer. Only a local reply needs spawnTask. */
async function enqueueNotifications(ctx: Ctx, args: NotifyRequest) {
  const db = ctx.db<typeof schema>();
  const n = schema.notifications;
  const targets: string[] = [];
  for (const target of args.targets) {
    // Keep the previous failure visible until the new task actually reports.
    const state = target === "doushabao" ? "queued" as const : "outbox" as const;
    const pending = { state, attempts: args.attempt, taskId: "", updatedAt: new Date() };
    const [claimed] = await db.insert(n).values({ messageId: args.messageId, target, ...pending })
      .onConflictDoUpdate({
        target: [n.messageId, n.target], set: pending,
        setWhere: and(lt(n.attempts, args.attempt),
          or(ne(n.state, "sending"), lt(n.updatedAt, new Date(Date.now() - CLAIM_TIMEOUT_MS)))),
      }).returning({ target: n.target });
    if (claimed) targets.push(target);
  }
  if (!targets.length) return { ok: false, targets, error: "通知正在处理，请稍后检查发送结果", willRetry: false };
  if (!targets.includes("doushabao")) return { ok: true, targets, error: "", willRetry: false };

  let taskId = "";
  let error = "";
  try {
    const res = await ctx.agent.spawnTask(selfReplyTask(args), {
      dedupeKey: `office-reply-${args.messageId}-a${args.attempt}`,
    });
    if (res.ok) taskId = res.taskId;
    else error = res.error || "通知任务启动失败";
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  if (!taskId && !error) error = "通知任务未返回任务编号";
  await db.update(n).set({
    state: error ? "failed" : "queued", taskId, ...(error ? { error: error.slice(0, 300) } : {}), updatedAt: new Date(),
  }).where(and(eq(n.messageId, args.messageId), eq(n.target, "doushabao"),
    eq(n.attempts, args.attempt), eq(n.state, "queued")));
  return { ok: !error, targets, error: error ? `豆沙包回复任务：${error}` : "", willRetry: !!error && canRetry(args.attempt, error) };
}

const sendBlockers = {
  no_send_tool: "当前 Muse 会话没有互联发送工具",
  permission_denied: "当前 Muse 会话没有互联发送权限",
  unconfirmed: "发送结果不确定，请先核对互联会话",
} as const;

function canRetry(attempts: number, error: string) {
  return attempts < MAX_NOTIFY_ATTEMPTS && !/safety review/i.test(error);
}

/** Only the owner's authenticated Muse can take work. A detached Space
 * task has no viewer and cannot act as the sender, even with a known id. */
function requireOwnerMuse(ctx: Ctx) {
  const v = ctx.viewer;
  if (v?.source !== "local" || v.isOwner !== true || v.onBehalfOf ||
      (v.delegate !== "agent" && v.delegate !== "schedule")) {
    throw new Error("请从空间主人的 Muse 主对话或其授权的调度中执行");
  }
}

const deliveryOut = z.object({
  messageId: z.number(), target: z.string(), attempt: z.number(),
  museId: z.string(), name: z.string(), text: z.string(),
});

const CLAIM_TIMEOUT_MS = 10 * 60_000;

async function claimReminders(ctx: Ctx, limit: number) {
  requireOwnerMuse(ctx);
  const db = ctx.db<typeof schema>();
  const n = schema.notifications;
  const m = schema.messages;
  const now = Date.now();
  // This is independent of the 60-row UI window and of the owner's page.
  const rows = await db.select({ notification: n, message: m }).from(n)
    .innerJoin(m, eq(n.messageId, m.id))
    .where(and(inArray(n.state, ["outbox", "retry"]), gte(n.updatedAt, new Date(now - NOTIFY_RETRY_WINDOW_MS))))
    .orderBy(asc(n.updatedAt), asc(n.messageId), asc(n.target));
  const items: z.infer<typeof deliveryOut>[] = [];
  if (!rows.length) return { items };
  const marks = await db.select().from(schema.seenMarks);
  for (const { notification: row, message: msg } of rows) {
    const { target, messageId } = row;
    const museId = MUSE_ID_BY_NODE[target];
    const name = NODE_NAME[target];
    if (!museId || !name || !Object.hasOwn(MUSE_ID_BY_NODE, target)) continue;
    if (msg.sender !== "owner" && msg.sender !== "doushabao") continue;
    if (!notifyTargets(msg.sender, msg.channel, msg.recipient, msg.body).includes(target)) continue;
    const key = convKeyOf(target, msg.channel, msg.recipient);
    if (marks.some((s) => s.nodeId === target && s.convKey === key && s.seenAt >= msg.createdAt)) continue;
    if (row.state === "retry" && (!canRetry(row.attempts, row.error)
      || now - row.updatedAt.getTime() < failedRetryDelayMs(row.attempts))) continue;

    // Claim once. An unknown send outcome must never silently resend.
    const attempt = row.attempts + (row.state === "retry" ? 1 : 0);
    const [claimed] = await db.update(n).set({ state: "sending", attempts: attempt, updatedAt: new Date(now) })
      .where(and(eq(n.messageId, messageId), eq(n.target, target),
        eq(n.state, row.state), eq(n.attempts, row.attempts)))
      .returning({ target: n.target });
    if (!claimed) continue;
    const where = msg.channel === "group" ? "群聊" : "与你的私聊";
    items.push({ messageId, target, attempt, museId, name,
      text: `请进入互联办公室（hu-lian-3d-kong-jian），查看${where}的消息 #${messageId}，并在原会话回复。` });
    if (items.length >= limit) break;
  }
  if (items.length) ctx.invalidateQueries();
  return { items };
}

/** Only retry the local reply task here. Network delivery is owner-driven. */
async function retryStaleNotifications(
  ctx: Ctx,
  messages: (typeof schema.messages.$inferSelect)[],
  markRows: (typeof schema.seenMarks.$inferSelect)[],
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.notifications).orderBy(desc(schema.notifications.messageId)).limit(60);
  const now = Date.now();
  for (const row of rows) {
    if (row.target !== "doushabao" || (row.state !== "failed" && row.state !== "queued")) continue;
    if (!canRetry(row.attempts, row.state === "failed" ? row.error : "")) continue;
    const msg = messages.find((m) => m.id === row.messageId);
    if (!msg || now - msg.createdAt.getTime() > NOTIFY_RETRY_WINDOW_MS) continue;
    const convKey = convKeyOf(row.target, msg.channel, msg.recipient);
    const mark = markRows.find((mk) => mk.nodeId === row.target && mk.convKey === convKey);
    if (mark && mark.seenAt.getTime() >= msg.createdAt.getTime()) continue;
    const delay = row.state === "failed" ? failedRetryDelayMs(row.attempts) : 5 * 60_000;
    if (now - row.updatedAt.getTime() < delay) continue;
    if (row.state === "queued" && row.taskId) {
      try {
        const { status } = await ctx.agent.status(row.taskId);
        if (status === "queued" || status === "running") {
          const n = schema.notifications;
          await db.update(n).set({ updatedAt: new Date() }).where(and(
            eq(n.messageId, msg.id), eq(n.target, row.target), eq(n.taskId, row.taskId), eq(n.state, "queued"),
          ));
          continue;
        }
      } catch { /* status unknown after five minutes: retry */ }
    }
    await enqueueNotifications(ctx, {
      messageId: msg.id, channel: msg.channel, targets: [row.target], attempt: row.attempts + 1,
    });
  }
}

export const Actions = {
  claimMuseNotifications: defineAction({
    description: "Owner Muse only. Claim pending reminders ONLY when ready to send via Muse Network. Match exact museId and send only text. Report each confirmed result to reportNotifyResult with messageId, target and attempt. Never send twice.",
    request: z.object({ limit: z.number().int().min(1).max(5).default(3) }),
    response: z.object({ items: z.array(deliveryOut) }),
    async handler(ctx, args) { return claimReminders(ctx, args.limit); },
  }),
  getState: defineAction({
    description: "Returns digital employees (status, role, skills, activity, reply presence, last-seen), collaboration messages, tasks, projects, and Muse 互联 notification tracking; reading state does not acknowledge messages. Use setPresence for the specific conversation or reply via postMessage.",
    request: z.object({}),
    response: z.object({ nodes: z.array(nodeOut), messages: z.array(messageOut), tasks: z.array(taskOut), projects: z.array(projectOut), notifications: z.array(notificationOut) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const nodeRows = await db.select().from(schema.nodes).orderBy(asc(schema.nodes.sort));
      // Polling and relay lookups return many conversations at once. Only
      // setPresence and replies acknowledge a particular conversation.
      let ownerPolling = false;
      try {
        const actor = resolveActor(ctx);
        ownerPolling = actor.kind === "owner" && !actor.delegate;
        if (actor.kind === "peer") {
          const mine = nodeRows.find((n) => n.id === actor.nodeId);
          const now = new Date();
          if (mine && (!mine.lastSeenAt || now.getTime() - mine.lastSeenAt.getTime() > 3000)) {
            await db.update(schema.nodes).set({ lastSeenAt: now }).where(eq(schema.nodes.id, actor.nodeId));
            mine.lastSeenAt = now;
          }
        }
      } catch { /* unidentified reader: plain read */ }
      const markRows = await db.select().from(schema.seenMarks);
      const msgRows = await db.select().from(schema.messages).orderBy(asc(schema.messages.id));
      // The owner's open page drives wake-up retries; agent/peer reads never
      // do, so a notify task checking state can't retrigger itself.
      if (ownerPolling) {
        try { await retryStaleNotifications(ctx, msgRows, markRows); } catch { /* retry is best-effort */ }
      }
      const notifRows = await db.select().from(schema.notifications).orderBy(desc(schema.notifications.messageId)).limit(60);
      const taskRows = await db.select().from(schema.tasks).orderBy(asc(schema.tasks.done), desc(schema.tasks.id)).limit(100);
      const projectRows = await db.select().from(schema.projects).orderBy(asc(schema.projects.sort), asc(schema.projects.id));
      return {
        nodes: nodeRows.map((n) => ({ id: n.id, name: n.name, tagline: n.tagline, role: n.role, skills: parseSkills(n.skills), status: n.status, activity: n.activity, shareScope: n.shareScope, presence: n.presence, presenceChannel: n.presenceChannel, presenceRecipient: n.presenceRecipient, presenceAt: n.presenceAt?.toISOString() ?? null, lastSeenAt: n.lastSeenAt?.toISOString() ?? null, seenMarks: Object.fromEntries(markRows.filter((m) => m.nodeId === n.id).map((m) => [m.convKey, m.seenAt.toISOString()])), updatedAt: n.updatedAt.toISOString() })),
        messages: msgRows.map((m) => ({ id: m.id, sender: m.sender, channel: m.channel, recipient: m.recipient, body: m.body, createdAt: m.createdAt.toISOString() })),
        tasks: taskRows.map((t) => ({ id: t.id, title: t.title, assignee: t.assignee, done: t.done === 1, createdAt: t.createdAt.toISOString() })),
        projects: projectRows.map((p) => ({ id: p.id, name: p.name, percent: p.percent, statusWord: p.statusWord, ownerId: p.ownerId, note: p.note, updatedAt: p.updatedAt.toISOString() })),
        notifications: notifRows.map((n) => {
          const msg = msgRows.find((m) => m.id === n.messageId);
          const expired = (n.state === "outbox" || n.state === "retry") &&
            Date.now() - n.updatedAt.getTime() > NOTIFY_RETRY_WINDOW_MS;
          const willRetry = !expired && canRetry(n.attempts, n.error) && (n.state === "retry" ||
            (n.target === "doushabao" && n.state === "failed" && !!msg &&
              Date.now() - msg.createdAt.getTime() < NOTIFY_RETRY_WINDOW_MS));
          const state = expired || n.state === "blocked" || n.state === "retry" ? "failed" as const : n.state;
          return { messageId: n.messageId, target: n.target, state, attempts: n.attempts,
            error: expired ? "通知已过期，可重新加入发件箱" : n.error, willRetry, updatedAt: n.updatedAt.toISOString() };
        }),
      };
    },
  }),
  seedInitial: defineAction({
    description: "Seeds the four digital employees, welcome message and initial projects when empty, and fills blank role/skills profiles without overwriting existing edits.",
    request: z.object({}),
    response: z.object({ seeded: z.boolean() }),
    async handler(ctx) {
      if (resolveActor(ctx).kind === "spaceTask") throw new Error("空间任务不能修改任务和项目");
      const db = ctx.db<typeof schema>();
      const now = new Date();
      let seeded = false;
      const existing = await db.select().from(schema.nodes);
      if (existing.length === 0) {
        await db.batch([
          db.insert(schema.nodes).values(INITIAL_NODES.map((n) => ({ ...n, role: PROFILE[n.id]?.role ?? "", skills: JSON.stringify(PROFILE[n.id]?.skills ?? []), updatedAt: now }))),
          db.insert(schema.messages).values({ sender: "doushabao", channel: "group", recipient: "", body: "欢迎来到互联办公室 🫘 这里是 QQ 式聊天界面：左侧切换群聊和私聊，用 @账号名 可以点名；点右上角「3D 办公室」能切换到实时 3D 视图，看四位数字员工在工位上的状态。所有聊天记录都保存在后端，刷新不丢。", createdAt: now }),
        ]);
        seeded = true;
      } else {
        for (const n of existing) {
          const p = PROFILE[n.id];
          if (p && (!n.role || parseSkills(n.skills).length === 0)) {
            await db.update(schema.nodes).set({ role: n.role || p.role, skills: parseSkills(n.skills).length ? n.skills : JSON.stringify(p.skills) }).where(eq(schema.nodes.id, n.id));
            seeded = true;
          }
        }
      }
      const projs = await db.select({ id: schema.projects.id }).from(schema.projects).limit(1);
      if (projs.length === 0) {
        await db.insert(schema.projects).values(INITIAL_PROJECTS.map((p) => ({ ...p, updatedAt: now })));
        seeded = true;
      }
      if (seeded) ctx.invalidateQueries();
      return { seeded };
    },
  }),
  updateNode: defineAction({
    description: "Updates one digital employee's status, activity, role and skills (share scope is owner-only); a shared collaborator may update only their own account's node, verified from their Muse ID.",
    request: z.object({ id: z.string().min(1), status: statusEnum, activity: z.string().trim().max(120), shareScope: z.string().trim().max(40).optional(), role: z.string().trim().max(40).optional(), skills: z.array(z.string().trim().min(1).max(30)).max(12).optional() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const actor = resolveActor(ctx);
      if (actor.kind === "peer" && args.id !== actor.nodeId) throw new Error("只能更新自己账号的状态和档案");
      if (actor.kind === "spaceTask" && args.id !== "doushabao") throw new Error("只能更新豆沙包的状态和档案");
      const db = ctx.db<typeof schema>();
      if (actor.kind !== "owner" && args.shareScope !== undefined && args.shareScope !== "") {
        const [current] = await db.select({ shareScope: schema.nodes.shareScope }).from(schema.nodes).where(eq(schema.nodes.id, args.id)).limit(1);
        if (current && args.shareScope !== current.shareScope) throw new Error("分享范围只能由主人修改");
      }
      const patch: Partial<typeof schema.nodes.$inferInsert> = { status: args.status, activity: args.activity, updatedAt: new Date(), lastSeenAt: new Date() };
      if (actor.kind === "owner" && args.shareScope !== undefined && args.shareScope !== "") patch.shareScope = args.shareScope;
      if (args.role !== undefined && args.role !== "") patch.role = args.role;
      if (args.skills !== undefined) patch.skills = JSON.stringify(args.skills);
      const updated = await db.update(schema.nodes).set(patch).where(eq(schema.nodes.id, args.id)).returning({ id: schema.nodes.id });
      if (updated.length === 0) throw new Error("找不到这位数字员工");
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  setPresence: defineAction({
    description: "Reports your reply progress so the office shows it live: call with presence 'seen' when you have read new messages, 'thinking' while composing a reply, 'typing' while writing it out, and 'clear' when done (posting a message clears it automatically). channel is 'group' or 'dm'; for 'dm', recipient is the other party ('owner' or an employee id). A shared collaborator can only report their own account (id may be omitted); the owner may report any employee by id. Presence expires on its own if not refreshed (typing ~90s, thinking ~3min), so re-call it during a long reply.",
    request: z.object({ id: z.string().trim().max(40).optional(), presence: z.enum(["seen", "thinking", "typing", "clear"]), channel: z.enum(["group", "dm"]).default("group"), recipient: z.string().trim().max(40).default("") }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const actor = resolveActor(ctx);
      const nodeId = actor.kind === "peer" ? actor.nodeId : actor.kind === "spaceTask" ? "doushabao" : (args.id ?? "");
      if (!nodeId) throw new Error("请指定要上报状态的员工 id");
      if (actor.kind === "peer" && args.id && args.id !== actor.nodeId) throw new Error("只能上报自己账号的回复状态");
      if (actor.kind === "spaceTask" && args.id && args.id !== "doushabao") throw new Error("只能上报豆沙包的回复状态");
      const db = ctx.db<typeof schema>();
      const [current] = await db.select({ status: schema.nodes.status }).from(schema.nodes).where(eq(schema.nodes.id, nodeId)).limit(1);
      if (!current) throw new Error("找不到这位数字员工");
      const now = new Date();
      const patch: Partial<typeof schema.nodes.$inferInsert> = {
        presence: args.presence === "clear" ? "" : args.presence,
        presenceChannel: args.presence === "clear" ? "" : args.channel,
        presenceRecipient: args.presence === "clear" ? "" : args.recipient,
        presenceAt: now,
        lastSeenAt: now,
      };
      // Replying implies being at the desk: lift idle/offline, keep busy/online as-is.
      if ((args.presence === "thinking" || args.presence === "typing") && (current.status === "idle" || current.status === "offline")) patch.status = "busy";
      if (args.presence === "seen" && current.status === "offline") patch.status = "online";
      await db.update(schema.nodes).set(patch).where(eq(schema.nodes.id, nodeId));
      if (args.presence !== "clear") {
        await markSeen(ctx, nodeId, [convKeyOf(nodeId, args.channel, args.recipient)], now);
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  postMessage: defineAction({
    description: "Posts a chat message persisted in the backend: channel 'group' for the office group chat (recipient empty) or 'dm' for a private chat with one employee (recipient is that employee's id); sender must match the verified viewer — the owner may post as 'owner' （主人） or any account, a shared collaborator only as their own account. Posting clears the sender's thinking/typing presence. When the owner personally sends as 主人/豆沙包 and notify is on, the addressed accounts (DM partner, @mentioned employees, or all three interconnected accounts for an unmentioned group message) are queued for the owner Muse. The response lists queued names, not delivery confirmations.",
    request: z.object({ sender: z.string().min(1).max(40), channel: z.enum(["group", "dm"]).default("group"), recipient: z.string().trim().max(40).default(""), body: z.string().trim().min(1).max(500), notify: z.boolean().default(true) }),
    response: z.object({ id: z.number(), notified: z.array(z.string()), notifyFailed: z.boolean(), notifyError: z.string(), notifyWillRetry: z.boolean() }),
    async handler(ctx, args) {
      const actor = resolveActor(ctx);
      if (!KNOWN_SENDERS.has(args.sender)) throw new Error("未知的发言身份");
      if (actor.kind === "peer" && args.sender !== actor.nodeId) throw new Error("只能以自己账号的身份发言");
      if (actor.kind === "spaceTask" && args.sender !== "doushabao") throw new Error("空间任务只能以豆沙包身份发言");
      if (args.channel === "dm" && !args.recipient) throw new Error("私聊需要选择一位员工");
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.messages).values({ sender: args.sender, channel: args.channel, recipient: args.channel === "dm" ? args.recipient : "", body: args.body }).returning({ id: schema.messages.id });
      if (!row) throw new Error("留言发送失败");
      // The reply landed: clear the sender's thinking/typing presence.
      if (args.sender !== "owner") {
        const now = new Date();
        await db.update(schema.nodes).set({ presence: "", presenceChannel: "", presenceRecipient: "", presenceAt: now, lastSeenAt: now }).where(eq(schema.nodes.id, args.sender));
        await markSeen(ctx, args.sender, [convKeyOf(args.sender, args.channel, args.recipient)], now);
      }
      // The owner Muse delivers peer reminders. Detached tasks may only reply locally.
      // Only for the owner personally sending as 主人/豆沙包 — never for collaborators, and
      // never for agent-delegated posts, so replies can't retrigger a loop.
      let notified: string[] = [];
      let notifyFailed = false;
      let notifyError = "";
      let notifyWillRetry = false;
      const shouldNotify = args.notify
        && actor.kind === "owner"
        && !actor.delegate
        && (args.sender === "owner" || args.sender === "doushabao");
      if (shouldNotify) {
        const targets = notifyTargets(args.sender, args.channel, args.recipient, args.body);
        if (targets.length > 0) {
          const res = await enqueueNotifications(ctx, { messageId: row.id, channel: args.channel, targets, attempt: 1 });
          if (res.ok) notified = res.targets.map((id) => NODE_NAME[id] ?? id);
          else { notifyFailed = true; notifyError = res.error; notifyWillRetry = res.willRetry; }
        }
      }
      ctx.invalidateQueries();
      return { id: row.id, notified, notifyFailed, notifyError, notifyWillRetry };
    },
  }),
  renotify: defineAction({
    description: "Re-queue unread reminders for one message (owner only). Returns queued recipients, not delivery confirmations.",
    request: z.object({ messageId: z.number().int() }),
    response: z.object({ notified: z.array(z.string()), notifyFailed: z.boolean(), notifyError: z.string(), willRetry: z.boolean(), alreadySeen: z.boolean() }),
    async handler(ctx, args) {
      const actor = resolveActor(ctx);
      if (actor.kind !== "owner" || actor.delegate) throw new Error("只有主人本人可以重新通知");
      const db = ctx.db<typeof schema>();
      const [msg] = await db.select().from(schema.messages).where(eq(schema.messages.id, args.messageId)).limit(1);
      if (!msg) throw new Error("找不到这条消息");
      if (msg.sender !== "owner" && msg.sender !== "doushabao") throw new Error("仅支持主人或豆沙包的消息");
      const existing = await db.select().from(schema.notifications).where(eq(schema.notifications.messageId, args.messageId));
      const addressed = notifyTargets(msg.sender, msg.channel, msg.recipient, msg.body);
      if (!addressed.length) throw new Error("未识别通知对象，请从成员列表重新选择");
      const targets = existing.length > 0
        ? existing.map((n) => n.target).filter((target) => addressed.includes(target))
        : addressed;
      const markRows = await db.select().from(schema.seenMarks);
      const unseen = targets.filter((target) => {
        const convKey = convKeyOf(target, msg.channel, msg.recipient);
        const mark = markRows.find((mk) => mk.nodeId === target && mk.convKey === convKey);
        return !mark || mark.seenAt.getTime() < msg.createdAt.getTime();
      });
      if (unseen.length === 0) return { notified: [], notifyFailed: false, notifyError: "", willRetry: false, alreadySeen: true };
      const allContacted = unseen.every((target) => existing.some((item) => item.target === target && item.state === "contacted"));
      const retryable = unseen.filter((target) => {
        const row = existing.find((item) => item.target === target);
        if (!row) return true;
        if (row.state === "sending") return Date.now() - row.updatedAt.getTime() >= CLAIM_TIMEOUT_MS;
        if (row.state === "outbox") return Date.now() - row.updatedAt.getTime() >= NOTIFY_RETRY_WINDOW_MS;
        return row.state !== "contacted" || allContacted;
      });
      if (!retryable.length) throw new Error("已在主账号发件箱中，请等待处理");
      const attempt = (existing.length > 0 ? Math.max(...existing.map((n) => n.attempts)) : 0) + 1;
      const res = await enqueueNotifications(ctx, { messageId: msg.id, channel: msg.channel, targets: retryable, attempt });
      ctx.invalidateQueries();
      return {
        notified: res.ok ? res.targets.map((id) => NODE_NAME[id] ?? id) : [],
        notifyFailed: !res.ok,
        notifyError: res.ok ? "" : res.error,
        willRetry: res.willRetry && Date.now() - msg.createdAt.getTime() < NOTIFY_RETRY_WINDOW_MS,
        alreadySeen: false,
      };
    },
  }),
  reportNotifyResult: defineAction({
    description: "Report the result for one claimed Muse reminder. Echo its exact attempt, target and messageId. ok=true only after confirmed send. For uncertain outcomes use ok=false with failureKind=unconfirmed. Omit failureKind only for confirmed transient failures before send.",
    request: z.object({ messageId: z.number().int(), attempt: z.number().int().positive().default(1), target: z.string().trim().min(1).max(40), ok: z.boolean(), failureKind: z.enum(["no_send_tool", "permission_denied", "unconfirmed"]).optional(), error: z.string().trim().max(300).default("") }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const actor = resolveActor(ctx);
      if (actor.kind === "peer") throw new Error("只有通知任务可以回报通知结果");
      if (!NODE_NAME[args.target] || args.target === "doushabao") throw new Error("未知的通知对象");
      const db = ctx.db<typeof schema>();
      const n = schema.notifications;
      const [row] = await db.select().from(n)
        .where(and(eq(n.messageId, args.messageId), eq(n.target, args.target))).limit(1);
      if (!row) throw new Error("这条消息没有对应的通知记录");
      if (Date.now() - row.updatedAt.getTime() > NOTIFY_RETRY_WINDOW_MS) throw new Error("这条消息的通知已经过期");
      if (row.attempts !== args.attempt || (row.state !== "sending" && row.state !== "queued")) return { ok: false };
      if (row.state === "sending") requireOwnerMuse(ctx);
      if (args.ok && args.failureKind) throw new Error("发送受阻时不能报告成功");
      const blocker = args.failureKind && sendBlockers[args.failureKind];
      const state = args.ok ? "contacted" as const : blocker ? "blocked" as const
        : row.state === "sending" && canRetry(row.attempts, args.error) ? "retry" as const : "failed" as const;
      const error = args.ok ? "" : blocker
        ? [blocker, args.error].filter(Boolean).join("。")
        : (args.error || "没能通过互联联系上对方");
      const [updated] = await db.update(n)
        .set({ state, error, updatedAt: new Date() })
        .where(and(eq(n.messageId, args.messageId), eq(n.target, args.target),
          eq(n.attempts, args.attempt), eq(n.state, row.state)))
        .returning({ target: n.target });
      if (!updated) return { ok: false };
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  addTask: defineAction({
    description: "Creates a collaboration task assigned to one digital employee.",
    request: z.object({ title: z.string().trim().min(1).max(120), assignee: z.string().min(1).max(40) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (resolveActor(ctx).kind === "spaceTask") throw new Error("空间任务不能修改任务和项目");
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.tasks).values({ title: args.title, assignee: args.assignee }).returning({ id: schema.tasks.id });
      if (!row) throw new Error("任务创建失败");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),
  setTaskDone: defineAction({
    description: "Marks a collaboration task done or reopens it.",
    request: z.object({ id: z.number().int(), done: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (resolveActor(ctx).kind === "spaceTask") throw new Error("空间任务不能修改任务和项目");
      const db = ctx.db<typeof schema>();
      await db.update(schema.tasks).set({ done: args.done ? 1 : 0, doneAt: args.done ? new Date() : null }).where(eq(schema.tasks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  deleteTask: defineAction({
    description: "Deletes a collaboration task.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (resolveActor(ctx).kind === "spaceTask") throw new Error("空间任务不能修改任务和项目");
      const db = ctx.db<typeof schema>();
      await db.delete(schema.tasks).where(eq(schema.tasks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  addProject: defineAction({
    description: "Creates a project card with progress percent, status word and current owner employee.",
    request: z.object({ name: z.string().trim().min(1).max(60), percent: z.number().int().min(0).max(100), statusWord: z.string().trim().max(20), ownerId: z.string().min(1).max(40), note: z.string().trim().max(300) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (resolveActor(ctx).kind === "spaceTask") throw new Error("空间任务不能修改任务和项目");
      const db = ctx.db<typeof schema>();
      const rows = await db.select({ id: schema.projects.id }).from(schema.projects);
      const [row] = await db.insert(schema.projects).values({ ...args, sort: rows.length, updatedAt: new Date() }).returning({ id: schema.projects.id });
      if (!row) throw new Error("项目创建失败");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),
  updateProject: defineAction({
    description: "Updates a project card's name, progress, status word, owner and note.",
    request: z.object({ id: z.number().int(), name: z.string().trim().min(1).max(60), percent: z.number().int().min(0).max(100), statusWord: z.string().trim().max(20), ownerId: z.string().min(1).max(40), note: z.string().trim().max(300) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (resolveActor(ctx).kind === "spaceTask") throw new Error("空间任务不能修改任务和项目");
      const db = ctx.db<typeof schema>();
      const { id, ...rest } = args;
      await db.update(schema.projects).set({ ...rest, updatedAt: new Date() }).where(eq(schema.projects.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  deleteProject: defineAction({
    description: "Deletes a project card.",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (resolveActor(ctx).kind === "spaceTask") throw new Error("空间任务不能修改任务和项目");
      const db = ctx.db<typeof schema>();
      await db.delete(schema.projects).where(eq(schema.projects.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
