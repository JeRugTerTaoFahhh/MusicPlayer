import { useState, type FormEvent } from "react";
import type { Playlist, Track } from "../app/api";
import { actions, currentTrack, useStore } from "../app/store";
import { TrackMenu } from "../library/TrackMenu";
import { TrackRow } from "../library/TrackRow";
import { VirtualList } from "../library/VirtualList";
import { Button, IconButton, TextField } from "../ui/controls";
import { ConfirmItem, Menu, MenuItem } from "../ui/Menu";

function NameForm({ initial = "", action, onDone }: { initial?: string; action: (name: string) => Promise<void>; onDone: () => void }) {
  const [name, setName] = useState(initial);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    await action(name.trim());
    onDone();
  };
  return (
    <form onSubmit={submit} className="flex items-end gap-3 px-3 pb-3">
      <TextField label="ชื่อเพลย์ลิสต์" autoFocus className="min-w-0 flex-1" value={name} maxLength={80} onChange={(e) => setName(e.currentTarget.value)} />
      <Button type="submit" primary disabled={!name.trim()}>บันทึก</Button>
      <Button onClick={onDone}>ยกเลิก</Button>
    </form>
  );
}

function AllPlaylists() {
  const playlists = useStore((s) => s.playlists);
  const [creating, setCreating] = useState(false);
  return (
    <section className="flex min-h-0 flex-1 flex-col px-3 pt-4">
      <div className="flex min-h-10 items-center justify-between gap-4 px-3 pb-2">
        <h1>เพลย์ลิสต์</h1>
        {!creating && <Button onClick={() => setCreating(true)}>สร้างใหม่</Button>}
      </div>
      {creating && <NameForm action={(name) => actions.createPlaylist(name)} onDone={() => setCreating(false)} />}
      {playlists.length === 0 && !creating && <p className="px-3 text-muted">ยังไม่มีเพลย์ลิสต์ สร้างใหม่ หรือเพิ่มจากเมนูของเพลงในคลัง</p>}
      {playlists.length > 0 && (
        <VirtualList items={playlists} label="เพลย์ลิสต์ทั้งหมด" keyOf={(p) => p.id} order={{ nameOf: (p) => p.name, onMove: actions.movePlaylist }}>
          {(playlist) => (
            <button type="button" data-main className="flex h-full w-full items-center gap-4 rounded-ui px-3 text-left hover:bg-text/6" onClick={() => actions.openPlaylist(playlist.id)}>
              <span className="min-w-0 flex-1 truncate">{playlist.name}</span>
              <span className="text-sm text-muted">{playlist.trackIds.length} เพลง</span>
            </button>
          )}
        </VirtualList>
      )}
    </section>
  );
}

function OnePlaylist({ playlist }: { playlist: Playlist }) {
  const byId = useStore((s) => s.byId);
  const current = useStore((s) => currentTrack(s)?.id);
  const [renaming, setRenaming] = useState(false);
  const tracks = playlist.trackIds.map((id) => byId.get(id)).filter((t): t is Track => t !== undefined);
  return (
    <section className="flex min-h-0 flex-1 flex-col px-3 pt-4">
      <div className="flex min-h-10 items-center gap-2 pb-2 pr-3">
        <IconButton icon="back" label="กลับไปเพลย์ลิสต์ทั้งหมด" onClick={() => actions.openPlaylist(null)} />
        <h1 className="min-w-0 flex-1 truncate" title={playlist.name}>{playlist.name}</h1>
        {tracks.length > 0 && <Button primary onClick={() => actions.playAll(playlist.trackIds)}>เล่น</Button>}
        <Menu label="ตัวเลือกของเพลย์ลิสต์">
          {(close) => (
            <>
              <MenuItem icon="rename" onSelect={() => { close(); setRenaming(true); }}>เปลี่ยนชื่อ</MenuItem>
              <ConfirmItem confirm="ยืนยันลบ เพลงยังอยู่ในคลัง" onSelect={() => actions.deletePlaylist(playlist.id)}>ลบเพลย์ลิสต์</ConfirmItem>
            </>
          )}
        </Menu>
      </div>
      {renaming && <NameForm initial={playlist.name} action={(name) => actions.renamePlaylist(playlist.id, name)} onDone={() => setRenaming(false)} />}
      {tracks.length === 0 ? (
        <p className="px-3 text-muted">ยังไม่มีเพลง เปิดเมนูของเพลงในคลังแล้วเลือก "เพิ่มเข้าเพลย์ลิสต์"</p>
      ) : (
        <VirtualList items={tracks} label={`เพลงใน ${playlist.name}`} keyOf={(t) => t.id} order={{ nameOf: (t) => t.title, onMove: (t, to) => actions.moveInPlaylist(playlist, t.id, to) }}>
          {(track, index) => (
            <TrackRow track={track} current={track.id === current} onPlay={() => actions.playFrom(playlist.trackIds, index)}>
              <TrackMenu track={track}>
                {(close) => <MenuItem icon="remove" onSelect={() => { close(); void actions.removeFromPlaylist(playlist, track); }}>เอาออกจากเพลย์ลิสต์นี้</MenuItem>}
              </TrackMenu>
            </TrackRow>
          )}
        </VirtualList>
      )}
    </section>
  );
}

export function Playlists() {
  const open = useStore((s) => s.playlists.find((p) => p.id === s.openPlaylist));
  return open ? <OnePlaylist key={open.id} playlist={open} /> : <AllPlaylists />;
}
