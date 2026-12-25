import { invoke } from "@tauri-apps/api/core";

import type { Design } from "../theme/design";

export type Status = "ok" | "removed" | "private" | "embed_blocked" | "missing" | "unreadable" | "no_device" | "no_clip";
export type Repeat = "off" | "all" | "one";

export interface Track {
  id: number;
  title: string;
  artist: string;
  durationMs: number | null;
  /** Null for a file on this computer, and while `status` is "no_clip". */
  videoId: string | null;
  status: Status;
}
export interface Entry {
  id: number;
  trackId: number;
}
export interface PlayerView {
  entries: Entry[];
  currentId: number | null;
  positionMs: number;
  volume: number;
  shuffle: boolean;
  repeat: Repeat;
  wantsPlay: boolean;
}
export interface ImportSummary {
  id: number;
  complete: boolean;
  add: number;
  duplicate: number;
  unavailable: number;
}
export interface Playlist {
  id: number;
  name: string;
  trackIds: number[];
}
export interface SavedTheme {
  id: number;
  name: string;
  design: unknown;
}
export interface FilesFound {
  add: number;
  duplicate: number;
  unreadable: number;
}

/** Indexes of the CSV columns to read. */
export interface Columns {
  title: number | null;
  artist: number | null;
  duration: number | null;
  id: number | null;
}
export interface Sheet {
  name: string;
  count: number;
  columns: { name: string; example: string }[];
  guess: Columns;
}
export interface SpotifySummary {
  add: number;
  duplicate: number;
  review: number;
  search: number;
  skip: number;
  /** How many come from a CSV. */
  imported: number;
  /** Library songs still waiting for a clip. */
  clipless: number;
  /** Songs from a CSV that YouTube was not searched for. */
  unsearched: number;
  searching: boolean;
}
export interface Clip {
  videoId: string;
  title: string;
  channel: string;
  durationMs: number | null;
  otherVersion: boolean;
}
/** A song the user has to decide about. */
export interface Question {
  id: number;
  title: string;
  artist: string;
  durationMs: number | null;
  trackId: number | null;
  /** The library song that waits for the clip. */
  forTrack: number | null;
  clips: Clip[];
}
export type Answer = { kind: "clip"; video_id: string } | { kind: "link"; url: string } | { kind: "library" | "search" | "skip" | "undo" };

/** A video that waits in "เพลงใหม่". */
export interface InboxItem {
  videoId: string;
  title: string;
  artist: string;
  durationMs: number | null;
  /** Whether YouTube files it under Music. */
  music: boolean;
  /** A library song that is probably the same recording. */
  similarTo: number | null;
}
export interface InboxView {
  items: InboxItem[];
  /** Videos YouTube has not been asked about yet. */
  waiting: number;
  capture: boolean;
  addAtOnce: boolean;
  playlist: string | null;
  paired: boolean;
  listening: boolean;
  problem: unknown;
}

export interface Discord {
  id: string;
  on: boolean;
  /** "closed" while Discord is not running. */
  link: "off" | "connecting" | "ready" | "closed" | "bad_id" | "refused";
}

export interface BackupContent {
  songs: number;
  playlists: number;
}

interface Boot {
  discord: Discord;
  inbox: InboxView;
  spotify: SpotifySummary | null;
  tracks: Track[];
  player: PlayerView;
  imports: ImportSummary[];
  playlists: Playlist[];
  themes: SavedTheme[];
  theme: string | null;
  hasApiKey: boolean;
  autostart: boolean;
}
export interface LocalProblem {
  trackId: number;
  status: Status;
  continues: boolean;
  gaveUp: boolean;
}
interface Failure {
  player: PlayerView;
  trackId?: number;
  status?: Status | null;
  continues?: boolean;
  gaveUp?: boolean;
}

export const api = {
  boot: () => invoke<Boot>("boot"),
  playTracks: (trackIds: number[], start: number) => invoke<PlayerView>("play_tracks", { trackIds, start }),
  queueAdd: (trackId: number, next: boolean) => invoke<PlayerView>("queue_add", { trackId, next }),
  queueJump: (entryId: number) => invoke<PlayerView>("queue_jump", { entryId }),
  queueRemove: (entryId: number) => invoke<PlayerView>("queue_remove", { entryId }),
  queueClear: () => invoke<PlayerView>("queue_clear"),
  next: (ended: boolean) => invoke<PlayerView>("next", { ended }),
  previous: () => invoke<PlayerView>("previous"),
  setShuffle: (on: boolean) => invoke<PlayerView>("set_shuffle", { on }),
  setRepeat: (mode: Repeat) => invoke<PlayerView>("set_repeat", { mode }),
  setVolume: (volume: number) => invoke<void>("set_volume", { volume }),
  saveProgress: (entryId: number, positionMs: number, wantsPlay: boolean) =>
    invoke<void>("save_progress", { entryId, positionMs: Math.round(positionMs), wantsPlay }),
  playbackStarted: (entryId: number) => invoke<void>("playback_started", { entryId }),
  playbackFailed: (entryId: number, code: number) => invoke<Failure>("playback_failed", { entryId, code }),
  tracks: () => invoke<Track[]>("tracks"),
  deleteTracks: (trackIds: number[]) => invoke<PlayerView>("delete_tracks", { trackIds }),
  otherClips: (trackId: number) => invoke<Clip[]>("other_clips", { trackId }),
  replaceClip: (trackId: number, url: string) => invoke<Track[]>("replace_clip", { trackId, url }),
  localPlay: () => invoke<PlayerView>("local_play"),
  localPause: () => invoke<PlayerView>("local_pause"),
  localSeek: (positionMs: number) => invoke<PlayerView>("local_seek", { positionMs: Math.round(positionMs) }),
  filesPick: (folder: boolean) => invoke<FilesFound | null>("files_pick", { folder }),
  filesCommit: () => invoke<Track[]>("files_commit"),
  filesCancel: () => invoke<void>("files_cancel"),
  playlistCreate: (name: string, trackId: number | null) => invoke<Playlist[]>("playlist_create", { name, trackId }),
  playlistRename: (id: number, name: string) => invoke<Playlist[]>("playlist_rename", { id, name }),
  playlistDelete: (id: number) => invoke<Playlist[]>("playlist_delete", { id }),
  playlistMove: (id: number, to: number) => invoke<Playlist[]>("playlist_move", { id, to }),
  playlistAddTrack: (id: number, trackId: number) => invoke<Playlist[]>("playlist_add_track", { id, trackId }),
  playlistRemoveTrack: (id: number, trackId: number) => invoke<Playlist[]>("playlist_remove_track", { id, trackId }),
  playlistMoveTrack: (id: number, trackId: number, to: number) => invoke<Playlist[]>("playlist_move_track", { id, trackId, to }),
  setTheme: (theme: { base: string; design: Design }) => invoke<void>("set_theme", { theme }),
  themeSave: (id: number | null, name: string, design: Design) => invoke<{ id: number; themes: SavedTheme[] }>("theme_save", { id, name, design }),
  themeDelete: (id: number) => invoke<SavedTheme[]>("theme_delete", { id }),
  themeExport: (name: string, content: string) => invoke<boolean>("theme_export", { name, content }),
  themeImport: () => invoke<string | null>("theme_import"),
  showMini: () => invoke<void>("show_mini"),
  showMain: () => invoke<void>("show_main"),
  setAutostart: (on: boolean) => invoke<void>("set_autostart", { on }),
  backupLatest: () => invoke<string | null>("backup_latest"),
  backupExport: () => invoke<boolean>("backup_export"),
  backupPick: () => invoke<BackupContent | null>("backup_pick"),
  backupRestore: () => invoke<void>("backup_restore"),
  setDiscord: (id: string, on: boolean) => invoke<void>("set_discord", { id, on }),
  setApiKey: (key: string) => invoke<void>("set_api_key", { key }),
  deleteApiKey: () => invoke<void>("delete_api_key"),
  importStart: (url: string) => invoke<ImportSummary & { mixVideoOnly: boolean }>("import_start", { url }),
  importResume: (id: number) => invoke<ImportSummary>("import_resume", { id }),
  importCommit: (id: number) => invoke<Track[]>("import_commit", { id }),
  importCancel: (id: number) => invoke<void>("import_cancel", { id }),
  importList: () => invoke<ImportSummary[]>("import_list"),
  spotifyPick: () => invoke<Sheet | null>("spotify_pick"),
  spotifyCompare: (columns: Columns) => invoke<SpotifySummary | null>("spotify_compare", { columns }),
  spotifySummary: () => invoke<SpotifySummary | null>("spotify_summary"),
  spotifySearch: () => invoke<SpotifySummary | null>("spotify_search"),
  findMissingClips: () => invoke<SpotifySummary | null>("find_missing_clips"),
  spotifyStop: () => invoke<void>("spotify_stop"),
  spotifyQuestions: () => invoke<Question[]>("spotify_questions"),
  spotifyAnswer: (id: number, answer: Answer) => invoke<SpotifySummary | null>("spotify_answer", { id, answer }),
  spotifyCommit: (unsearched: boolean) => invoke<Track[]>("spotify_commit", { unsearched }),
  spotifyCancel: () => invoke<void>("spotify_cancel"),
  inboxKeep: (videoIds: string[]) => invoke<Track[]>("inbox_keep", { videoIds }),
  inboxReject: (videoIds: string[]) => invoke<void>("inbox_reject", { videoIds }),
  inboxSync: () => invoke<void>("inbox_sync"),
  setCapture: (on: boolean) => invoke<void>("set_capture", { on }),
  setAddAtOnce: (on: boolean) => invoke<void>("set_add_at_once", { on }),
  setInboxPlaylist: (url: string) => invoke<void>("set_inbox_playlist", { url }),
  pairExtension: () => invoke<string>("pair_extension"),
};

const advice: Record<string, string> = {
  bad_url: "ลิงก์นี้ไม่ใช่ลิงก์ YouTube ที่อ่านได้ คัดลอกลิงก์เพลย์ลิสต์หรือวิดีโอมาวางใหม่",
  no_key: "ยังไม่ได้ใส่ API key ใส่ได้ที่หน้าตั้งค่า",
  bad_key: "YouTube ไม่รับ API key นี้ ตรวจว่าคัดลอกครบและไม่ได้จำกัดการใช้งานไว้",
  api_disabled: "โปรเจกต์ของ key นี้ยังไม่เปิด YouTube Data API v3 เปิดใน Google Cloud แล้วลองใหม่",
  quota: "โควตา YouTube วันนี้หมดแล้ว ส่วนที่ดึงมาแล้วยังอยู่ ทำต่อได้หลังโควตารีเซ็ตช่วงบ่าย",
  not_found: "ไม่พบเพลย์ลิสต์หรือวิดีโอนี้ หรือไม่มีเพลงอยู่ข้างใน ตรวจลิงก์แล้วลองใหม่",
  private: "เพลย์ลิสต์นี้เป็นส่วนตัว เปลี่ยนเป็นไม่เป็นสาธารณะ (unlisted) แล้วลองใหม่",
  bad_file: "ไฟล์นี้ไม่ใช่ธีมของแอปนี้ เลือกไฟล์ .json ที่ส่งออกจากหน้าธีม",
  bad_csv: "อ่านรายชื่อเพลงจากไฟล์นี้ไม่ได้ เลือกไฟล์ CSV แบบ UTF-8 ที่มีชื่อคอลัมน์ในแถวแรก",
  bad_config: "ไฟล์ matching.json มีค่าที่ใช้ไม่ได้ แก้ไข หรือลบไฟล์นั้นเพื่อใช้ค่าเริ่มต้น",
  bad_video_url: "ลิงก์นี้ไม่ใช่ลิงก์ของวิดีโอ YouTube คัดลอกลิงก์จากหน้าวิดีโอมาวางใหม่",
  bad_playlist_url: "ใช้ลิงก์นี้ไม่ได้ ต้องเป็นลิงก์เพลย์ลิสต์ที่คุณสร้างเอง ไม่ใช่วิดีโอหรือ Mix",
  unplayable: "วิดีโอนี้ถูกลบ เป็นส่วนตัว หรือห้ามเล่นนอก YouTube เลือกคลิปอื่น",
  in_library: "คลิปนี้เป็นของเพลงอื่นในคลังแล้ว เลือกคลิปอื่น",
  bad_backup: "ไฟล์นี้ใช้กู้คืนไม่ได้ อาจไม่ใช่ไฟล์สำรองของแอปนี้ ไฟล์เสีย หรือมาจากแอปรุ่นใหม่กว่า เลือกไฟล์อื่น",
  damaged: "ไฟล์คลังเสีย ออกจากแอปแล้วเปิดใหม่เพื่อใช้สำเนาล่าสุด",
  bad_discord_id: "Application ID เป็นตัวเลข 17 ถึง 20 หลัก คัดลอกจากหน้า General Information ของแอปใน Discord",
  network: "ต่อ YouTube ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่",
};

export function explain(error: unknown): string {
  const { kind, detail } = (error ?? {}) as { kind?: string; detail?: string };
  return advice[kind ?? ""] ?? `ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง (${detail ?? String(error)})`;
}
