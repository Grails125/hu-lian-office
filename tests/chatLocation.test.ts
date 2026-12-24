import { expect, test } from "bun:test";
import { readLocation, saveLocation } from "../client/src/chatLocation";

test("a reload restores the selected conversation per viewer and respects an explicit back action", () => {
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const initial = readLocation("a", store);
  expect(initial.mobileChatOpen).toBe(false);
  const dm = { ...initial, conv: "littel-marlene", mobileChatOpen: true };
  saveLocation("a", dm, store);
  expect(readLocation("a", store)).toEqual(dm);
  expect(readLocation("b", store)).toEqual(initial);
  saveLocation("a", { ...dm, mobileChatOpen: false }, store);
  expect(readLocation("a", store)).toEqual({ ...dm, mobileChatOpen: false });
  saveLocation("a", { ...initial, mobileChatOpen: true }, store);
  expect(readLocation("a", store)).toEqual({ ...initial, mobileChatOpen: true });
});

test("storage unavailable or corrupt falls back to the conversation list", () => {
  const store = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
  };
  const initial = readLocation(null, store);
  expect(readLocation("a", store)).toEqual(initial);
  expect(readLocation("a", { getItem: () => "{" })).toEqual(initial);
  expect(() => saveLocation("a", initial, store)).not.toThrow();
});
