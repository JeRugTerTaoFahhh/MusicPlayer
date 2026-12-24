import assert from "node:assert/strict";
import { test } from "node:test";
import { shortcutFor, type Focus } from "./shortcuts.ts";

const press = (keys: string, focus: Focus = "page") => {
  const parts = keys.split("+");
  return shortcutFor({ code: parts.at(-1)!, ctrlKey: parts.includes("Ctrl"), shiftKey: parts.includes("Shift"), altKey: parts.includes("Alt"), metaKey: false }, focus);
};

test("each shortcut has its own keys", () => {
  assert.deepEqual(["Space", "Ctrl+ArrowRight", "Shift+ArrowLeft", "Ctrl+KeyM"].map((k) => press(k)), ["toggle", "next", "back", "mute"]);
  assert.deepEqual(["ArrowRight", "KeyM", "Ctrl+Shift+KeyM", "Ctrl+Alt+ArrowUp", "Ctrl+Space"].map((k) => press(k)), Array(5).fill(undefined));
});

test("nothing happens while typing", () => {
  assert.deepEqual(["Space", "Ctrl+ArrowLeft", "Shift+ArrowLeft", "Ctrl+KeyF"].map((k) => press(k, "typing")), Array(4).fill(undefined));
});

test("space is left to a button that has focus", () => {
  assert.equal(press("Space", "control"), undefined);
  assert.equal(press("Ctrl+ArrowRight", "control"), "next");
});
