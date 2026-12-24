import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const nodes = sqliteTable("nodes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  tagline: text("tagline").notNull().default(""),
  role: text("role").notNull().default(""),
  skills: text("skills").notNull().default("[]"),
  status: text("status", { enum: ["online", "busy", "idle", "offline"] }).notNull().default("idle"),
  activity: text("activity").notNull().default(""),
  shareScope: text("share_scope").notNull().default(""),
  // Transient reply presence: "" | "seen" | "thinking" | "typing", scoped to
  // a channel ("group" | "dm") + recipient; expires client-side by presenceAt.
  presence: text("presence", { enum: ["", "seen", "thinking", "typing"] }).notNull().default(""),
  presenceChannel: text("presence_channel").notNull().default(""),
  presenceRecipient: text("presence_recipient").notNull().default(""),
  presenceAt: integer("presence_at", { mode: "timestamp_ms" }),
  // Last time this account read the office state (drives 已读 receipts).
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }),
  sort: integer("sort").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
/** Per-conversation read marks: conv_key is "group" or the DM employee id. */
export const seenMarks = sqliteTable("seen_marks", {
  nodeId: text("node_id").notNull(),
  convKey: text("conv_key").notNull(),
  seenAt: integer("seen_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [primaryKey({ columns: [t.nodeId, t.convKey] })]);
export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sender: text("sender").notNull(),
  channel: text("channel", { enum: ["group", "dm"] }).notNull().default("group"),
  recipient: text("recipient").notNull().default(""),
  body: text("body").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
/** Muse 互联 wake-up tracking per message+target: queued (notify task
 *  spawned) or failed (spawn rejected); attempts/task_id drive auto-retry,
 *  error keeps the last spawn failure reason for diagnosis. */
export const notifications = sqliteTable("notifications", {
  messageId: integer("message_id").notNull(),
  target: text("target").notNull(),
  state: text("state", { enum: ["queued", "failed"] }).notNull().default("queued"),
  attempts: integer("attempts").notNull().default(1),
  taskId: text("task_id").notNull().default(""),
  error: text("error").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
}, (t) => [primaryKey({ columns: [t.messageId, t.target] })]);
export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  assignee: text("assignee").notNull(),
  done: integer("done").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  doneAt: integer("done_at", { mode: "timestamp_ms" }),
});
export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  percent: integer("percent").notNull().default(0),
  statusWord: text("status_word").notNull().default(""),
  ownerId: text("owner_id").notNull().default("doushabao"),
  note: text("note").notNull().default(""),
  sort: integer("sort").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
