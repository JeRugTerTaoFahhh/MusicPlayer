import { useState } from "react";
import type { Repeat } from "../app/api";
import { actions, byline, currentTrack, isLocal, useStore } from "../app/store";
import { Snail } from "../character/Snail";
import { AddToPlaylist } from "../library/TrackMenu";
import { clock } from "../ui/clock";
import { IconButton, Range } from "../ui/controls";
import { Icon } from "../ui/Icon";
import * as transport from "./transport";

const nextRepeat: Record<Repeat, Repeat> = { off: "all", all: "one", one: "off" };
const repeatLabel: Record<Repeat, string> = { off: "วนซ้ำ: ปิด", all: "วนซ้ำ: ทั้งคิว", one: "วนซ้ำ: เพลงนี้" };

function Seek({ disabled }: { disabled: boolean }) {
  const seconds = useStore((s) => s.seconds);
  const duration = useStore((s) => s.duration || (currentTrack(s)?.durationMs ?? 0) / 1000);
  const [dragging, setDragging] = useState<number | null>(null);
  const shown = dragging ?? seconds;
  const commit = () => {
    if (dragging !== null) transport.seek(dragging);
    setDragging(null);
  };
  return (
    <div className="flex items-center gap-3 text-sm text-muted tabular-nums">
      <span>{clock(shown)}</span>
      <Range
        className="min-w-0 flex-1" aria-label="ตำแหน่งเพลง" aria-valuetext={`${clock(shown)} จาก ${clock(duration)}`}
        max={Math.max(1, Math.floor(duration))} value={Math.floor(shown)} disabled={disabled}
        onChange={(e) => setDragging(e.currentTarget.valueAsNumber)} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
      />
      <span>{clock(duration)}</span>
    </div>
  );
}

function Volume({ className }: { className: string }) {
  const volume = useStore((s) => s.player.volume);
  return (
    <div className="flex items-center">
      <IconButton icon={volume > 0 ? "volume" : "muted"} label={volume > 0 ? "ปิดเสียง" : "เปิดเสียง"} onClick={transport.toggleMute} />
      <Range className={className} aria-label="ระดับเสียง" value={volume} onChange={(e) => transport.setVolume(e.currentTarget.valueAsNumber)} />
    </div>
  );
}

function usePlayState() {
  const track = useStore(currentTrack);
  const playback = useStore((s) => s.playback);
  return { track, off: !track || playback === "stopped", playing: playback === "playing" || playback === "loading" };
}

function PlayButtons() {
  const { track, off, playing } = usePlayState();
  return (
    <>
      <IconButton icon="previous" label="เพลงก่อนหน้า" disabled={!track} onClick={actions.previous} />
      <button
        type="button" aria-label={playing ? "หยุด" : "เล่น"} disabled={off} onClick={playing ? transport.pause : transport.play}
        className="mx-1 grid size-11 shrink-0 place-items-center rounded-full bg-primary text-on-primary disabled:opacity-45"
      >
        <Icon name={playing ? "pause" : "play"} />
      </button>
      <IconButton icon="next" label="เพลงถัดไป" disabled={!track} onClick={() => actions.next()} />
    </>
  );
}

/** The controls of the mini player: one line and the time. */
export function MiniShelf() {
  const { track, off } = usePlayState();
  const notice = useStore((s) => s.notice);
  return (
    <div className="shelf grid content-center gap-1 bg-surface px-4">
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold" title={track?.title}>{notice ? "" : track?.title}</p>
          <p role="status" className="truncate" title={notice}>{notice}</p>
        </div>
        <PlayButtons />
        <Volume className="w-14" />
        <IconButton icon="expand" label="เปิดหน้าต่างหลัก" onClick={actions.showMain} />
      </div>
      <Seek disabled={off} />
    </div>
  );
}

/** Messages sit at the foot of the page, which the YouTube player is never part of. */
export function Notice() {
  const notice = useStore((s) => s.notice);
  const offer = useStore((s) => s.offer);
  return (
    <div className={notice ? "notice flex items-center gap-3 rounded-ui bg-text px-4 py-2 text-bg shadow-menu" : "notice"}>
      <p role="status" className="line-clamp-3 min-w-0 flex-1 leading-normal" title={notice}>{notice}</p>
      {offer && <button type="button" className="min-h-10 shrink-0 rounded-ui border border-current px-4 font-semibold" onClick={offer.run}>{offer.label}</button>}
    </div>
  );
}

export function Shelf() {
  const { track, off, playing } = usePlayState();
  const page = useStore((s) => s.page);
  const shuffle = useStore((s) => s.player.shuffle);
  const repeat = useStore((s) => s.player.repeat);
  return (
    <section aria-label="ควบคุมการเล่น" className="shelf grid items-center gap-4 bg-surface px-4">
      <div className="flex min-w-0 items-center gap-3">
        {track && !off && !isLocal(track) && <Snail mood={playing ? "playing" : "paused"} className="w-14 shrink-0" />}
        {track && (
          <>
            <div className="min-w-0">
              <p className="truncate font-semibold" title={track.title}>{track.title}</p>
              <p className="truncate text-sm text-muted">{byline(track)}</p>
            </div>
            <AddToPlaylist track={track} />
          </>
        )}
      </div>
      <div className="min-w-0">
        <div className="flex items-center justify-center">
          <IconButton icon="shuffle" label="สุ่ม" aria-pressed={shuffle} onClick={() => actions.setShuffle(!shuffle)} />
          <PlayButtons />
          <IconButton icon={repeat === "one" ? "repeatOne" : "repeat"} label={repeatLabel[repeat]} aria-pressed={repeat !== "off"} onClick={() => actions.setRepeat(nextRepeat[repeat])} />
        </div>
        <Seek disabled={off} />
      </div>
      <div className="flex min-w-0 items-center justify-end">
        <IconButton icon="queue" label="ดูคิว" aria-pressed={page === "now"} onClick={() => actions.go("now")} />
        <Volume className="w-12 min-[1080px]:w-24" />
        <IconButton icon="mini" label="มินิ" title="เปิดมินิเพลเยอร์" onClick={actions.showMini} />
      </div>
    </section>
  );
}
