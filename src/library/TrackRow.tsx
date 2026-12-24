import type { ReactNode } from "react";
import type { Track } from "../app/api";
import { byline, lacksClip, statusText } from "../app/store";
import { clock } from "../ui/clock";
import { Icon } from "../ui/Icon";

interface Props {
  track: Track;
  current: boolean;
  onPlay: () => void;
  /** Set while songs are being picked: whether this one is. The row then picks instead of plays. */
  picked?: boolean;
  onPick?: (range: boolean) => void;
  children: ReactNode;
}

/** Only a picture: YouTube asks for larger covers if they start playback. */
export function Cover({ videoId }: { videoId: string | null }) {
  return videoId ? (
    <img src={`https://i.ytimg.com/vi/${videoId}/default.jpg`} alt="" width={56} height={42} className="h-[42px] w-14 shrink-0 bg-player-empty object-cover" />
  ) : (
    <span className="grid h-[42px] w-14 shrink-0 place-items-center bg-player-empty text-muted"><Icon name="file" /></span>
  );
}

export function TrackRow({ track, current, onPlay, picked, onPick, children }: Props) {
  const broken = track.status !== "ok" && !lacksClip(track);
  return (
    <div className={`group flex h-full items-center gap-3 rounded-ui px-3 hover:bg-text/6 ${current ? "bg-primary/18" : ""}`} aria-current={current || undefined}>
      {onPick && (
        <span aria-hidden="true" className={`grid size-6 shrink-0 cursor-pointer place-items-center rounded-[min(var(--radius),6px)] border ${picked ? "border-primary bg-primary text-on-primary" : "border-muted"}`} onClick={(e) => onPick(e.shiftKey)}>
          {picked && <Icon name="check" className="size-4" />}
        </span>
      )}
      <Cover videoId={track.videoId} />
      <button
        type="button" data-main className="min-w-0 flex-1 text-left leading-normal" title={track.title}
        role={onPick && "checkbox"} aria-checked={onPick && picked} onClick={onPick ? (e) => onPick(e.shiftKey) : onPlay}
      >
        <span className={`block truncate ${current ? "font-semibold" : ""}`}>{track.title}</span>
        <span className={`block truncate text-sm ${broken ? "text-warning" : current ? "" : "text-muted"}`}>
          {broken ? `เล่นไม่ได้: ${statusText(track.status)}` : byline(track)}
        </span>
      </button>
      {/* Both share one cell, so showing the buttons never moves the title. */}
      <div className="grid shrink-0 items-center justify-items-end *:[grid-area:1/1]">
        <span className={`text-sm tabular-nums ${onPick ? "" : "group-focus-within:invisible group-hover:invisible"} ${current ? "" : "text-muted"}`}>{track.durationMs ? clock(track.durationMs / 1000) : ""}</span>
        {!onPick && <span className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">{children}</span>}
      </div>
    </div>
  );
}
