import { actions, currentTrack, isLocal, useStore } from "../app/store";
import * as youtube from "./youtube";

/** Local files are played by Rust, everything else by the YouTube player. */
const local = () => {
  const track = currentTrack(useStore.getState());
  return track !== undefined && isLocal(track);
};

export const play = () => (local() ? void actions.localPlay() : youtube.play());
export const pause = () => (local() ? void actions.localPause() : youtube.pause());
export function toggle() {
  const { playback } = useStore.getState();
  if (playback === "playing" || playback === "loading") pause();
  else if (playback === "paused") play();
}
export const seek = (seconds: number) => (local() ? void actions.localSeek(seconds) : youtube.seek(seconds));
export function setVolume(volume: number) {
  actions.setVolume(volume);
  youtube.setVolume(volume);
}

let beforeMute = 70;
export function toggleMute() {
  const { volume } = useStore.getState().player;
  if (volume > 0) beforeMute = volume;
  setVolume(volume > 0 ? 0 : beforeMute);
}
