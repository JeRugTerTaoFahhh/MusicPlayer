export type Shortcut = "toggle" | "next" | "previous" | "back" | "forward" | "louder" | "quieter" | "mute" | "search";

interface Press {
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}
export type Focus = "typing" | "control" | "page";

const withCtrl: Record<string, Shortcut> = { ArrowRight: "next", ArrowLeft: "previous", ArrowUp: "louder", ArrowDown: "quieter", KeyM: "mute", KeyF: "search" };
const withShift: Record<string, Shortcut> = { ArrowRight: "forward", ArrowLeft: "back" };

/** Reads the place of a key, not its letter, so a Thai layout works too. */
export function shortcutFor(press: Press, focus: Focus): Shortcut | undefined {
  if (focus === "typing" || press.altKey || press.metaKey) return undefined;
  if (press.ctrlKey) return press.shiftKey ? undefined : withCtrl[press.code];
  if (press.shiftKey) return withShift[press.code];
  // Space already presses a button that has focus.
  return press.code === "Space" && focus === "page" ? "toggle" : undefined;
}
