import { listen } from "@tauri-apps/api/event";
import { shortcutFor, type Focus, type Shortcut } from "../app/shortcuts";
import { actions, currentTrack, useStore } from "../app/store";
import { isMini } from "../app/window";
import * as transport from "./transport";

const SEEK_SECONDS = 10;
const VOLUME_STEP = 5;

function focusOf(target: Element): Focus {
  if (target.matches("input:not([type=range], [type=checkbox]), textarea, [contenteditable]")) return "typing";
  // A button that was only clicked keeps focus without showing it. There, Space is meant for the song.
  return target.matches("button, a, input[type=checkbox]") && target.matches(":focus-visible") ? "control" : "page";
}

function skip(by: number) {
  const { seconds, duration, playback } = useStore.getState();
  if (playback !== "stopped" && duration > 0) transport.seek(Math.max(0, Math.min(duration - 1, seconds + by)));
}
const louder = (by: number) => transport.setVolume(Math.max(0, Math.min(100, useStore.getState().player.volume + by)));

const run: Record<Shortcut, () => void> = {
  toggle: transport.toggle,
  next: () => void actions.next(),
  previous: () => void actions.previous(),
  back: () => skip(-SEEK_SECONDS),
  forward: () => skip(SEEK_SECONDS),
  louder: () => louder(VOLUME_STEP),
  quieter: () => louder(-VOLUME_STEP),
  mute: transport.toggleMute,
  search() {
    if (isMini) return;
    actions.go("library");
    setTimeout(() => document.querySelector<HTMLInputElement>("main input[type=search]")?.focus());
  },
};

const mediaKeys: Record<string, () => void> = { play: transport.play, pause: transport.pause, next: run.next, previous: run.previous };

export function startKeys() {
  // Before the page sees the key, so a focused slider or list does not move as well.
  window.addEventListener("keydown", (event) => {
    // The browser's own search bar could cover the player.
    if (event.code === "F3" || (event.ctrlKey && event.code === "KeyF")) event.preventDefault();
    const shortcut = shortcutFor(event, focusOf(event.target as Element));
    if (!shortcut) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && ["toggle", "mute", "next", "previous"].includes(shortcut)) return;
    if (["toggle", "next", "previous"].includes(shortcut) && !currentTrack(useStore.getState())) return;
    run[shortcut]();
  }, true);
  void listen<string>("media-key", ({ payload }) => mediaKeys[payload]?.());
}
