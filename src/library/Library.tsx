import { useDeferredValue, useMemo, useRef, useState } from "react";
import type { Track } from "../app/api";
import { actions, currentTrack, lacksClip, useStore } from "../app/store";
import { Import } from "../imports/Import";
import { Review } from "../imports/Review";
import { ChooseColumns, estimate, SpotifyProgress, SpotifyStrip } from "../imports/Spotify";
import { Button } from "../ui/controls";
import { ConfirmItem, Menu, MenuItem } from "../ui/Menu";
import { ChooseClip } from "./ChooseClip";
import { fold, search } from "./search";
import { savedSort, saveSort, sorted, sorts, type Sort } from "./sort";
import { TrackMenu } from "./TrackMenu";
import { TrackRow } from "./TrackRow";
import { VirtualList } from "./VirtualList";

export function Library() {
  const task = useStore((s) => s.task);
  const importing = useStore((s) => s.spotify !== null);
  const clipFor = useStore((s) => s.byId.get(s.clipFor ?? -1));
  if (task === "clip" && clipFor) return <ChooseClip key={clipFor.id} track={clipFor} />;
  if (task === "columns") return <ChooseColumns />;
  if (task === "review") return <Review />;
  return task === "spotify" && importing ? <SpotifyProgress /> : <Songs />;
}

function Songs() {
  const tracks = useStore((s) => s.tracks);
  const current = useStore((s) => currentTrack(s)?.id);
  const unfinished = useStore((s) => s.imports.length > 0);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const asked = useDeferredValue(query);
  const list = useRef<HTMLElement>(null);
  const folded = useMemo(() => new Map(tracks.map((t) => [t.id, fold(`${t.title} ${t.artist}`)])), [tracks]);
  const broken = useMemo(() => tracks.filter((t) => t.status !== "ok"), [tracks]);
  const missing = useMemo(() => tracks.filter(lacksClip).length, [tracks]);
  /** Songs without a clip that a search has already lined up. */
  const waiting = useStore((s) => s.spotify?.clipless ?? 0);
  const [brokenOnly, setBrokenOnly] = useState(false);
  const [sort, setSort] = useState(savedSort);
  const shown = useMemo(() => sorted(brokenOnly && broken.length > 0 ? broken : tracks, sort), [brokenOnly, broken, tracks, sort]);
  const found = useMemo(() => search(shown, (t) => folded.get(t.id)!, asked), [shown, folded, asked]);
  const empty = tracks.length === 0;
  /** Null unless songs are being picked. */
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const [sure, setSure] = useState(false);
  const lastPicked = useRef(0);
  const chosen = useMemo(() => tracks.filter((t) => picked?.has(t.id)), [tracks, picked]);
  const allFound = picked !== null && found.length > 0 && found.every((t) => picked.has(t.id));

  const pick = (next: Set<number> | null) => {
    setPicked(next);
    setSure(false);
  };
  const pickRow = (index: number, range: boolean) => {
    const next = new Set(picked);
    const on = !next.has(found[index]!.id);
    const [from, to] = range ? [Math.min(index, lastPicked.current), Math.max(index, lastPicked.current)] : [index, index];
    for (const { id } of found.slice(from, to + 1)) on ? next.add(id) : next.delete(id);
    lastPicked.current = index;
    pick(next);
  };
  const pickAll = () => {
    const next = new Set(picked);
    for (const { id } of found) allFound ? next.delete(id) : next.add(id);
    pick(next);
  };
  const startPicking = (track: Track, index: number) => {
    lastPicked.current = index;
    setAdding(false);
    pick(new Set([track.id]));
    setTimeout(() => list.current?.querySelector<HTMLElement>(`[data-index="${index}"] [data-main]`)?.focus());
  };
  const removeChosen = async () => {
    if (!sure) return setSure(true);
    await actions.deleteTracks(chosen);
    pick(null);
  };

  const remove = async (track: Track, index: number) => {
    await actions.deleteTracks([track]);
    // Keep keyboard users where they were.
    list.current!.querySelector<HTMLElement>(`[data-index="${index}"] [data-main]`)?.focus();
  };
  return (
    <section ref={list} className="flex min-h-0 flex-1 flex-col px-3 pt-4" onKeyDown={(e) => { if (e.key === "Escape" && picked) pick(null); }}>
      <div className="flex min-h-10 items-center gap-4 px-3 pb-2">
        <h1 className={picked ? "sr-only" : undefined}>คลัง</h1>
        {!empty && (
          <input
            type="search" aria-label="ค้นหาในคลัง" placeholder="ชื่อเพลงหรือศิลปิน" value={query} spellCheck={false} onChange={(e) => setQuery(e.currentTarget.value)}
            className="h-10 min-w-0 flex-1 rounded-ui border border-muted bg-bg px-3 placeholder:text-muted"
          />
        )}
        {picked && (
          <div className="flex shrink-0 gap-2">
            <Button disabled={found.length === 0} onClick={pickAll}>{allFound ? "ไม่เลือกเลย" : "ทั้งหมด"}</Button>
            <Button primary disabled={chosen.length === 0} onClick={removeChosen}>{sure ? "ยืนยันลบ" : "ลบ"} {chosen.length} เพลง</Button>
            <Button onClick={() => pick(null)}>ยกเลิก</Button>
          </div>
        )}
        {!picked && !empty && (
          <Menu icon="sort" label={`เรียงตาม: ${sorts[sort]}`}>
            {(close) => (Object.keys(sorts) as Sort[]).map((by) => (
              <MenuItem key={by} chosen={by === sort} onSelect={() => { setSort(by); saveSort(by); close(); }}>{sorts[by]}</MenuItem>
            ))}
          </Menu>
        )}
        {!picked && broken.length > 0 && (
          <Button title={brokenOnly ? "ดูทุกเพลง" : "ดูเฉพาะเพลงที่เล่นไม่ได้"} aria-pressed={brokenOnly} className="shrink-0 aria-pressed:bg-text/10 aria-pressed:font-semibold" onClick={() => setBrokenOnly(!brokenOnly)}>
            เล่นไม่ได้ {broken.length}
          </Button>
        )}
        {!picked && !empty && !unfinished && <Button aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? "ปิด" : "เพิ่มเพลง"}</Button>}
      </div>
      <SpotifyStrip />
      {!picked && brokenOnly && missing > waiting && (
        <div className="mx-3 mb-2 flex items-center gap-3 rounded-ui bg-surface py-1.5 pr-1.5 pl-4">
          <p className="min-w-0 flex-1">{estimate(missing - waiting)}</p>
          <Button primary className="shrink-0" onClick={actions.findMissingClips}>ค้นทั้งหมด</Button>
        </div>
      )}
      {(empty || unfinished || adding) && <Import />}
      {!empty && found.length === 0 && <p role="status" className="px-3 py-2">ไม่พบ "{asked}" ลองใช้คำที่สั้นลง</p>}
      {found.length > 0 && (
        <VirtualList key={sort} items={found} label="เพลงในคลัง" keyOf={(t) => t.id}>
          {(track, index) => (
            <TrackRow
              track={track} current={track.id === current} onPlay={() => actions.playFrom(found.map((t) => t.id), index)}
              picked={picked?.has(track.id)} onPick={picked ? (range) => pickRow(index, range) : undefined}
            >
              <TrackMenu track={track}>
                {(close) => (
                  <>
                    <MenuItem icon="check" onSelect={() => { close(); startPicking(track, index); }}>เลือกหลายเพลง</MenuItem>
                    <ConfirmItem confirm="ยืนยันลบ" onSelect={() => remove(track, index)}>ลบออกจากคลัง</ConfirmItem>
                  </>
                )}
              </TrackMenu>
            </TrackRow>
          )}
        </VirtualList>
      )}
    </section>
  );
}
