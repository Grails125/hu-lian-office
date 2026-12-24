export type ChatLocation = {
  view: "chat" | "office";
  conv: string;
  mobileChatOpen: boolean;
};

const initial: ChatLocation = { view: "chat", conv: "group", mobileChatOpen: false };
const prefix = "hu-lian-office:location:v1:";

// Only user navigation writes this value. Polling, unread counts and
// temporary gaps in the query cache must never overwrite the selection.
export function readLocation(viewerId: string | null, store?: Pick<Storage, "getItem">): ChatLocation {
  if (!viewerId) return initial;
  try {
    const saved = JSON.parse((store ?? window.sessionStorage).getItem(prefix + viewerId) ?? "null");
    if (saved && (saved.view === "chat" || saved.view === "office")
      && typeof saved.conv === "string" && saved.conv.length > 0 && saved.conv.length <= 40
      && typeof saved.mobileChatOpen === "boolean") {
      return { view: saved.view, conv: saved.conv, mobileChatOpen: saved.mobileChatOpen };
    }
  } catch { /* Embedded browser may block storage or contain older data. */ }
  return initial;
}

export function saveLocation(viewerId: string | null, location: ChatLocation, store?: Pick<Storage, "setItem">) {
  if (!viewerId) return;
  try {
    (store ?? window.sessionStorage).setItem(prefix + viewerId, JSON.stringify(location));
  } catch { /* React state still handles in-page navigation. */ }
}
