import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { startLook } from "../theme/look";
import { api, explain, type Answer, type Columns, type Discord, type ImportSummary, type InboxItem, type InboxView, type LocalProblem, type PlayerView, type Playlist, type Question, type Repeat, type Sheet, type SpotifySummary, type Status, type Track } from "./api";
import { isMini } from "./window";

export type Page = "now" | "library" | "inbox" | "playlists" | "theme" | "settings";
/** Something that takes the library's place: a step of a Spotify import, or choosing another clip. */
export type Task = "columns" | "spotify" | "review" | "clip" | null;
type Playback = "loading" | "playing" | "paused" | "stopped";
/** Why nothing plays: no other song to move on to, five failures in a row, no connection, YouTube refusing the app, or a song without a clip. */
type Halt = "clip" | "nowhere" | "failures" | "network" | "refused";
interface Offer {
  label: string;
  run: () => void;
}

interface Store {
  page: Page;
  tracks: Track[];
  byId: Map<number, Track>;
  player: PlayerView;
  imports: ImportSummary[];
  inbox: InboxView;
  spotify: SpotifySummary | null;
  spotifyProblem: string;
  sheet: Sheet | null;
  task: Task;
  playlists: Playlist[];
  openPlaylist: number | null;
  hasApiKey: boolean;
  autostart: boolean;
  discord: Discord;
  playback: Playback;
  seconds: number;
  duration: number;
  halt: Halt;
  notice: string;
  /** What can be done about the notice. */
  offer: Offer | null;
  /** The song that needs another clip. */
  clipFor: number | null;
  /** Changes whenever the player should load `player.currentId` afresh. */
  loadId: number;
}

export const useStore = create<Store>(() => ({
  page: "now",
  tracks: [],
  byId: new Map(),
  player: { entries: [], currentId: null, positionMs: 0, volume: 70, shuffle: false, repeat: "off", wantsPlay: false },
  imports: [],
  inbox: { items: [], waiting: 0, capture: true, addAtOnce: false, playlist: null, paired: false, listening: true, problem: null },
  spotify: null,
  spotifyProblem: "",
  sheet: null,
  task: null,
  playlists: [],
  openPlaylist: null,
  hasApiKey: false,
  autostart: false,
  discord: { id: "", on: false, link: "off" },
  playback: "paused",
  seconds: 0,
  duration: 0,
  halt: "nowhere",
  notice: "",
  offer: null,
  clipFor: null,
  loadId: 0,
}));

const { getState: get, setState: set } = useStore;

export const currentTrack = (s: Store): Track | undefined => {
  const entry = s.player.entries.find((e) => e.id === s.player.currentId);
  return entry && s.byId.get(entry.trackId);
};

/** Added from Spotify without searching YouTube, so there is nothing to play yet. */
export const lacksClip = (track: Track) => track.status === "no_clip";
export const isLocal = (track: Track) => track.videoId === null && !lacksClip(track);
const originText = (track: Track) => (lacksClip(track) ? "ยังไม่มีคลิป" : isLocal(track) ? "ไฟล์ในเครื่อง" : "YouTube");
export const byline = (track: Track) => [track.artist, originText(track)].filter(Boolean).join(", ");

const setTracks = (tracks: Track[]) => set({ tracks, byId: new Map(tracks.map((t) => [t.id, t])) });

/** After songs changed in Rust. A current song that just got its clip can be played. */
async function refreshTracks() {
  const before = currentTrack(get());
  setTracks(await api.tracks());
  const after = currentTrack(get());
  if (before && after && lacksClip(before) && !lacksClip(after)) load({ ...get().player, positionMs: 0, wantsPlay: false });
}

let noticeTimer: number | undefined;
/** Shows a message for a few seconds, or until the song plays if `stays`. */
function say(notice: string, offer: Offer | null = null, stays = false) {
  clearTimeout(noticeTimer);
  set({ notice, offer });
  noticeTimer = notice && !stays ? window.setTimeout(() => say(""), offer ? 15000 : 8000) : undefined;
}

function halt(halt: Halt) {
  set({ playback: "stopped", halt });
}

/** Runs an action and shows what to do if it fails. */
async function attempt(action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    say(explain(error));
  }
}

const setStatus = (id: number, status: Status) => setTracks(get().tracks.map((t) => (t.id === id ? { ...t, status } : t)));

/** Applies a new player state and loads its current song from the start or saved position. */
function load(player: PlayerView) {
  set((s) => ({ player, loadId: s.loadId + 1, seconds: player.positionMs / 1000, duration: 0, playback: player.wantsPlay ? "loading" : "paused" }));
  const track = currentTrack(get());
  if (track && lacksClip(track)) return halt("clip");
  // Rust has already started a local file by the time it reports one.
  if (track && isLocal(track) && player.wantsPlay) {
    set({ playback: "playing" });
    if (track.status !== "ok") setStatus(track.id, "ok");
  }
}

/** Applies a queue change. The current song is reloaded only if it was replaced. */
function update(player: PlayerView) {
  if (player.currentId === get().player.currentId) set({ player });
  else load(player);
}

const playing = (action: () => Promise<PlayerView>) => attempt(async () => { say(""); load(await action()); });
const changing = (action: () => Promise<Playlist[]>) => attempt(async () => set({ playlists: await action() }));
const editing = (action: () => Promise<PlayerView>) => attempt(async () => update(await action()));

export const actions = {
  go(page: Page) {
    if (isMini) void attempt(api.showMain);
    else set({ page, openPlaylist: null, task: null });
  },
  openPlaylist: (id: number | null) => set({ openPlaylist: id }),
  showMini: () => attempt(api.showMini),
  showMain: () => attempt(api.showMain),

  playFrom(tracks: number[], index: number) {
    const track = get().byId.get(tracks[index]!);
    if (track && lacksClip(track)) return actions.chooseClip(track);
    void playing(() => api.playTracks(tracks, index));
  },
  playAll(tracks: number[]) {
    const first = tracks.findIndex((id) => !lacksClip(get().byId.get(id)!));
    if (first < 0) return say("เพลงในเพลย์ลิสต์นี้ยังไม่มีคลิป กดที่เพลงเพื่อเลือก");
    void actions.playFrom(tracks, first);
  },
  localPlay: () => playing(api.localPlay),
  localPause: () => playing(api.localPause),
  localSeek: (seconds: number) => playing(() => api.localSeek(seconds * 1000)),
  jump(entryId: number) {
    const track = get().byId.get(get().player.entries.find((e) => e.id === entryId)?.trackId ?? -1);
    if (track && lacksClip(track)) return actions.chooseClip(track);
    void playing(() => api.queueJump(entryId));
  },
  next: (ended = false) =>
    attempt(async () => {
      say("");
      const before = get().player.currentId;
      const player = await api.next(ended);
      // An unchanged position means the queue had nowhere to go.
      if (!ended && player.currentId === before && player.positionMs > 0) return say("ไม่มีเพลงถัดไปในคิว");
      load(player);
    }),
  previous: () => playing(() => api.previous()),
  /** Tries the song that stopped playback once more. */
  retry() {
    const { halt, player, seconds } = get();
    say("");
    if (halt === "network") load({ ...player, positionMs: seconds * 1000, wantsPlay: true });
    else if (player.currentId !== null) void actions.jump(player.currentId);
  },

  chooseClip(track: Track) {
    if (isMini) return void attempt(api.showMain);
    say("");
    set({ page: "library", openPlaylist: null, task: "clip", clipFor: track.id });
  },
  /** Errors are for the caller to show. */
  async replaceClip(track: Track, url: string) {
    setTracks(await api.replaceClip(track.id, url));
    set({ task: null });
    if (get().spotify) set({ spotify: await api.spotifySummary() });
    const { player } = get();
    const current = currentTrack(get())?.id === track.id;
    if (current) load({ ...player, positionMs: 0, wantsPlay: false });
    say(`${lacksClip(track) ? "เลือกคลิปให้" : "เปลี่ยนคลิปของ"} "${track.title}" แล้ว`, {
      label: "เล่นเพลงนี้",
      run: () => (current ? void actions.jump(player.currentId!) : void playing(async () => { await api.queueAdd(track.id, true); return api.next(false); })),
    });
  },

  enqueue: (track: Track, next: boolean) =>
    editing(async () => {
      const player = await api.queueAdd(track.id, next);
      say(next ? `จะเล่น "${track.title}" เป็นเพลงถัดไป` : `เพิ่ม "${track.title}" ท้ายคิวแล้ว`);
      return player;
    }),
  dequeue: (entryId: number) => editing(() => api.queueRemove(entryId)),
  clearQueue: () => editing(() => api.queueClear()),
  setShuffle: (on: boolean) => editing(() => api.setShuffle(on)),
  setRepeat: (mode: Repeat) => editing(() => api.setRepeat(mode)),

  setVolume(volume: number) {
    set((s) => ({ player: { ...s.player, volume } }));
    void attempt(() => api.setVolume(volume));
  },
  deleteTracks: (gone: Track[]) =>
    editing(async () => {
      const ids = new Set(gone.map((t) => t.id));
      const player = await api.deleteTracks([...ids]);
      setTracks(get().tracks.filter((t) => !ids.has(t.id)));
      if (get().spotify) set({ spotify: await api.spotifySummary() });
      set({ playlists: get().playlists.map((p) => ({ ...p, trackIds: p.trackIds.filter((id) => !ids.has(id)) })) });
      say(`ลบ ${gone.length === 1 ? `"${gone[0]!.title}" ` : `${gone.length} เพลง`}ออกจากคลังแล้ว${gone.some(isLocal) ? " ไฟล์ในเครื่องยังอยู่" : ""}`);
      return player;
    }),

  createPlaylist: (name: string, track?: Track) =>
    changing(async () => {
      const playlists = await api.playlistCreate(name, track?.id ?? null);
      if (track) say(`เพิ่ม "${track.title}" ใน "${name}" แล้ว`);
      return playlists;
    }),
  renamePlaylist: (id: number, name: string) => changing(() => api.playlistRename(id, name)),
  deletePlaylist: (id: number) => changing(async () => { const rest = await api.playlistDelete(id); set({ openPlaylist: null }); return rest; }),
  movePlaylist(playlist: Playlist, to: number) {
    set({ playlists: moved(get().playlists, playlist, to) });
    return changing(() => api.playlistMove(playlist.id, to));
  },
  addToPlaylist: (playlist: Playlist, track: Track) =>
    changing(async () => {
      const playlists = await api.playlistAddTrack(playlist.id, track.id);
      say(playlist.trackIds.includes(track.id) ? `"${track.title}" อยู่ใน "${playlist.name}" แล้ว` : `เพิ่ม "${track.title}" ใน "${playlist.name}" แล้ว`);
      return playlists;
    }),
  removeFromPlaylist: (playlist: Playlist, track: Track) => changing(() => api.playlistRemoveTrack(playlist.id, track.id)),
  moveInPlaylist(playlist: Playlist, trackId: number, to: number) {
    const trackIds = moved(playlist.trackIds, trackId, to);
    set({ playlists: get().playlists.map((p) => (p.id === playlist.id ? { ...p, trackIds } : p)) });
    return changing(() => api.playlistMoveTrack(playlist.id, trackId, to));
  },

  async setAutostart(on: boolean) {
    await attempt(async () => { await api.setAutostart(on); set({ autostart: on }); });
  },
  /** Replaces everything with the copy that was picked. Errors are for the caller to show. */
  async restoreBackup() {
    await api.backupRestore();
    set({ task: null, openPlaylist: null, clipFor: null, sheet: null, spotifyProblem: "" });
    await fill();
    set({ page: "library" });
    say(`กู้คืนคลังแล้ว มี ${get().tracks.length} เพลง`);
  },
  /** Errors are for the caller to show. */
  async setDiscord(id: string, on: boolean) {
    await api.setDiscord(id, on);
    set((s) => ({ discord: { ...s.discord, id: id.trim(), on } }));
  },
  async commitFiles() {
    setTracks(await api.filesCommit());
  },
  async setApiKey(key: string) {
    await api.setApiKey(key);
    set({ hasApiKey: true });
  },
  deleteApiKey: () => attempt(async () => { await api.deleteApiKey(); set({ hasApiKey: false }); }),

  refreshImports: () => attempt(async () => set({ imports: await api.importList() })),
  async commitImport(id: number) {
    setTracks(await api.importCommit(id));
    await actions.refreshImports();
  },
  async cancelImport(id: number) {
    await api.importCancel(id);
    await actions.refreshImports();
  },

  openTask: (task: Task) => set({ task }),
  /** Shows the columns of a CSV the user picks. Errors are for the caller to show. */
  async pickSpotify() {
    const sheet = await api.spotifyPick();
    if (sheet) set({ sheet, task: "columns" });
  },
  compareSpotify: (columns: Columns) => attempt(async () => set({ spotify: await api.spotifyCompare(columns), spotifyProblem: "", task: "spotify" })),
  async searchSpotify() {
    try {
      set({ spotify: await api.spotifySearch(), spotifyProblem: "" });
    } catch (error) {
      set({ spotifyProblem: explain(error) });
    }
  },
  findMissingClips: () => attempt(async () => set({ spotify: await api.findMissingClips(), spotifyProblem: "", task: null })),
  stopSpotifySearch: () => attempt(api.spotifyStop),
  async answerSpotify(song: Question, answer: Answer) {
    set({ spotify: await api.spotifyAnswer(song.id, answer) });
    if (song.forTrack !== null) await refreshTracks();
  },
  commitSpotify: (unsearched: boolean) =>
    attempt(async () => {
      const summary = get().spotify;
      const added = summary ? summary.add + (unsearched ? summary.unsearched : 0) : 0;
      setTracks(await api.spotifyCommit(unsearched));
      set({ spotify: await api.spotifySummary() });
      say(added > 0 ? `เพิ่ม ${added} เพลงเข้าคลังแล้ว` : "");
    }),
  cancelSpotify: () => attempt(async () => { await api.spotifyCancel(); set({ spotify: null, spotifyProblem: "" }); }),

  keep: (items: InboxItem[]) =>
    attempt(async () => {
      setTracks(await api.inboxKeep(items.map((item) => item.videoId)));
      dropFromInbox(items);
      say(items.length === 1 ? `เก็บ "${items[0]!.title}" เข้าคลังแล้ว` : `เก็บ ${items.length} เพลงเข้าคลังแล้ว`);
    }),
  reject: (items: InboxItem[]) =>
    attempt(async () => {
      await api.inboxReject(items.map((item) => item.videoId));
      dropFromInbox(items);
      say(`ลบ ${items.length === 1 ? `"${items[0]!.title}"` : `${items.length} เพลง`}แล้ว ถ้าอยากได้คืนให้วางลิงก์ในคลัง`);
    }),
  checkInbox: () => attempt(async () => { await api.inboxSync(); say("กำลังตรวจเพลงใหม่"); }),
  setCapture: (on: boolean) => attempt(() => api.setCapture(on)),
  setAddAtOnce: (on: boolean) => attempt(() => api.setAddAtOnce(on)),
};

/** Does not wait for `inbox-changed`, so the list never shows a song that was just decided. */
function dropFromInbox(gone: InboxItem[]) {
  set(({ inbox }) => ({ inbox: { ...inbox, items: inbox.items.filter((item) => !gone.includes(item)) } }));
}

function moved<T>(items: T[], item: T, to: number): T[] {
  const rest = items.filter((other) => other !== item);
  return [...rest.slice(0, to), item, ...rest.slice(to)];
}

const reasons: Record<Status, string> = {
  no_clip: "ยังไม่มีคลิป",
  ok: "เล่นไม่ได้ในตอนนี้",
  removed: "ถูกลบจาก YouTube แล้ว",
  private: "ถูกตั้งเป็นส่วนตัว",
  embed_blocked: "ไม่อนุญาตให้เล่นนอก YouTube",
  missing: "ไม่พบไฟล์ อาจถูกย้ายหรือลบไปแล้ว",
  unreadable: "อ่านไฟล์นี้ไม่ได้",
  no_device: "ไม่พบอุปกรณ์เสียง ต่อลำโพงหรือหูฟังแล้วกดเล่นใหม่",
};
export const statusText = (status: Status) => reasons[status];

function localProblem({ trackId, status, continues, gaveUp }: LocalProblem) {
  const track = get().byId.get(trackId);
  if (!track) return;
  if (status === "no_device") return say(reasons.no_device);
  setStatus(trackId, status);
  say(`${gaveUp ? "หยุดหลังเล่นไม่ได้ 5 เพลงติดกัน " : continues ? "ข้าม " : ""}"${track.title}" ${reasons[status]}`);
}

/** Reports from the YouTube player. */
export const fromPlayer = {
  progress(seconds: number, duration: number) {
    set({ seconds, duration });
  },
  playback(playback: Playback) {
    const { player } = get();
    if (playback === "playing" && noticeTimer === undefined) say("");
    set({ playback, ...(playback === "playing" && { player: { ...player, wantsPlay: true } }) });
    if (playback === "playing" && player.currentId !== null) void api.playbackStarted(player.currentId);
  },
  loading() {
    set((s) => ({ playback: "loading", player: { ...s.player, wantsPlay: true } }));
  },
  paused(byUser: boolean) {
    set((s) => ({ playback: "paused", player: { ...s.player, wantsPlay: s.player.wantsPlay && !byUser } }));
  },
  blocked(play: () => void) {
    fromPlayer.paused(true);
    say("YouTube รอให้คุณกดเล่น", { label: "เล่น", run: play }, true);
  },
  unavailable: () => halt("network"),
  failed: (code: number) =>
    attempt(async () => {
      const { player, byId } = get();
      if (player.currentId === null) return;
      if (code === 153) return halt("refused");
      // Not the video's fault, so no song is skipped.
      if (!navigator.onLine) return halt("network");
      const failure = await api.playbackFailed(player.currentId, code);
      const track = byId.get(failure.trackId ?? -1);
      if (!track) return;
      const status = failure.status ?? track.status;
      setStatus(track.id, status);
      load(failure.player);
      const needsClip = status !== "ok";
      say(`${failure.continues ? "ข้าม " : ""}"${track.title}" ${reasons[status]}`, needsClip ? { label: "เลือกคลิปใหม่", run: () => actions.chooseClip(track) } : null);
      if (!failure.continues) halt(failure.gaveUp ? "failures" : "nowhere");
    }),
};

/** Fills the app with what Rust has saved. */
async function fill() {
  const { tracks, player, imports, inbox, spotify, playlists, theme, themes, hasApiKey, autostart, discord } = await api.boot();
  startLook(theme, themes);
  setTracks(tracks);
  set({ imports, inbox, spotify, playlists, hasApiKey, autostart, discord, page: tracks.length === 0 ? "library" : "now" });
  load(player);
}

export async function start() {
  startLook(null, []);
  await fill();
  // Rust moves the queue on by itself when a local file ends.
  await listen<PlayerView>("player-changed", ({ payload }) => load(payload));
  await listen<LocalProblem>("local-problem", ({ payload }) => localProblem(payload));
  await listen<{ summary: SpotifySummary | null; error: unknown }>("spotify-changed", ({ payload }) =>
    set({ spotify: payload.summary, spotifyProblem: payload.error ? explain(payload.error) : "" }));
  await listen<InboxView>("inbox-changed", ({ payload }) => set({ inbox: payload }));
  await listen<Discord>("discord-changed", ({ payload }) => set({ discord: payload }));
  await listen("library-changed", () => attempt(refreshTracks));
}
