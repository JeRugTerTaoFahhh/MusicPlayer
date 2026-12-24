import { useState, type FormEvent, type ReactNode } from "react";
import type { Track } from "../app/api";
import { actions, isLocal, lacksClip, useStore } from "../app/store";
import { Button, IconButton, TextField } from "../ui/controls";
import { Menu, MenuItem } from "../ui/Menu";

function PlaylistItems({ track, close }: { track: Track; close: () => void }) {
  const playlists = useStore((s) => s.playlists);
  const [name, setName] = useState("");
  const create = (event: FormEvent) => {
    event.preventDefault();
    void actions.createPlaylist(name.trim(), track);
    close();
  };
  return (
    <>
      {playlists.map((playlist) => (
        <MenuItem key={playlist.id} icon="playlist" onSelect={() => { void actions.addToPlaylist(playlist, track); close(); }}>{playlist.name}</MenuItem>
      ))}
      <form onSubmit={create} className="grid gap-2 p-2">
        <TextField label="เพลย์ลิสต์ใหม่" autoFocus value={name} maxLength={80} onChange={(e) => setName(e.currentTarget.value)} />
        <Button type="submit" disabled={!name.trim()}>สร้างแล้วเพิ่มเพลงนี้</Button>
      </form>
    </>
  );
}

export function AddToPlaylist({ track }: { track: Track }) {
  return <Menu icon="addToPlaylist" label="เพิ่มเข้าเพลย์ลิสต์">{(close) => <PlaylistItems track={track} close={close} />}</Menu>;
}

/** What can be done with a song. `children` adds the actions of the page it is on. */
export function TrackMenu({ track, children }: { track: Track; children?: (close: () => void) => ReactNode }) {
  return (
    <>
      <IconButton icon="addToQueue" label="เพิ่มท้ายคิว" onClick={() => actions.enqueue(track, false)} />
      <Menu label={`ตัวเลือกของ ${track.title}`}>{(close) => <Items track={track} close={close}>{children?.(close)}</Items>}</Menu>
    </>
  );
}

function Items({ track, close, children }: { track: Track; close: () => void; children: ReactNode }) {
  const [choosing, setChoosing] = useState(false);
  if (choosing) return <PlaylistItems track={track} close={close} />;
  return (
    <>
      <MenuItem icon="playNext" onSelect={() => { void actions.enqueue(track, true); close(); }}>เล่นเป็นเพลงถัดไป</MenuItem>
      <MenuItem icon="playlist" onSelect={() => setChoosing(true)}>เพิ่มเข้าเพลย์ลิสต์</MenuItem>
      {!isLocal(track) && <MenuItem icon="search" onSelect={() => actions.chooseClip(track)}>{lacksClip(track) ? "เลือกคลิป" : "เลือกคลิปใหม่"}</MenuItem>}
      {children}
    </>
  );
}
