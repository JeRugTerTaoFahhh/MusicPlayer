import { listen } from "@tauri-apps/api/event";
import { api } from "../app/api";
import { actions, fromPlayer, useStore } from "../app/store";

interface Player {
  loadVideoById(video: { videoId: string; startSeconds: number }): void;
  cueVideoById(video: { videoId: string; startSeconds: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(volume: number): void;
  unMute(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  destroy(): void;
}
interface Event {
  data: number;
}
interface Api {
  Player: new (element: HTMLElement, options: object) => Player;
}
declare global {
  interface Window {
    YT?: Api;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const ENDED = 0;
const PLAYING = 1;
const BUFFERING = 3;
const PAUSED = 2;
const CUED = 5;

let loadingApi: Promise<Api> | undefined;
function loadApi(): Promise<Api> {
  loadingApi ??= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => {
      script.remove();
      loadingApi = undefined;
      reject({ kind: "network" });
    };
    document.head.append(script);
  });
  return loadingApi;
}

export interface Request {
  videoId: string;
  seconds: number;
  play: boolean;
}

let player: Player | undefined;
let ready = false;
let minimized = false;
let resumeWhenRestored = false;
/** The user pressed pause before the song had begun. */
let pausedEarly = false;

/** Creates the app's only YouTube player inside `host`. Returns a function that destroys it. */
export function mount(host: HTMLElement, first: () => Request): () => void {
  let cancelled = false;
  pausedEarly = false;
  let ticking: number | undefined;

  const save = () => {
    const { player: view } = useStore.getState();
    if (view.currentId !== null) void api.saveProgress(view.currentId, player!.getCurrentTime() * 1000, view.wantsPlay);
  };
  const tick = () => {
    fromPlayer.progress(player!.getCurrentTime(), player!.getDuration());
    save();
  };
  // The IFrame API has no time event, so ask once a second, and only while music plays.
  const setTicking = (on: boolean) => {
    clearInterval(ticking);
    ticking = on ? window.setInterval(tick, 1000) : undefined;
  };

  loadApi().then(
    (YT) => {
      if (cancelled) return;
      const element = document.createElement("div");
      host.replaceChildren(element);
      const request = first();
      player = new YT.Player(element, {
        width: "100%",
        height: "100%",
        videoId: request.videoId,
        playerVars: { autoplay: request.play ? 1 : 0, start: Math.floor(request.seconds), playsinline: 1, origin: location.origin },
        events: {
          onReady() {
            ready = true;
            player!.setVolume(useStore.getState().player.volume);
            const latest = first();
            if (latest !== request) load(latest);
            else if (!request.play && useStore.getState().player.wantsPlay) player!.playVideo();
          },
          onStateChange({ data }: Event) {
            setTicking(data === PLAYING);
            if (data === PLAYING) {
              if (minimized) return pauseForMinimize();
              if (pausedEarly) return player!.pauseVideo();
              fromPlayer.playback("playing");
              tick();
            } else if (data === PAUSED) {
              fromPlayer.paused(!minimized);
              tick();
            } else if (data === CUED) {
              fromPlayer.paused(false);
            } else if (data === ENDED) {
              void actions.next(true);
            }
          },
          onError: ({ data }: Event) => void fromPlayer.failed(data),
          onAutoplayBlocked() {
            const { currentId } = useStore.getState().player;
            fromPlayer.blocked(play);
            if (currentId !== null) void api.saveProgress(currentId, request.seconds * 1000, false);
          },
        },
      });
    },
    () => fromPlayer.unavailable(),
  );

  return () => {
    cancelled = true;
    resumeWhenRestored = false;
    setTicking(false);
    player?.destroy();
    player = undefined;
    ready = false;
    host.replaceChildren();
  };
}

export function load({ videoId, seconds, play }: Request) {
  pausedEarly = false;
  if (!ready) return;
  const video = { videoId, startSeconds: seconds };
  if (play) player!.loadVideoById(video);
  else player!.cueVideoById(video);
}

export function play() {
  pausedEarly = false;
  if (ready) player!.playVideo();
  else fromPlayer.loading();
}

export function pause() {
  const { playback, player: view, seconds } = useStore.getState();
  if (playback === "loading") {
    pausedEarly = true;
    fromPlayer.paused(true);
    if (view.currentId !== null) void api.saveProgress(view.currentId, seconds * 1000, false);
  }
  if (ready) player!.pauseVideo();
}

export function seek(seconds: number) {
  if (!ready) return;
  player!.seekTo(seconds, true);
  fromPlayer.progress(seconds, player!.getDuration());
}

export function setVolume(volume: number) {
  if (!ready) return;
  player!.unMute();
  player!.setVolume(volume);
}

function pauseForMinimize() {
  resumeWhenRestored = true;
  player!.pauseVideo();
}

// YouTube may only play while its player is on screen.
void listen<boolean>("minimized", ({ payload }) => {
  if (payload === minimized) return;
  minimized = payload;
  if (!ready) return;
  if (minimized && [PLAYING, BUFFERING].includes(player!.getPlayerState())) pauseForMinimize();
  else if (!minimized && resumeWhenRestored) {
    resumeWhenRestored = false;
    player!.playVideo();
  }
});
