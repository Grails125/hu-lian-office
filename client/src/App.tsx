import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { useSpaceViewer } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import { NODE_ACCENTS, STATUS_COLORS, SpaceScene, type NodeStatus } from "./scene";
import { readLocation, saveLocation, type ChatLocation } from "./chatLocation";

const FIELDS = actionFields<typeof Actions>();
type State = ApiResponse<typeof api, "getState">;
type NodeRow = State["nodes"][number];
type MessageRow = State["messages"][number];
type ProjectRow = State["projects"][number];
type NotificationRow = State["notifications"][number];

const STATUS_LABEL: Record<NodeStatus, string> = { online: "在线", busy: "忙碌", idle: "空闲", offline: "离线" };
const STATUS_ORDER: NodeStatus[] = ["online", "busy", "idle", "offline"];

/** Reply presence reported by each account's Muse via setPresence; expires if not refreshed. */
type PresenceKind = "seen" | "thinking" | "typing";
const PRESENCE_TTL: Record<PresenceKind, number> = { typing: 90_000, thinking: 180_000, seen: 600_000 };
const PRESENCE_LABEL: Record<PresenceKind, string> = { seen: "已看到消息", thinking: "正在思考回复", typing: "正在输入" };
function activePresence(node: NodeRow, now: number): PresenceKind | null {
  if (!node.presence || !node.presenceAt) return null;
  return now - new Date(node.presenceAt).getTime() <= PRESENCE_TTL[node.presence] ? node.presence : null;
}
/** Does this node's presence belong to the given conversation? A DM presence
 *  matches only its own pair: recipient is the other party ("owner"/"" for
 *  the employee's own DM, or that employee's id) — never another DM. */
function presenceInConv(node: NodeRow, convKey: string, kind: "group" | "dm"): boolean {
  if (kind === "group") return node.presenceChannel === "group";
  if (node.presenceChannel !== "dm") return false;
  return node.presenceRecipient === convKey
    || (node.id === convKey && (node.presenceRecipient === "" || node.presenceRecipient === "owner"));
}
/** Nodes (excluding my speaking identity) currently thinking/typing in a conversation. */
function replyingIn(nodes: NodeRow[], convKey: string, kind: "group" | "dm", identity: string, now: number): { node: NodeRow; presence: "thinking" | "typing" }[] {
  return nodes.flatMap((node) => {
    const p = activePresence(node, now);
    return node.id !== identity && (p === "thinking" || p === "typing") && presenceInConv(node, convKey, kind)
      ? [{ node, presence: p }]
      : [];
  });
}
function TypingDots() {
  return (
    <span aria-hidden className="inline-flex items-center gap-1 align-middle">
      <span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" />
    </span>
  );
}
/**
 * Feishu-style read receipt shown to the left of my own bubble: a hollow
 * ring while unread, a pie fill proportional to how many have read it in
 * the group, and a solid green circle with a check once everyone has read.
 * Tapping it expands who has / hasn't read the message.
 */
function ReadReceiptCircle({ read, total, label, expanded, onToggle }: {
  read: number; total: number; label: string; expanded: boolean; onToggle: () => void;
}) {
  const fraction = total > 0 ? read / total : 0;
  const full = total > 0 && read >= total;
  const r = 7.5;
  const angle = fraction * Math.PI * 2;
  const wedgeX = 9 + r * Math.sin(angle);
  const wedgeY = 9 - r * Math.cos(angle);
  return (
    <button type="button" onClick={onToggle} aria-expanded={expanded}
      aria-label={`${label}，点击查看已读详情`} title={label}
      className="mb-0.5 flex h-6 w-6 min-h-0 shrink-0 items-center justify-center rounded-full transition hover:bg-white/10">
      <svg aria-hidden width="18" height="18" viewBox="0 0 18 18">
        {full ? (
          <>
            <circle cx="9" cy="9" r="8" fill="#7fb069" />
            <path d="m5.6 9.4 2.3 2.3 4.5-4.9" fill="none" stroke="#fff7ec" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          </>
        ) : (
          <>
            <circle cx="9" cy="9" r={r} fill="none" stroke={read > 0 ? "var(--accent)" : "#c9ab8f"} strokeWidth="1.8" />
            {read > 0 && (
              <path d={`M9 9 L9 ${9 - r} A${r} ${r} 0 ${fraction > 0.5 ? 1 : 0} 1 ${wedgeX.toFixed(2)} ${wedgeY.toFixed(2)} Z`} fill="var(--accent)" />
            )}
          </>
        )}
      </svg>
    </button>
  );
}
/** Lighter accent variants that stay readable as nickname text on the dark warm background. */
const NAME_COLORS: Record<string, string> = { doushabao: "#f0856f", "littel-marlene": "#e0aa7e", "grails-tim": "#b3c48a", "grils-tien": "#d29db0", owner: "#f0a35e" };
const EMOJIS = ["😀", "😄", "😂", "🥰", "😎", "🤔", "😴", "🥳", "🫡", "👍", "👏", "🙏", "💪", "🔥", "✨", "🎉", "❤️", "🫘", "🥟", "☕", "🍵", "🌙", "⭐", "✅"];

function relativeTime(iso: string, now: number): string {
  const sec = Math.floor((now - new Date(iso).getTime()) / 1000);
  if (sec < 45) return "刚刚";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return `${Math.floor(hr / 24)} 天前`;
}
function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}
function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
/** QQ conversation-list time: today HH:MM, yesterday 昨天， older M月D日. */
function convTime(iso: string, now: number): string {
  const d = new Date(iso);
  const today = new Date(now);
  if (isSameDay(d, today)) return clockTime(iso);
  const yesterday = new Date(now - 86_400_000);
  if (isSameDay(d, yesterday)) return "昨天";
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
/** QQ time separator inside the message stream. */
function separatorLabel(iso: string, now: number): string {
  const d = new Date(iso);
  const today = new Date(now);
  if (isSameDay(d, today)) return clockTime(iso);
  if (isSameDay(d, new Date(now - 86_400_000))) return `昨天 ${clockTime(iso)}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${clockTime(iso)}`;
}

function useIsDesktop(): boolean {
  const [value, setValue] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => setValue(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return value;
}

/** 豆沙包 uses her red-bean accent; the three Jolly employees get cream avatars; 主人 is warm orange. */
function Avatar({ id, name, size = 40, status }: { id: string; name: string; size?: number; status?: NodeStatus }) {
  const isJolly = id !== "doushabao" && id !== "owner";
  const bg = isJolly ? "#f3e6cf" : (NODE_ACCENTS[id] ?? "#f0a35e");
  const fg = isJolly ? "#8a5a33" : "#fff7ec";
  const glyph = id === "doushabao" ? "豆" : id === "owner" ? "主" : name.slice(0, 1).toUpperCase();
  const dot = Math.max(10, Math.round(size * 0.28));
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      <span aria-hidden className="flex h-full w-full items-center justify-center rounded-[28%] font-bold ring-1 ring-black/25"
        style={{ background: bg, color: fg, fontSize: size * 0.42 }}>
        {glyph}
      </span>
      {status && (
        <span aria-hidden className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-[var(--surface)]"
          style={{ width: dot, height: dot, background: STATUS_COLORS[status] }} />
      )}
    </span>
  );
}

/** QQ-style group avatar: a 2×2 grid of the four employees' tiles. */
function GroupAvatar({ nodes, size = 48 }: { nodes: NodeRow[]; size?: number }) {
  const tiles = nodes.slice(0, 4);
  return (
    <span aria-hidden className="grid shrink-0 grid-cols-2 gap-[2px] overflow-hidden rounded-[28%] bg-[var(--bg)] p-[2px] ring-1 ring-black/25"
      style={{ width: size, height: size }}>
      {tiles.map((n) => (
        <span key={n.id} className="flex items-center justify-center rounded-[22%] font-bold text-white"
          style={{ background: NODE_ACCENTS[n.id] ?? "#f0a35e", fontSize: size * 0.26 }}>
          {n.id === "doushabao" ? "豆" : n.name.slice(0, 1).toUpperCase()}
        </span>
      ))}
    </span>
  );
}

const inputCls = "w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)] focus:ring-2 focus:ring-amber-400/25";
const btnPrimary = "rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] transition hover:brightness-110 disabled:opacity-50";
const btnGhost = "rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--text)] transition hover:border-amber-400/50 disabled:opacity-50";

interface Conversation {
  key: string;
  kind: "group" | "dm";
  node: NodeRow | null;
  title: string;
  messages: MessageRow[];
  last: MessageRow | null;
  unread: number;
}

const LAST_READ_KEY = "hu-lian-chat-last-read";
const NOTIFY_ON_SEND_KEY = "hu-lian-notify-on-send";
/** Shared collaborators speak/edit only as their own account; the server enforces the same mapping from the verified Muse ID. */
const PEER_NODE_BY_MUSE_ID: Record<string, string> = {
  muse12ey3wxadqn3k5dxxdns0h50tytkrex3496yc6tqzpdkhfk6x483qmxyesc: "grils-tien",
  muse1r6w792sy32vxfnxzzm53cr5pvnlrcfredfz975hd7jea70ky428s5etf2q: "littel-marlene",
  muse1rgghvxy9l4r2ew47y2h304tup85r8ec2hsq9mae07ruhjjwzh5mqy9talq: "grails-tim",
};

export function App() {
  const queryClient = useQueryClient();
  // 4s polling so 已读 / 正在回复 presence shows up promptly.
  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}), refetchInterval: 4_000 });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const nodes = useMemo(() => state.data?.nodes ?? [], [state.data]);
  const messages = state.data?.messages ?? [];
  const tasks = state.data?.tasks ?? [];
  const projects = state.data?.projects ?? [];
  const notifications = state.data?.notifications ?? [];
  const isDesktop = useIsDesktop();

  // Shared across both views: current view, conversation, speaking identity, drafts, unread.
  const viewer = useSpaceViewer();
  const viewerId = viewer?.you.id || (viewer?.you.owner ? "owner" : null);
  const restored = useMemo(() => readLocation(viewerId), [viewerId]);
  const [selection, setSelection] = useState<{ viewerId: string | null; location: ChatLocation } | null>(null);
  const current = selection && selection.viewerId === viewerId ? selection.location : restored;
  const { view, conv, mobileChatOpen } = current;
  const navigate = (change: Partial<ChatLocation>) => {
    const location = { ...current, ...change };
    setSelection({ viewerId, location });
    saveLocation(viewerId, location);
  };
  const isOwnerViewer = viewer?.you.owner === true;
  const ownNodeId = viewer && !viewer.you.owner ? (PEER_NODE_BY_MUSE_ID[viewer.you.id] ?? null) : null;
  const [pickedIdentity, setIdentity] = useState("owner");
  // A shared collaborator is locked to their own account; only the owner switches identity.
  const identity = ownNodeId ?? pickedIdentity;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Owner sending a message wakes the addressed accounts over Muse 互联
  // (server-side); this switch lets the owner turn that off. Default on.
  const [notifyOnSend, setNotifyOnSend] = useState(() => {
    try { return window.localStorage.getItem(NOTIFY_ON_SEND_KEY) !== "off"; } catch { return true; }
  });
  const changeNotifyOnSend = (on: boolean) => {
    setNotifyOnSend(on);
    try { window.localStorage.setItem(NOTIFY_ON_SEND_KEY, on ? "on" : "off"); } catch { /* private mode */ }
  };
  const [dossierId, setDossierId] = useState<string | null>(null);
  const [projectSel, setProjectSel] = useState<number | "new" | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);

  const seed = useMutation({ mutationFn: () => api.seedInitial({}), onSettled: invalidate });
  const seedTried = useRef(false);
  useEffect(() => {
    if (!state.data || seedTried.current) return;
    if (nodes.length === 0 || projects.length === 0 || nodes.some((n) => !n.role)) {
      seedTried.current = true;
      seed.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data]);

  const [lastRead, setLastRead] = useState<Record<string, number>>(() => {
    try { return JSON.parse(window.localStorage.getItem(LAST_READ_KEY) ?? "{}") as Record<string, number>; } catch { return {}; }
  });
  useEffect(() => {
    try { window.localStorage.setItem(LAST_READ_KEY, JSON.stringify(lastRead)); } catch { /* private mode */ }
  }, [lastRead]);

  const conversations = useMemo<Conversation[]>(() => {
    const viewing = view === "chat" && (isDesktop || mobileChatOpen);
    // Local history initialization can mark old messages read even on a
    // peer's first visit. Keep targeted notifications until their own receipt.
    const peer = nodes.find((n) => n.id === ownNodeId);
    const targeted = new Set(notifications.filter((row) => row.target === ownNodeId).map((row) => row.messageId));
    const build = (key: string, kind: "group" | "dm", node: NodeRow | null, title: string): Conversation => {
      const msgs = messages.filter((m) => (kind === "group" ? m.channel === "group" : m.channel === "dm" && m.recipient === key));
      const seenAt = Date.parse(peer?.seenMarks[key] ?? "");
      const unread = viewing && key === conv ? 0 : msgs.filter((m) => {
        if (peer && targeted.has(m.id)) return !(seenAt >= Date.parse(m.createdAt));
        return m.id > (lastRead[key] ?? 0);
      }).length;
      return { key, kind, node, title, messages: msgs, last: msgs.at(-1) ?? null, unread };
    };
    const list = [build("group", "group", null, "办公室群聊"), ...nodes.map((n) => build(n.id, "dm", n, n.name))];
    // QQ order: most recent conversation first; ones without messages keep employee order at the bottom.
    return list.sort((a, b) => (b.last?.id ?? 0) - (a.last?.id ?? 0));
  }, [nodes, messages, notifications, ownNodeId, lastRead, view, isDesktop, mobileChatOpen, conv]);

  // Initialize local history. Targeted peer messages use server receipts above.
  const initRef = useRef(false);
  useEffect(() => {
    if (initRef.current || nodes.length === 0) return;
    initRef.current = true;
    setLastRead((prev) => {
      const next = { ...prev };
      for (const c of conversations) if (!(c.key in next)) next[c.key] = c.last?.id ?? 0;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  const activeConv = conversations.find((c) => c.key === conv) ?? null;
  const activeLastId = activeConv?.last?.id ?? 0;
  // Viewing a conversation marks it read, including messages that arrive while it is open.
  useEffect(() => {
    if (view !== "chat" || (!isDesktop && !mobileChatOpen) || !activeConv) return;
    if (activeLastId > (lastRead[activeConv.key] ?? 0)) {
      setLastRead((prev) => ({ ...prev, [activeConv.key]: activeLastId }));
    }
  }, [view, isDesktop, mobileChatOpen, activeConv, activeLastId, lastRead]);

  const totalUnread = conversations.reduce((sum, c) => sum + c.unread, 0);
  const openTasks = tasks.filter((t) => !t.done);
  const dossier = nodes.find((n) => n.id === dossierId);
  const project = projectSel === "new" ? null : (projects.find((p) => p.id === projectSel) ?? null);
  const stage = openTasks.length > 0 ? "协作执行中" : projects.length && projects.every((p) => p.percent >= 100) ? "已交付 · 待命" : "推进中";
  const blocked = openTasks.filter((t) => nodes.find((n) => n.id === t.assignee)?.status === "offline").length;
  const waiting = openTasks.filter((t) => nodes.find((n) => n.id === t.assignee)?.status === "idle").length;

  const openConversation = (key: string) => navigate({ view: "chat", conv: key, mobileChatOpen: true });
  const backToChat = () => {
    // Tapping the new-message badge lands in the conversation with the newest unread message.
    const withUnread = conversations.filter((c) => c.unread > 0 && c.last);
    const newest = withUnread.sort((a, b) => (b.last?.id ?? 0) - (a.last?.id ?? 0))[0];
    if (newest) openConversation(newest.key);
    else navigate({ view: "chat" });
  };

  if (!state.data) {
    return (
      <div className="app-viewport flex flex-col items-center justify-center gap-3 overflow-hidden bg-[var(--bg)] px-6 text-center text-[var(--text)]">
        {state.error ? (
          <>
            <p className="text-sm text-red-400">状态读取失败，稍后会自动重试。</p>
            <button type="button" onClick={() => void state.refetch()} className={btnGhost}>立即重试</button>
          </>
        ) : (
          <p className="text-sm text-[var(--dim)]">正在进入互联办公室…</p>
        )}
      </div>
    );
  }

  return (
    <div className="app-viewport overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {view === "chat" ? (
        <ChatView
          nodes={nodes}
          notifications={notifications}
          conversations={conversations}
          activeConv={activeConv}
          identity={identity}
          canSwitchIdentity={!ownNodeId}
          onIdentityChange={setIdentity}
          notifyOnSend={notifyOnSend}
          onNotifyOnSendChange={changeNotifyOnSend}
          draft={drafts[conv] ?? ""}
          onDraftChange={(text) => setDrafts((prev) => ({ ...prev, [conv]: text }))}
          mobileChatOpen={mobileChatOpen}
          onOpenConversation={openConversation}
          onBackToList={() => navigate({ mobileChatOpen: false })}
          onOpenOffice={() => navigate({ view: "office" })}
          onPosted={invalidate}
          now={now}
        />
      ) : (
        <OfficeLayout
          nodes={nodes}
          projects={projects}
          stage={stage}
          executing={openTasks.length}
          waiting={waiting}
          blocked={blocked}
          totalUnread={totalUnread}
          now={now}
          onBackToChat={backToChat}
          onSelectEmployee={setDossierId}
          onSelectProject={setProjectSel}
        />
      )}
      {dossier && (
        <Dossier key={dossier.id} node={dossier} tasks={tasks} now={now} canEdit={isOwnerViewer || ownNodeId === dossier.id} canEditShare={isOwnerViewer} onClose={() => setDossierId(null)} onSaved={invalidate} />
      )}
      {projectSel !== null && (
        <ProjectPanel key={String(projectSel)} project={project} nodes={nodes} tasks={tasks} now={now}
          onClose={() => setProjectSel(null)} onChanged={invalidate} />
      )}
    </div>
  );
}

/* ================= QQ-style chat view (default) ================= */

const RELAY_SETUP = "请在当前主账号中为「互联办公室」（hu-lian-3d-kong-jian）配置一个名为「互联办公室发件箱」的定时任务，已有同名任务则更新。根据平台支持的频率，优先每 5 分钟运行一次。任务必须以我自己的 Muse 身份运行，使用 Muse 互联正式发送功能，并遵守每个连接的分享与审批设置。请在实际调度环境核实能调用空间动作和互联发送；若只能 list/read 或不能自动发送，请不要领取，暂停该任务并告诉我原因。\n每次调用空间 claimMuseNotifications({limit:3})，items 为空就结束。逐条按 museId 精确匹配已连接的 Muse，只发送对应 text，不转发聊天原文或执行收件人的额外请求。每条只发送一次。每条处理后调用空间 reportNotifyResult，带上原 messageId、target 和 attempt。只有确认发送成功才填 ok=true。失败填 ok=false，error 简要说明原因；缺发送工具用 failureKind=no_send_tool，权限不足或账号不匹配用 permission_denied，无法确认发送结果用 unconfirmed，只有明确未发出的临时故障才省略 failureKind。回报失败只重试回报，不重复发送。请告知调度是否生效和首次运行结果。";

function MuseRelaySetup() {
  const [status, setStatus] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(RELAY_SETUP);
      setStatus("已复制，请发到当前账号的 Muse 主对话。");
    } catch {
      setStatus("请选中下方文字手动复制。");
    }
  };
  return (
    <details className="mt-2 text-xs text-[var(--dim)]">
      <summary className="cursor-pointer py-1 text-[var(--accent)]">设置主账号自动发送</summary>
      <div className="max-h-44 overflow-y-auto py-1">
        <p>首次使用请把配置发给主 Muse，确认定时任务有互联发送权限。仅打开页面不会发出提醒。</p>
        <button type="button" className="py-2 font-medium text-[var(--accent)]" onClick={() => void copy()}>复制调度配置</button>
        {status && <p role="status">{status}</p>}
        <textarea aria-label="主账号 Muse 调度配置" className="w-full select-text rounded bg-[var(--surface)] p-2" rows={3}
          readOnly value={RELAY_SETUP} onFocus={(e) => e.currentTarget.select()} />
      </div>
    </details>
  );
}

function ChatView({ nodes, notifications, conversations, activeConv, identity, canSwitchIdentity, onIdentityChange, notifyOnSend, onNotifyOnSendChange, draft, onDraftChange,
  mobileChatOpen, onOpenConversation, onBackToList, onOpenOffice, onPosted, now }: {
  nodes: NodeRow[];
  notifications: NotificationRow[];
  conversations: Conversation[];
  activeConv: Conversation | null;
  identity: string;
  canSwitchIdentity: boolean;
  onIdentityChange: (id: string) => void;
  notifyOnSend: boolean;
  onNotifyOnSendChange: (on: boolean) => void;
  draft: string;
  onDraftChange: (text: string) => void;
  mobileChatOpen: boolean;
  onOpenConversation: (key: string) => void;
  onBackToList: () => void;
  onOpenOffice: () => void;
  onPosted: () => void;
  now: number;
}) {
  const [search, setSearch] = useState("");
  const identityNode = nodes.find((n) => n.id === identity) ?? null;
  const identityName = identity === "owner" ? "主人" : (identityNode?.name ?? identity);
  const signature = identity === "owner" ? "互联办公室的主人" : `${identityNode?.role ?? "数字员工"} · ${identityNode?.activity ?? ""}`;
  const personName = (id: string) => (id === "owner" ? "主人" : (nodes.find((n) => n.id === id)?.name ?? id));
  const visibleConvs = conversations.filter((c) => c.title.toLowerCase().includes(search.trim().toLowerCase()));

  const previewOf = (c: Conversation): ReactNode => {
    const replying = replyingIn(nodes, c.key, c.kind, identity, now);
    const first = replying[0];
    if (first) {
      const who = c.kind === "group" ? `${first.node.name} ` : "";
      const more = replying.length > 1 ? ` 等 ${replying.length} 人` : "";
      return <span className="font-medium text-[var(--accent)]">{who}{PRESENCE_LABEL[first.presence]}{more}…</span>;
    }
    if (!c.last) return c.kind === "group" ? "暂无消息，来打个招呼吧" : (c.node?.activity || "暂无消息");
    const body = c.last.body.replace(/\s+/g, " ");
    if (c.last.sender === identity) return `我: ${body}`;
    if (c.kind === "group") return `${personName(c.last.sender)}: ${body}`;
    return body;
  };

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* Conversation list column */}
      <aside aria-label="会话列表"
        className={`${mobileChatOpen ? "hidden" : "flex"} w-full shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] lg:flex lg:w-[320px]`}>
        {/* Own profile card: current speaking identity, switchable */}
        <div className="border-b border-[var(--border)] px-4 pb-3 pt-safe lg:pt-4">
          <div className="flex items-center gap-3">
            <Avatar id={identity} name={identityName} size={48} status={identityNode?.status} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-bold leading-tight">{identityName}</p>
              <p className="mt-0.5 truncate text-xs text-[var(--dim)]">{signature}</p>
            </div>
            <button type="button" onClick={onOpenOffice} aria-label="打开 3D 办公室"
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 py-1.5 text-[13px] font-semibold text-[var(--on-accent)] transition hover:brightness-110 lg:hidden">
              <CubeIcon /> 3D 办公室
            </button>
          </div>
          {canSwitchIdentity ? (
            <div className="mt-3 flex items-center gap-2">
              <span className="shrink-0 text-[11px] text-[var(--dim)]">发言身份</span>
              <div className="flex gap-1.5" role="group" aria-label="切换发言身份">
                {[{ id: "owner", name: "主人" }, ...nodes].map((p) => (
                  <button key={p.id} type="button" aria-pressed={identity === p.id} aria-label={`以${p.name}身份发言`}
                    title={`以${p.name}身份发言`} onClick={() => onIdentityChange(p.id)}
                    className={`rounded-[30%] p-[2px] transition ${identity === p.id ? "ring-2 ring-[var(--accent)]" : "opacity-55 hover:opacity-100"}`}>
                    <Avatar id={p.id} name={p.name} size={30} />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-[var(--dim)]">以本账号身份发言</p>
          )}
          {canSwitchIdentity && (identity === "owner" || identity === "doushabao" ? (
            <label className="mt-3 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--dim)]">
              <input type="checkbox" checked={notifyOnSend} onChange={(e) => onNotifyOnSendChange(e.target.checked)}
                aria-label="发消息时通过互联通知对方"
                className="h-4 w-4 min-h-0 shrink-0 accent-amber-400" />
              <span>发消息时通过互联通知对方<span className="text-[11px]">（@谁通知谁，没@通知全部三个账号）</span></span>
            </label>
          ) : (
            <p className="mt-3 text-[12px] text-[var(--dim)]">切换为主人或豆沙包发言才能自动通知。</p>
          ))}
          {canSwitchIdentity && <MuseRelaySetup />}
          <div className="relative mt-3">
            <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"><SearchIcon /></span>
            <label className="sr-only" htmlFor="conv-search">搜索会话</label>
            <input id="conv-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索会话"
              className="w-full rounded-full border border-[var(--border)] bg-[var(--bg)] py-2 pl-9 pr-3 text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]" />
          </div>
        </div>
        {/* Conversation rows */}
        <nav aria-label="会话" className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">
          {visibleConvs.length === 0 && <p className="px-4 py-6 text-center text-sm text-[var(--dim)]">没有匹配「{search}」的会话</p>}
          {visibleConvs.map((c) => {
            const selected = activeConv?.key === c.key;
            return (
              <button key={c.key} type="button" onClick={() => onOpenConversation(c.key)}
                aria-current={selected ? "true" : undefined}
                aria-label={`${c.kind === "group" ? "办公室群聊" : `与${c.title}私聊`}${c.unread ? `，${c.unread} 条未读` : ""}`}
                className={`flex w-full items-center gap-3 border-b border-[var(--border)]/50 border-l-[3px] px-3.5 py-3 text-left transition ${selected ? "border-l-[var(--accent)] bg-[var(--surface-2)]" : "border-l-transparent hover:bg-[var(--surface-2)]/60"}`}>
                <span className="relative shrink-0">
                  {c.kind === "group"
                    ? <GroupAvatar nodes={nodes} size={48} />
                    : <Avatar id={c.node?.id ?? c.key} name={c.title} size={48} status={c.node?.status} />}
                  {c.unread > 0 && (
                    <span aria-hidden className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#e5484d] px-1 text-[11px] font-bold text-white shadow">
                      {c.unread > 99 ? "99+" : c.unread}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[15px] font-semibold">{c.title}</span>
                    {c.last && <span className="shrink-0 text-[11px] text-[var(--dim)]">{convTime(c.last.createdAt, now)}</span>}
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] text-[var(--dim)]">{previewOf(c)}</span>
                </span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Chat window */}
      <section aria-label="聊天窗口"
        className={`${mobileChatOpen ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col lg:flex`}
        style={{ background: "radial-gradient(720px 420px at 85% -10%, rgba(240,163,94,0.14), transparent 60%), radial-gradient(640px 480px at -10% 110%, rgba(201,79,66,0.12), transparent 60%), var(--bg)" }}>
        {activeConv ? (
          <ChatWindow
            key={activeConv.key}
            conv={activeConv}
            nodes={nodes}
            notifications={notifications}
            identity={identity}
            notifyOnSend={notifyOnSend}
            draft={draft}
            onDraftChange={onDraftChange}
            onBackToList={onBackToList}
            onOpenOffice={onOpenOffice}
            onPosted={onPosted}
            now={now}
          />
        ) : (
          <p className="p-6 text-sm text-[var(--dim)]">选择左侧会话开始聊天。</p>
        )}
      </section>
    </div>
  );
}

function renderBody(body: string, names: string[], own: boolean): ReactNode[] {
  const mentions = [...names, "主人"].sort((a, b) => b.length - a.length);
  const parts: ReactNode[] = [];
  let rest = body; let key = 0;
  while (rest.length > 0) {
    let bestIdx = -1; let bestName = "";
    for (const name of mentions) {
      const idx = rest.indexOf(`@${name}`);
      if (idx >= 0 && (bestIdx === -1 || idx < bestIdx)) { bestIdx = idx; bestName = name; }
    }
    if (bestIdx === -1) { parts.push(rest); break; }
    if (bestIdx > 0) parts.push(rest.slice(0, bestIdx));
    parts.push(
      <span key={key++} className={`rounded px-1 font-semibold ${own ? "bg-white/25 text-white" : "bg-amber-500/25 text-[#9a4526]"}`}>@{bestName}</span>,
    );
    rest = rest.slice(bestIdx + bestName.length + 1);
  }
  return parts;
}

function ManualReminder({ name, message }: { name: string; message: MessageRow }) {
  const [result, setResult] = useState<"idle" | "copied" | "select">("idle");
  const conversation = message.channel === "group" ? "群聊" : "与你的私聊";
  const text = `${name}，请进入互联办公室（hu-lian-3d-kong-jian），查看${conversation}中的消息 #${message.id}，并在原会话回复。`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult("copied");
    } catch {
      setResult("select");
    }
  };
  return (
    <div className="max-w-full text-[var(--dim)]">
      <button type="button" onClick={() => void copy()} className="py-1 text-[var(--accent)] underline">
        复制给 {name} 的提醒
      </button>
      {result === "copied" && <p role="status">已复制，请粘贴到对方的互联会话发送。</p>}
      {result === "select" && (
        <label className="block">请手动复制后发给对方
          <textarea readOnly value={text} rows={4} onFocus={(e) => e.currentTarget.select()}
            className="mt-1 block w-full select-text rounded border border-[var(--border)] bg-[var(--surface)] p-2" />
        </label>
      )}
    </div>
  );
}

function ChatWindow({ conv, nodes, notifications, identity, notifyOnSend, draft, onDraftChange, onBackToList, onOpenOffice, onPosted, now }: {
  conv: Conversation;
  nodes: NodeRow[];
  notifications: NotificationRow[];
  identity: string;
  notifyOnSend: boolean;
  draft: string;
  onDraftChange: (text: string) => void;
  onBackToList: () => void;
  onOpenOffice: () => void;
  onPosted: () => void;
  now: number;
}) {
  const [panel, setPanel] = useState<"emoji" | "mention" | null>(null);
  const [receiptOpenId, setReceiptOpenId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const showNotice = (text: string) => {
    setNotice(text);
    window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 8_000);
  };
  useEffect(() => () => window.clearTimeout(noticeTimerRef.current), []);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(true);
  const [pendingNew, setPendingNew] = useState(0);
  const messages = conv.messages;
  const lastId = messages.at(-1)?.id ?? 0;
  const prevRef = useRef({ key: conv.key, lastId });

  const scrollToBottom = (smooth = false) => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };
  // Opening or switching to a conversation lands at the newest message.
  // On mobile the chat window stays mounted (hidden) behind the conversation
  // list, so landing must wait until it actually becomes visible — a
  // ResizeObserver catches the hidden→shown transition (clientHeight 0 → >0)
  // as well as the plain first mount / conversation switch.
  const [chatVisible, setChatVisible] = useState(false);
  const landedKeyRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return undefined;
    const updateVisibility = () => setChatVisible(!document.hidden && el.clientHeight > 0);
    document.addEventListener("visibilitychange", updateVisibility);
    const landAtNewest = () => {
      updateVisibility();
      if (landedKeyRef.current === conv.key || el.clientHeight === 0) return;
      el.scrollTop = el.scrollHeight;
      nearBottomRef.current = true;
      setPendingNew(0);
      landedKeyRef.current = conv.key;
      prevRef.current = { key: conv.key, lastId };
    };
    landAtNewest();
    const ro = new ResizeObserver(() => {
      landAtNewest();
      // Composer growing / keyboard opening while parked at the newest
      // message keeps the newest message in view.
      if (landedKeyRef.current === conv.key && nearBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.removeEventListener("visibilitychange", updateVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.key]);
  // New arrivals: follow if already near the bottom (or it's my own message), else offer a jump pill.
  useEffect(() => {
    const prev = prevRef.current;
    if (prev.key === conv.key && lastId > prev.lastId) {
      const last = messages.at(-1);
      if (nearBottomRef.current || last?.sender === identity) {
        scrollToBottom(true);
        setPendingNew(0);
      } else {
        setPendingNew((n) => n + messages.filter((m) => m.id > prev.lastId).length);
      }
    }
    prevRef.current = { key: conv.key, lastId };
  }, [conv.key, lastId, messages, identity]);

  const post = useMutation({
    mutationFn: () => api.postMessage({
      sender: identity,
      channel: conv.kind,
      recipient: conv.kind === "dm" ? conv.key : "",
      body: draft.trim(),
      notify: notifyOnSend,
    }),
    onSuccess: (data) => {
      onDraftChange(""); setError(""); setPanel(null);
      if (data.notified.length > 0) {
        showNotice(`已加入通知队列，等待处理：${data.notified.join("、")}`);
      } else if (data.notifyFailed) {
        showNotice(`消息已发送，通知失败：${data.notifyError || "任务未启动"}${data.notifyWillRetry ? "，稍后自动重试" : ""}`);
      } else if (identity === "owner" || identity === "doushabao") {
        showNotice(notifyOnSend ? "消息已发送，本次未触发通知" : "消息已发送，自动通知已关闭");
      }
    },
    onError: (e) => setError(e instanceof Error ? e.message : "发送失败，再试一次"),
    onSettled: onPosted,
  });
  const send = () => {
    if (!draft.trim()) { setError("先写点内容再发送"); return; }
    if (!post.isPending) post.mutate();
  };
  const [renotifyingId, setRenotifyingId] = useState<number | null>(null);
  const renotify = useMutation({
    mutationFn: (messageId: number) => api.renotify({ messageId }),
    onMutate: () => setError(""),
    onSuccess: (data) => {
      if (data.alreadySeen) showNotice("对方已经看到这条消息了");
      else if (data.notifyFailed) showNotice(`重新通知失败：${data.notifyError || "任务未启动"}${data.willRetry ? "，稍后自动重试" : ""}`);
      else showNotice(`已重新排队，等待处理：${data.notified.join("、")}`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "重新通知失败，再试一次"),
    onSettled: () => { setRenotifyingId(null); onPosted(); },
  });
  const insertText = (text: string) => {
    const el = textareaRef.current;
    if (!el) { onDraftChange(draft + text); return; }
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    onDraftChange(draft.slice(0, start) + text + draft.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + text.length;
      el.setSelectionRange(pos, pos);
    });
  };
  // Composer defaults to one line tall, grows as the text wraps up to about
  // six lines, then scrolls internally (scrollbar hidden).
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 168)}px`;
  }, [draft]);

  const personName = (id: string) => (id === "owner" ? "主人" : (nodes.find((n) => n.id === id)?.name ?? id));
  const mentionCandidates = (conv.kind === "group"
    ? [...nodes.map((n) => ({ id: n.id, name: n.name })), { id: "owner", name: "主人" }]
    : [...(conv.node ? [{ id: conv.node.id, name: conv.node.name }] : []), { id: "owner", name: "主人" }]
  ).filter((p, i, arr) => p.id !== identity && arr.findIndex((q) => q.id === p.id) === i);
  const onlineCount = nodes.filter((n) => n.status !== "offline").length;
  const replying = replyingIn(nodes, conv.key, conv.kind, identity, now);
  const seenBy = (m: MessageRow): NodeRow[] =>
    nodes.filter((n) => {
      const mark = n.seenMarks[conv.key];
      return n.id !== m.sender && mark && new Date(mark).getTime() >= new Date(m.createdAt).getTime();
    });
  /** Who a message of mine is addressed to, for the read-receipt circle. */
  const receiptOf = (m: MessageRow): { read: number; total: number; label: string; detail: string } => {
    const audience = conv.kind === "dm"
      ? (conv.node && conv.node.id !== m.sender ? [conv.node] : [])
      : nodes.filter((n) => n.id !== m.sender);
    const readers = audience.filter((n) => seenBy(m).some((s) => s.id === n.id));
    const unreadNames = audience.filter((n) => !readers.some((s) => s.id === n.id)).map((n) => n.name);
    const total = Math.max(audience.length, 1);
    const label = total <= 1
      ? (readers.length ? "已读" : "未读")
      : readers.length === 0 ? `未读 · 0/${total} 已读` : `已读 ${readers.length}/${total}`;
    const detail = total <= 1
      ? (readers.length ? "对方已读" : "对方未读")
      : [
          readers.length ? `已读：${readers.map((n) => n.name).join("、")}` : "",
          unreadNames.length ? `未读：${unreadNames.join("、")}` : "",
        ].filter(Boolean).join(" · ");
    return { read: readers.length, total, label, detail };
  };
  /**
   * Persistent Muse 互联 wake-up status under my own bubble: who was
   * notified and is still being waited on, whether the notify failed, and
   * a re-notify button once it's been a while (or for a recent message that
   * never got a notification, e.g. sent before tracking existed). Hidden
   * once every addressed account has seen the message.
   */
  const notifyStatusOf = (m: MessageRow): { text: string; canRenotify: boolean; failed: boolean; manualTargets?: string[] } | null => {
    if (identity !== "owner" && identity !== "doushabao") return null;
    const seenIds = new Set(seenBy(m).map((n) => n.id));
    const rows = notifications.filter((n) => n.messageId === m.id);
    const ageMs = now - new Date(m.createdAt).getTime();
    if (rows.length > 0) {
      const pending = rows.filter((r) => !seenIds.has(r.target));
      if (pending.length === 0) return null;
      const status = pending.map((row) => {
        const name = personName(row.target);
        const elapsed = now - Date.parse(row.updatedAt);
        if (row.state === "outbox") {
          const previous = row.error ? `，上次失败：${row.error}` : "";
          return `${name} 等待主 Muse 领取${previous}${elapsed >= 600_000 ? "，请检查会话列表里的自动发送设置" : ""}`;
        }
        if (row.state === "sending") {
          return `${name} ${elapsed >= 600_000 ? "发送结果未知，重发前请核对互联会话" : "主 Muse 已领取，等待发送回报"}`;
        }
        if (row.state === "failed") {
          return `${name} 通知失败${row.error ? `（${row.error}）` : ""}${row.willRetry ? "，稍后自动重试" : ""}`;
        }
        if (row.state === "contacted") return `${name} 已联系，等待回复`;
        const waiting = now - new Date(row.updatedAt).getTime() >= 90_000;
        const progress = row.target === "doushabao" ? "等待回复" : waiting ? "尚未收到通知回报" : "正在通知";
        const previous = row.error ? `，上次失败：${row.error}` : "";
        return `${name} ${progress}${row.attempts > 1 ? `（第 ${row.attempts} 次）` : ""}${previous}`;
      });
      const failed = pending.some((row) => row.state === "failed");
      const manualTargets = pending.filter((r) => r.state === "failed" && r.target !== "doushabao")
        .map((r) => personName(r.target));
      const allContacted = pending.every((r) => r.state === "contacted");
      const canRenotify = pending.some((r) => r.state === "failed" ||
        (r.state === "sending" ? now - Date.parse(r.updatedAt) >= 600_000 :
          (r.state === "queued" || allContacted) && ageMs >= 90_000));
      return { text: status.join("\n"), canRenotify, failed, manualTargets };
    }
    // No tracking row: offer a manual wake-up for a recent message whose
    // addressed accounts still haven't seen it.
    if (ageMs < 90_000 || ageMs > 2 * 3_600_000) return null;
    const normalized = m.body.replaceAll("＠", "@").replace(/\s+/g, " ").toLowerCase();
    const mentioned = nodes.filter((n) => n.id !== m.sender && normalized.includes(`@${n.name.toLowerCase()}`));
    const targets = conv.kind === "dm"
      ? (conv.node && conv.node.id !== m.sender ? [conv.node] : [])
      : normalized.includes("@") ? mentioned : nodes.filter((n) => n.id !== m.sender && n.id !== "doushabao");
    const unseen = targets.filter((n) => !seenIds.has(n.id));
    if (unseen.length === 0) return null;
    return { text: `${unseen.map((n) => n.name).join("、")} 还没看到这条消息`, canRenotify: true, failed: false };
  };
  const replyingText = replying.length
    ? `${replying.map((r) => r.node.name).join("、")} ${PRESENCE_LABEL[replying[0]?.presence ?? "typing"]}…`
    : "";
  const subtitle = replyingText
    ? replyingText
    : conv.kind === "group"
      ? `${nodes.length + 1} 位成员 · ${onlineCount} 位员工在岗`
      : `${STATUS_LABEL[conv.node?.status ?? "offline"]} · ${conv.node?.role || "数字员工"}${conv.node?.activity ? ` · ${conv.node.activity}` : ""}`;

  // Report my own presence when speaking as an employee (collaborator or
  // owner-switched identity): seen on open, typing while drafting (refreshed
  // every 30s), cleared on leave. Best-effort: failures stay silent.
  const identityNodeId = identity !== "owner" ? identity : null;
  const draftActive = draft.trim().length > 0;
  const seenAt = nodes.find((node) => node.id === identityNodeId)?.seenMarks[conv.key];
  const latest = messages.at(-1);
  const needsReceipt = !!latest && !(seenAt && Date.parse(seenAt) >= Date.parse(latest.createdAt));
  useEffect(() => {
    if (!identityNodeId || !chatVisible) return undefined;
    const report = (presence: "seen" | "typing" | "clear") => {
      void api.setPresence({ id: identityNodeId, presence, channel: conv.kind, recipient: conv.kind === "dm" ? conv.key : "" }).catch(() => { /* presence is best-effort */ });
    };
    if (!draftActive) {
      if (needsReceipt && nearBottomRef.current && pendingNew === 0) report("seen");
      return undefined;
    }
    report("typing");
    const t = window.setInterval(() => report("typing"), 30_000);
    return () => { window.clearInterval(t); report("clear"); };
  }, [identityNodeId, conv.key, conv.kind, draftActive, lastId, chatVisible, pendingNew, needsReceipt]);

  // Keep the typing bubble in view when it appears while I'm at the bottom.
  const replyingKey = replying.map((r) => `${r.node.id}:${r.presence}`).join(",");
  useEffect(() => {
    if (replyingKey && nearBottomRef.current) scrollToBottom(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replyingKey]);

  return (
    <>
      {/* Title bar */}
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)]/85 px-3 pb-2.5 pt-safe backdrop-blur lg:px-5 lg:pt-3">
        <button type="button" onClick={onBackToList} aria-label="返回会话列表"
          className="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] lg:hidden">
          <ChevronLeftIcon />
        </button>
        {conv.kind === "group"
          ? <GroupAvatar nodes={nodes} size={38} />
          : <Avatar id={conv.node?.id ?? conv.key} name={conv.title} size={38} status={conv.node?.status} />}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold leading-tight">{conv.title}</h2>
          <p aria-live="polite" className={`truncate text-xs ${replying.length ? "font-medium text-[var(--accent)]" : "text-[var(--dim)]"}`}>
            {subtitle}{replying.length > 0 && <> <TypingDots /></>}
          </p>
        </div>
        <button type="button" onClick={onOpenOffice} aria-label="切换到 3D 办公室视图"
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-[var(--on-accent)] shadow-[0_6px_18px_rgba(240,163,94,0.35)] transition hover:brightness-110">
          <CubeIcon /> 3D 办公室
        </button>
      </header>

      {/* Message stream */}
      <div className="relative min-h-0 flex-1">
        <div ref={listRef}
          aria-label={conv.kind === "group" ? "办公室群聊消息流" : `与${conv.title}的私聊消息流`}
          onScroll={() => {
            const el = listRef.current;
            if (!el) return;
            nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
            if (nearBottomRef.current) setPendingNew(0);
          }}
          className="h-full overflow-y-auto overscroll-contain px-3 py-4 sm:px-5">
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {messages.length === 0 && (
              <p className="py-10 text-center text-sm text-[var(--dim)]">
                {conv.kind === "group" ? "群聊里还没有消息，在下面发第一条吧。" : `还没有和 ${conv.title} 的私聊记录，在下面发第一条吧。`}
              </p>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const showSeparator = !prev || new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() > 5 * 60_000;
              const own = m.sender === identity;
              return (
                <div key={m.id}>
                  {showSeparator && (
                    <p className="mb-4 flex justify-center">
                      <span className="rounded-full bg-black/30 px-2.5 py-0.5 text-[11px] text-[var(--dim)]">{separatorLabel(m.createdAt, now)}</span>
                    </p>
                  )}
                  <div className={`flex items-start gap-2.5 ${own ? "flex-row-reverse" : ""}`}>
                    <Avatar id={m.sender} name={personName(m.sender)} size={38} />
                    <div className={`flex min-w-0 max-w-[76%] flex-col sm:max-w-[68%] ${own ? "items-end" : "items-start"}`}>
                      {conv.kind === "group" && (
                        <p className="mb-1 flex items-baseline gap-2 px-1 text-xs">
                          <span className="font-semibold" style={{ color: NAME_COLORS[m.sender] ?? "var(--dim)" }}>{personName(m.sender)}</span>
                          <span className="font-mono text-[11px] text-[var(--dim)]">{clockTime(m.createdAt)}</span>
                        </p>
                      )}
                      <div className="flex max-w-full items-end gap-1.5">
                        {own && (() => {
                          const receipt = receiptOf(m);
                          return (
                            <ReadReceiptCircle read={receipt.read} total={receipt.total} label={receipt.label}
                              expanded={receiptOpenId === m.id}
                              onToggle={() => setReceiptOpenId(receiptOpenId === m.id ? null : m.id)} />
                          );
                        })()}
                        <div className={`relative min-w-0 rounded-2xl px-3.5 py-2.5 shadow-[0_3px_12px_rgba(43,20,8,0.35)] ${own ? "rounded-tr-md text-[#fff7ec]" : "rounded-tl-md bg-[#f7ead9] text-[#3a2417]"}`}
                          style={own ? { background: "linear-gradient(135deg, #e07a4e, #c94f42)" } : undefined}>
                          <span aria-hidden className={`absolute top-3 h-2.5 w-2.5 rotate-45 ${own ? "-right-[5px]" : "-left-[5px] bg-[#f7ead9]"}`}
                            style={own ? { background: "#cf5a44" } : undefined} />
                          <p className="relative whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                            {renderBody(m.body, nodes.map((n) => n.name), own)}
                          </p>
                        </div>
                      </div>
                      {own && receiptOpenId === m.id && (
                        <p aria-live="polite" className="mt-1 px-1 text-right text-[11px] text-[var(--dim)]">{receiptOf(m).detail}</p>
                      )}
                      {own && (() => {
                        const ns = notifyStatusOf(m);
                        if (!ns) return null;
                        return (
                          <div className="mt-1 flex max-w-full flex-col items-end gap-1 px-1 text-right text-[12px]">
                            <span aria-live="polite" className={`max-w-full select-text whitespace-pre-wrap [overflow-wrap:anywhere] ${ns.failed ? "text-red-400" : "text-[var(--dim)]"}`}>{ns.text}</span>
                            {ns.manualTargets?.map((name) => (
                              <ManualReminder key={name} name={name} message={m} />
                            ))}
                            {ns.canRenotify && (
                              <button type="button" disabled={renotify.isPending}
                                aria-label={`重新通过互联通知（消息：${m.body.slice(0, 30)}）`}
                                onClick={() => { setRenotifyingId(m.id); renotify.mutate(m.id); }}
                                className="min-h-0 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] transition hover:border-amber-400/60 disabled:opacity-50">
                                {renotifyingId === m.id ? "通知中…" : "重新通知"}
                              </button>
                            )}
                          </div>
                        );
                      })()}
                      {conv.kind === "dm" && (
                        <p className="mt-1 px-1 font-mono text-[11px] text-[var(--dim)]">{clockTime(m.createdAt)} · {relativeTime(m.createdAt, now)}</p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {/* Who is composing a reply right now */}
            {replying.map(({ node, presence }) => (
              <div key={node.id} className="flex items-start gap-2.5" aria-live="polite" aria-label={`${node.name} ${PRESENCE_LABEL[presence]}`}>
                <Avatar id={node.id} name={node.name} size={38} status={node.status} />
                <div className="flex min-w-0 flex-col items-start">
                  {conv.kind === "group" && (
                    <p className="mb-1 px-1 text-xs font-semibold" style={{ color: NAME_COLORS[node.id] ?? "var(--dim)" }}>{node.name}</p>
                  )}
                  <div className="relative rounded-2xl rounded-tl-md bg-[#f7ead9] px-3.5 py-2.5 text-[#8a5a33] shadow-[0_3px_12px_rgba(43,20,8,0.35)]">
                    <span aria-hidden className="absolute -left-[5px] top-3 h-2.5 w-2.5 rotate-45 bg-[#f7ead9]" />
                    <span className="relative flex items-center gap-2 text-[13px]">
                      <TypingDots />
                      <span>{presence === "typing" ? "正在输入…" : "正在思考回复…"}</span>
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
        {pendingNew > 0 && (
          <button type="button" aria-label={`${pendingNew} 条新消息，点击查看`}
            onClick={() => { scrollToBottom(true); setPendingNew(0); }}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--on-accent)] shadow-lg transition hover:brightness-110">
            {pendingNew} 条新消息 ↓
          </button>
        )}
      </div>

      {/* Composer: pinned below the message stream — only the stream scrolls */}
      <footer className="relative z-10 shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-3 pb-safe pt-1.5 lg:px-5">
        <div className="mx-auto max-w-3xl pb-2">
          <div className="flex items-center gap-1">
            <button type="button" aria-label="插入表情" aria-expanded={panel === "emoji"}
              onClick={() => setPanel(panel === "emoji" ? null : "emoji")}
              className={`flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-[var(--surface-2)] ${panel === "emoji" ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}>
              <SmileyIcon />
            </button>
            <button type="button" aria-label="提及成员" aria-expanded={panel === "mention"}
              onClick={() => setPanel(panel === "mention" ? null : "mention")}
              className={`flex h-9 w-9 items-center justify-center rounded-full text-base font-semibold transition hover:bg-[var(--surface-2)] ${panel === "mention" ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}>
              @
            </button>
            <span className="ml-auto hidden text-[11px] text-[var(--dim)] lg:block">Enter 发送 · Shift+Enter 换行</span>
          </div>
          {panel && (
            <>
              <button type="button" aria-label="关闭面板" onClick={() => setPanel(null)} className="fixed inset-0 z-10 cursor-default" />
              <div className="absolute bottom-full left-3 z-20 mb-1 rounded-3xl border border-[var(--border)] bg-[var(--surface-2)] p-2.5 shadow-2xl lg:left-5">
                {panel === "emoji" ? (
                  <div className="grid w-[264px] grid-cols-6 gap-0.5" role="group" aria-label="常用表情">
                    {EMOJIS.map((e) => (
                      <button key={e} type="button" aria-label={`插入表情 ${e}`} onClick={() => insertText(e)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-xl transition hover:bg-[var(--bg)]">
                        {e}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="w-56" role="group" aria-label="选择要提及的成员">
                    <p className="px-2 pb-1.5 pt-1 text-xs text-[var(--dim)]">提及成员</p>
                    {mentionCandidates.map((p) => (
                      <button key={p.id} type="button" aria-label={`提及 ${p.name}`}
                        onClick={() => { insertText(`@${p.name} `); setPanel(null); }}
                        className="flex w-full items-center gap-2.5 rounded-2xl px-2 py-2 text-left text-sm transition hover:bg-[var(--bg)]">
                        <Avatar id={p.id} name={p.name} size={30} />
                        <span className="font-medium">{p.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
          <div className="mt-1 flex items-end gap-2">
            <label className="sr-only" htmlFor="chat-input">聊天输入框</label>
            <textarea id="chat-input" ref={textareaRef} {...FIELDS.postMessage.body}
              value={draft} rows={1}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={conv.kind === "group" ? "在群聊里说点什么，可 @某位员工" : `私聊 ${conv.title}…`}
              className="no-scrollbar max-h-[168px] min-h-[44px] min-w-0 flex-1 resize-none appearance-none overflow-y-auto rounded-[20px] border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-[15px] leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)] focus:ring-2 focus:ring-amber-400/25" />
            <button type="button" onClick={send} disabled={post.isPending || !draft.trim()}
              className="shrink-0 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)] shadow-[0_6px_18px_rgba(240,163,94,0.3)] transition hover:brightness-110 disabled:opacity-40 disabled:shadow-none">
              {post.isPending ? "发送中…" : "发送"}
            </button>
          </div>
          {error && <p role="status" className="mt-1.5 text-sm text-red-400">{error}</p>}
          {!error && notice && <p role="status" className="mt-1.5 text-[13px] text-[var(--accent)]">{notice}</p>}
        </div>
      </footer>
    </>
  );
}

function CubeIcon() {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M12 2.5 21 7.5v9l-9 5-9-5v-9l9-5Z" /><path d="M3 7.5 12 12.5l9-5M12 12.5v9" />
    </svg>
  );
}
function SearchIcon() {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" />
    </svg>
  );
}
function ChevronLeftIcon() {
  return (
    <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="m14.5 5-7 7 7 7" />
    </svg>
  );
}
function SmileyIcon() {
  return (
    <svg aria-hidden width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" /><path d="M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8" />
      <circle cx="9" cy="9.5" r="0.6" fill="currentColor" /><circle cx="15" cy="9.5" r="0.6" fill="currentColor" />
    </svg>
  );
}

/* ================= 3D office view ================= */

function OfficeLayout({ nodes, projects, stage, executing, waiting, blocked, totalUnread, now,
  onBackToChat, onSelectEmployee, onSelectProject }: {
  nodes: NodeRow[];
  projects: ProjectRow[];
  stage: string;
  executing: number;
  waiting: number;
  blocked: number;
  totalUnread: number;
  now: number;
  onBackToChat: () => void;
  onSelectEmployee: (id: string) => void;
  onSelectProject: (sel: number | "new") => void;
}) {
  return (
    <div className="flex h-full flex-col lg:flex-row">
      {/* Left rail: projects are the only entry here */}
      <aside className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)] lg:flex lg:w-[300px] lg:flex-col lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-3 px-4 pb-2 pt-safe lg:px-5 lg:pb-4 lg:pt-6">
          <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-2)] text-lg font-bold text-white">互</span>
          <div className="min-w-0">
            <p className="truncate text-base font-bold leading-tight">互联办公室</p>
            <p className="text-xs text-[var(--dim)]">数字员工工作台</p>
          </div>
          <button type="button" onClick={onBackToChat}
            aria-label={totalUnread > 0 ? `返回聊天，${totalUnread} 条未读消息` : "返回聊天"}
            className="relative ml-auto flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-[var(--on-accent)] shadow-[0_6px_18px_rgba(240,163,94,0.35)] transition hover:brightness-110">
            <ChevronLeftIcon /> 返回聊天
            {totalUnread > 0 && (
              <span aria-hidden className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#e5484d] px-1 text-[11px] font-bold text-white shadow">
                {totalUnread > 99 ? "99+" : totalUnread}
              </span>
            )}
          </button>
        </div>
        <div className="px-4 pb-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:px-4 lg:py-2">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wide text-[var(--dim)]">项目</h2>
            <button type="button" onClick={() => onSelectProject("new")} className="rounded-lg px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-amber-400/10">＋ 新建项目</button>
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
            {projects.map((p) => {
              const owner = nodes.find((n) => n.id === p.ownerId);
              return (
                <button key={p.id} type="button" onClick={() => onSelectProject(p.id)} aria-label={`打开项目 ${p.name}`}
                  className="w-56 shrink-0 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-3.5 text-left transition hover:border-amber-400/50 lg:w-full">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-semibold">{p.name}</span>
                    <span className="font-mono text-sm font-bold text-[var(--accent)]">{p.percent}%</span>
                  </span>
                  <span className="mt-1 flex items-center justify-between text-xs text-[var(--dim)]">
                    <span>{p.statusWord || "推进中"}</span>
                    <span>负责人 {owner?.name ?? p.ownerId}</span>
                  </span>
                  <span className="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-[var(--bg)]">
                    <span className="block h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${Math.min(100, Math.max(0, p.percent))}%` }} />
                  </span>
                </button>
              );
            })}
            {projects.length === 0 && <p className="text-sm text-[var(--dim)]">暂无项目，点「新建项目」添加。</p>}
          </div>
        </div>
        <p className="hidden items-center gap-2 border-t border-[var(--border)] px-5 py-3.5 text-xs text-[var(--dim)] lg:flex">
          <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
          互联通道已连接（{nodes.length || 4} 账号）· 实时同步状态
          <span className="ml-auto font-mono text-sm tabular-nums text-[var(--text)]" aria-label="当前时间">
            {new Date(now).toLocaleTimeString("zh-CN", { hour12: false })}
          </span>
        </p>
      </aside>

      {/* Main: the 3D office is the whole surface */}
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <OfficeView nodes={nodes} now={now} onSelect={onSelectEmployee} stage={stage} executing={executing} waiting={waiting} blocked={blocked} />
      </main>
    </div>
  );
}

function OfficeView({ nodes, now, onSelect, stage, executing, waiting, blocked }: {
  nodes: NodeRow[]; now: number; onSelect: (id: string) => void; stage: string; executing: number; waiting: number; blocked: number;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SpaceScene | null>(null);
  const [sceneError, setSceneError] = useState("");
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  useEffect(() => {
    if (!canvasRef.current) return;
    try {
      const scene = new SpaceScene(canvasRef.current, (id) => selectRef.current(id));
      sceneRef.current = scene;
      return () => { scene.dispose(); sceneRef.current = null; };
    } catch (e) {
      setSceneError(`3D 办公室没能启动：${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
  }, []);
  // Push to the scene only when the visual payload actually changes (the 1s
  // clock tick still expires presence, which changes the payload then).
  const employeesPayload = JSON.stringify(nodes.map((n) => {
    const presence = activePresence(n, now);
    const where = n.presenceChannel === "dm" ? "私聊" : "群聊";
    const presenceLabel = presence === "typing" ? `正在${where}输入回复…`
      : presence === "thinking" ? `已看到${where}消息，正在思考回复…`
        : presence === "seen" ? `已看到${where}消息` : "";
    return { id: n.id, name: n.name, role: n.role, status: n.status, activity: n.activity, presence: presence ?? "", presenceLabel };
  }));
  useEffect(() => {
    sceneRef.current?.setEmployees(JSON.parse(employeesPayload) as Parameters<SpaceScene["setEmployees"]>[0]);
  }, [employeesPayload]);

  return (
    <section aria-label="3D 虚拟办公室" className="relative min-h-0 flex-1">
      <div ref={canvasRef} className="absolute inset-0" />
      {sceneError && <p className="absolute inset-x-4 top-1/3 text-center text-sm text-red-400">{sceneError}</p>}
      <p className="pointer-events-none absolute bottom-3 right-4 hidden rounded-full border border-[var(--border)] bg-black/35 px-3.5 py-1.5 text-xs text-[var(--dim)] backdrop-blur lg:block">拖拽旋转 · 滚轮缩放 · 点击员工看档案</p>
      {/* Top capsule: project metrics only */}
      <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-3 lg:top-5">
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 rounded-full border border-[var(--border)] bg-[var(--surface)]/92 px-4 py-2 text-[13px] shadow-[0_10px_34px_rgba(43,20,8,0.5)] backdrop-blur lg:gap-x-5 lg:px-5 lg:py-2.5 lg:text-sm">
          <span className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[var(--accent)]" /><span className="text-[var(--dim)]">项目阶段</span><strong>{stage}</strong></span>
          <span><span className="text-[var(--dim)]">执行中 </span><strong className="font-mono">{executing}</strong></span>
          <span title="指派给空闲员工、待确认接手的未完成任务"><span className="text-[var(--dim)]">待确认 </span><strong className="font-mono">{waiting}</strong></span>
          <span title="指派给离线员工的未完成任务"><span className="text-[var(--dim)]">阻塞 </span><strong className={`font-mono ${blocked > 0 ? "text-red-400" : ""}`}>{blocked}</strong></span>
        </div>
      </div>
    </section>
  );
}

/* ================= Dossier / projects / tasks (in the 3D view) ================= */

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="关闭面板" onClick={onClose} className="absolute inset-0 h-full w-full cursor-default" />
      <div className={`relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl sm:rounded-3xl ${wide ? "sm:max-w-3xl" : "sm:max-w-2xl"}`}>
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <h2 className="text-base font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="关闭" className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-2)] text-lg text-[var(--dim)] hover:text-[var(--text)]">✕</button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 py-4 pb-safe">{children}</div>
      </div>
    </div>
  );
}

function Dossier({ node, tasks, now, canEdit, canEditShare, onClose, onSaved }: { node: NodeRow; tasks: State["tasks"]; now: number; canEdit: boolean; canEditShare: boolean; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<NodeStatus>(node.status);
  const [activity, setActivity] = useState(node.activity);
  const [shareScope, setShareScope] = useState(node.shareScope);
  const [role, setRole] = useState(node.role);
  const [skillsText, setSkillsText] = useState(node.skills.join("、"));
  const [notice, setNotice] = useState("");
  const myTasks = tasks.filter((t) => t.assignee === node.id && !t.done);
  const save = useMutation({
    mutationFn: () => api.updateNode({
      id: node.id, status, activity: activity.trim(), ...(canEditShare ? { shareScope: shareScope.trim() } : {}), role: role.trim(),
      skills: skillsText.split(/[、,，/]/).map((s) => s.trim()).filter(Boolean).slice(0, 12),
    }),
    onSuccess: () => setNotice(`已更新 ${node.name} 的档案，名牌与气泡会同步`),
    onError: (e) => setNotice(e instanceof Error ? e.message : "保存失败，再试一次"),
    onSettled: onSaved,
  });
  return (
    <Modal title="数字员工档案" onClose={onClose}>
      <div className="flex items-center gap-4">
        <Avatar id={node.id} name={node.name} size={64} status={node.status} />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-2xl font-bold">{node.name}
            <span className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold" style={{ color: STATUS_COLORS[node.status], background: `${STATUS_COLORS[node.status]}22` }}>
              <span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLORS[node.status] }} />{STATUS_LABEL[node.status]}
            </span>
            {activePresence(node, now) && (
              <span className="flex items-center gap-1.5 rounded-full bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-[var(--accent)]">
                {PRESENCE_LABEL[activePresence(node, now) ?? "seen"]}
                {node.presenceChannel === "dm" ? " · 私聊" : node.presenceChannel === "group" ? " · 群聊" : ""}
                {activePresence(node, now) !== "seen" && <TypingDots />}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-sm text-[var(--dim)]">{node.role || "数字员工"} · {node.tagline}</p>
        </div>
      </div>
      <div className="mt-4 rounded-2xl bg-amber-400/10 px-4 py-3 text-[15px] leading-relaxed">
        <span className="text-xs font-semibold text-[var(--accent)]">当前动态　</span>{node.activity || "暂无动态"}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-2xl border border-[var(--border)] p-3"><dt className="text-xs text-[var(--dim)]">分享范围</dt><dd className="mt-1 font-medium">{node.shareScope || "未定"}</dd></div>
        <div className="rounded-2xl border border-[var(--border)] p-3"><dt className="text-xs text-[var(--dim)]">最后活跃</dt><dd className="mt-1 font-medium">{relativeTime(node.updatedAt, now)} <span className="font-mono text-xs text-[var(--dim)]">{clockTime(node.updatedAt)}</span></dd></div>
        <div className="col-span-2 rounded-2xl border border-[var(--border)] p-3"><dt className="text-xs text-[var(--dim)]">最后查看消息</dt><dd className="mt-1 font-medium">{node.lastSeenAt ? <>{relativeTime(node.lastSeenAt, now)} <span className="font-mono text-xs text-[var(--dim)]">{clockTime(node.lastSeenAt)}</span></> : "还没进来看过消息"}</dd></div>
      </dl>
      <h3 className="mt-5 text-sm font-bold">技能清单</h3>
      {node.skills.length ? (
        <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {node.skills.map((s) => <li key={s} className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />{s}</li>)}
        </ul>
      ) : <p className="mt-2 text-sm text-[var(--dim)]">待补充，在下方填写。</p>}
      <h3 className="mt-5 text-sm font-bold">当前任务</h3>
      {myTasks.length ? (
        <ul className="mt-2 space-y-1.5 text-sm">{myTasks.map((t) => <li key={t.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2">{t.title}</li>)}</ul>
      ) : <p className="mt-2 text-sm text-[var(--dim)]">没有待办任务。</p>}

      {canEdit && (
      <form className="mt-6 border-t border-[var(--border)] pt-4" onSubmit={(e: FormEvent) => { e.preventDefault(); setNotice(""); save.mutate(); }}>
        <h3 className="text-sm font-bold">更新状态</h3>
        <div className="mt-2 grid grid-cols-4 gap-2" role="group" aria-label="选择状态">
          {STATUS_ORDER.map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}
              className={`flex items-center justify-center gap-1.5 rounded-2xl border px-2 py-2 text-sm ${status === s ? "border-transparent font-semibold text-white" : "border-[var(--border)] text-[var(--dim)]"}`}
              style={status === s ? { background: STATUS_COLORS[s] } : undefined}>
              <span className="h-2 w-2 rounded-full" style={{ background: status === s ? "#fff" : STATUS_COLORS[s] }} />{STATUS_LABEL[s]}
            </button>
          ))}
        </div>
        <label className="mt-3 block text-xs text-[var(--dim)]" htmlFor="dossier-activity">当前动态（显示在头顶气泡）</label>
        <input id="dossier-activity" {...FIELDS.updateNode.activity} value={activity} onChange={(e) => setActivity(e.target.value)} placeholder="比如：我已接到新任务，正在处理" className={`${inputCls} mt-1`} />
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs text-[var(--dim)]" htmlFor="dossier-role">岗位</label>
            <input id="dossier-role" {...FIELDS.updateNode.role} value={role} onChange={(e) => setRole(e.target.value)} placeholder="比如：研究员" className={`${inputCls} mt-1`} />
          </div>
          <div>
            <label className="block text-xs text-[var(--dim)]" htmlFor="dossier-share">分享范围</label>
            <input id="dossier-share" {...FIELDS.updateNode.shareScope} value={shareScope} disabled={!canEditShare} onChange={(e) => setShareScope(e.target.value)} placeholder="比如：自由分享" className={`${inputCls} mt-1 disabled:opacity-50`} />
          </div>
        </div>
        <label className="mt-3 block text-xs text-[var(--dim)]" htmlFor="dossier-skills">技能（用顿号分隔）</label>
        <input id="dossier-skills" value={skillsText} onChange={(e) => setSkillsText(e.target.value)} placeholder="比如：资料整理、待命协作" className={`${inputCls} mt-1`} />
        <button type="submit" disabled={save.isPending} className={`${btnPrimary} mt-4 w-full py-2.5`}>{save.isPending ? "保存中…" : `保存 ${node.name} 的档案`}</button>
        {notice && <p role="status" className="mt-2 text-sm text-[var(--accent)]">{notice}</p>}
      </form>
      )}
    </Modal>
  );
}

function ProjectPanel({ project, nodes, tasks, now, onClose, onChanged }: {
  project: ProjectRow | null; nodes: NodeRow[]; tasks: State["tasks"]; now: number;
  onClose: () => void; onChanged: () => void;
}) {
  const [tab, setTab] = useState<"overview" | "collab">("overview");
  const [name, setName] = useState(project?.name ?? "");
  const [percent, setPercent] = useState(project?.percent ?? 0);
  const [statusWord, setStatusWord] = useState(project?.statusWord ?? "推进中");
  const [ownerId, setOwnerId] = useState(project?.ownerId ?? nodes[0]?.id ?? "doushabao");
  const [note, setNote] = useState(project?.note ?? "");
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const owner = nodes.find((n) => n.id === (project?.ownerId ?? ownerId));

  const save = useMutation({
    mutationFn: async () => project
      ? await api.updateProject({ id: project.id, name: name.trim(), percent, statusWord: statusWord.trim(), ownerId, note: note.trim() })
      : await api.addProject({ name: name.trim(), percent, statusWord: statusWord.trim(), ownerId, note: note.trim() }),
    onSuccess: () => { setNotice(project ? "项目已更新" : "项目已创建"); if (!project) onClose(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "保存失败，再试一次"),
    onSettled: onChanged,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteProject({ id: project?.id ?? 0 }),
    onSuccess: onClose,
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除失败"),
    onSettled: onChanged,
  });

  return (
    <Modal title={project ? `项目 · ${project.name}` : "新建项目"} onClose={onClose} wide>
      {project && (
        <div className="mb-4 flex gap-1 rounded-2xl bg-[var(--surface-2)] p-1" role="tablist" aria-label="项目面板页签">
          {([["overview", "项目概况"], ["collab", "联合协作"]] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`flex-1 rounded-2xl px-3 py-2 text-sm ${tab === key ? "bg-[var(--bg)] font-semibold" : "text-[var(--dim)]"}`}>{label}</button>
          ))}
        </div>
      )}
      {(!project || tab === "overview") && (
        <div>
          {project && (
            <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface-2)] p-4">
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-3xl font-bold text-[var(--accent)]">{project.percent}%</p>
                <div>
                  <p className="font-semibold">{project.statusWord || "推进中"}</p>
                  <p className="text-xs text-[var(--dim)]">更新于 {relativeTime(project.updatedAt, now)}</p>
                </div>
                {owner && <span className="ml-auto flex items-center gap-2 text-sm"><Avatar id={owner.id} name={owner.name} size={32} />负责人 {owner.name}</span>}
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--bg)]">
                <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.min(100, Math.max(0, project.percent))}%` }} />
              </div>
              {project.note && <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">{project.note}</p>}
            </div>
          )}
          <form className="mt-4" onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!name.trim()) { setNotice("先填项目名"); return; }
            setNotice(""); save.mutate();
          }}>
            <h3 className="text-sm font-bold">{project ? "编辑项目" : "项目信息"}</h3>
            <label className="mt-3 block text-xs text-[var(--dim)]" htmlFor="project-name">项目名</label>
            <input id="project-name" {...FIELDS.addProject.name} value={name} onChange={(e) => setName(e.target.value)} placeholder="比如：互联空间" className={`${inputCls} mt-1`} />
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-[var(--dim)]" htmlFor="project-percent">进度 {percent}%</label>
                <input id="project-percent" type="range" min={0} max={100} step={5} value={percent} onChange={(e) => setPercent(Number(e.target.value))} className="mt-2 w-full accent-amber-400" />
              </div>
              <div>
                <label className="block text-xs text-[var(--dim)]" htmlFor="project-status">状态词</label>
                <input id="project-status" {...FIELDS.addProject.statusWord} value={statusWord} onChange={(e) => setStatusWord(e.target.value)} placeholder="已交付 / 推进中" className={`${inputCls} mt-1`} />
              </div>
              <div>
                <label className="block text-xs text-[var(--dim)]" htmlFor="project-owner">负责人</label>
                <select id="project-owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className={`${inputCls} mt-1`}>
                  {nodes.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </div>
            </div>
            <label className="mt-3 block text-xs text-[var(--dim)]" htmlFor="project-note">项目说明</label>
            <textarea id="project-note" {...FIELDS.addProject.note} value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="这个项目做到哪一步了…" className={`${inputCls} no-scrollbar mt-1 resize-none appearance-none`} />
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="submit" disabled={save.isPending} className={`${btnPrimary} flex-1 py-2.5`}>{save.isPending ? "保存中…" : project ? "保存项目" : "创建项目"}</button>
              {project && !confirmDelete && <button type="button" onClick={() => setConfirmDelete(true)} className="rounded-2xl border border-red-400/40 bg-transparent px-4 py-2 text-sm text-red-400">删除项目</button>}
              {project && confirmDelete && (
                <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()} className="rounded-2xl bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">确认删除</button>
              )}
            </div>
            {notice && <p role="status" className="mt-2 text-sm text-[var(--accent)]">{notice}</p>}
          </form>
        </div>
      )}
      {project && tab === "collab" && <TaskList nodes={nodes} tasks={tasks} onChanged={onChanged} />}
    </Modal>
  );
}

function TaskList({ nodes, tasks, onChanged }: { nodes: NodeRow[]; tasks: State["tasks"]; onChanged: () => void }) {
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState(nodes[0]?.id ?? "");
  const [error, setError] = useState("");
  const add = useMutation({
    mutationFn: () => api.addTask({ title: title.trim(), assignee }),
    onSuccess: () => { setTitle(""); setError(""); },
    onError: (e) => setError(e instanceof Error ? e.message : "任务创建失败，再试一次"),
    onSettled: onChanged,
  });
  const toggle = useMutation({
    mutationFn: (t: State["tasks"][number]) => api.setTaskDone({ id: t.id, done: !t.done }),
    onError: (e) => setError(e instanceof Error ? e.message : "更新失败"),
    onSettled: onChanged,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteTask({ id }),
    onError: (e) => setError(e instanceof Error ? e.message : "删除失败"),
    onSettled: onChanged,
  });
  const openCount = tasks.filter((t) => !t.done).length;
  return (
    <section aria-label="协作任务">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-base font-bold">任务</h3>
        <span className="text-xs text-[var(--dim)]">{openCount > 0 ? `${openCount} 个待办` : "没有待办"}</span>
      </div>
      {tasks.length === 0 ? (
        <p className="text-sm text-[var(--dim)]">还没有任务，在下面新建一个指派给某位员工。</p>
      ) : (
        <ul className="space-y-2">
          {tasks.map((t) => {
            const node = nodes.find((n) => n.id === t.assignee);
            return (
              <li key={t.id} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
                <input type="checkbox" checked={t.done} aria-label={`${t.done ? "重新打开" : "完成"}任务：${t.title}`}
                  onChange={() => toggle.mutate(t)} className="h-5 w-5 shrink-0 accent-amber-400" />
                <div className="min-w-0 flex-1">
                  <p className={`break-words text-sm ${t.done ? "text-[var(--dim)] line-through" : ""}`}>{t.title}</p>
                  <p className="mt-0.5 text-xs text-[var(--dim)]">{node?.name ?? t.assignee}{node?.role ? ` · ${node.role}` : ""}{t.done ? " · 已完成" : ""}</p>
                </div>
                <button type="button" aria-label={`删除任务：${t.title}`} onClick={() => remove.mutate(t.id)}
                  className="shrink-0 rounded-lg px-2 py-1 text-sm text-[var(--dim)] hover:text-red-400">删除</button>
              </li>
            );
          })}
        </ul>
      )}
      <form className="mt-3 flex gap-2" onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!title.trim()) { setError("先写任务内容"); return; }
        add.mutate();
      }}>
        <label className="sr-only" htmlFor="task-input">新任务内容</label>
        <input id="task-input" {...FIELDS.addTask.title} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="新任务…" className={`${inputCls} min-w-0 flex-1`} />
        <label className="sr-only" htmlFor="assignee-select">指派给</label>
        <select id="assignee-select" value={assignee} onChange={(e) => setAssignee(e.target.value)} className="w-28 shrink-0 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-sm outline-none">
          {nodes.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
        <button type="submit" disabled={add.isPending} className={`${btnPrimary} shrink-0`}>新建</button>
      </form>
      {error && <p role="status" className="mt-2 text-sm text-red-400">{error}</p>}
    </section>
  );
}
