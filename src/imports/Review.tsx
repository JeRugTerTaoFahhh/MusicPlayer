import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, explain, type Answer, type Clip, type Question } from "../app/api";
import { actions, byline, useStore } from "../app/store";
import { Cover } from "../library/TrackRow";
import { clock } from "../ui/clock";
import { Button, TextField } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { TaskHeading } from "./TaskHeading";

const CLOSE_MS = 10_000;

/** What sets a clip apart from the song it should be. */
export function difference(song: { durationMs: number | null }, clip: Clip): string {
  if (clip.otherVersion) return "เป็นคนละเวอร์ชัน";
  if (!song.durationMs || !clip.durationMs) return "";
  const apart = clip.durationMs - song.durationMs;
  return Math.abs(apart) < CLOSE_MS ? "" : `${apart > 0 ? "ยาวกว่า" : "สั้นกว่า"} ${clock(Math.abs(apart) / 1000)}`;
}

export function Choice({ videoId, title, detail, note, action }: { videoId: string | null; title: string; detail: string; note?: string; action: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2">
      <Cover videoId={videoId} />
      <div className="min-w-0 flex-1 leading-normal">
        <p className="line-clamp-2" title={title}>{title}</p>
        <p className="text-sm text-muted">{detail}</p>
        {note && <p className="text-sm text-warning">{note}</p>}
      </div>
      {videoId && (
        <a href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noreferrer" aria-label={`เปิด ${title} ใน YouTube`} title="เปิดใน YouTube" className="grid size-10 shrink-0 place-items-center rounded-ui hover:bg-text/10">
          <Icon name="expand" />
        </a>
      )}
      {action}
    </li>
  );
}

export function PasteLink({ busy, onPaste }: { busy: boolean; onPaste: (url: string) => void }) {
  const [url, setUrl] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onPaste(url);
  };
  return (
    <form onSubmit={submit} className="flex items-end gap-3">
      <TextField label="วางลิงก์วิดีโอเอง" className="min-w-0 flex-1" value={url} onChange={(e) => setUrl(e.currentTarget.value)} placeholder="https://www.youtube.com/watch?v=" spellCheck={false} />
      <Button type="submit" disabled={busy || !url.trim()}>ใช้ลิงก์นี้</Button>
    </form>
  );
}

function Ask({ song, busy, onAnswer }: { song: Question; busy: boolean; onAnswer: (answer: Answer) => void }) {
  const inLibrary = useStore((s) => (song.trackId === null ? undefined : s.byId.get(song.trackId)));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current!.focus(), []);
  const length = (ms: number | null) => (ms ? clock(ms / 1000) : "");
  const ask = inLibrary
    ? "อาจเป็นเพลงนี้ในคลัง ใช่เพลงเดียวกันไหม"
    : song.clips.length > 0
      ? "เลือกคลิปที่ตรงกับเพลงนี้"
      : "ไม่พบคลิปที่เล่นได้ วางลิงก์เองหรือข้ามเพลงนี้";
  return (
    <>
      <div>
        <h2 ref={heading} tabIndex={-1} className="text-[1.25rem] outline-none">{song.title}</h2>
        <p>{[song.artist.replaceAll(";", ", "), length(song.durationMs)].filter(Boolean).join(", ")}</p>
      </div>
      <div>
        <p>{ask}</p>
        <ul>
          {inLibrary && (
            <Choice
              videoId={inLibrary.videoId} title={inLibrary.title} detail={[byline(inLibrary), length(inLibrary.durationMs)].filter(Boolean).join(", ")}
              action={<Button primary disabled={busy} onClick={() => onAnswer({ kind: "library" })}>ใช่</Button>}
            />
          )}
          {!inLibrary && song.clips.map((clip) => (
            <Choice
              key={clip.videoId} videoId={clip.videoId} title={clip.title} detail={[clip.channel, length(clip.durationMs)].filter(Boolean).join(", ")} note={difference(song, clip)}
              action={<Button disabled={busy} aria-label={`ใช้คลิป ${clip.title}`} onClick={() => onAnswer({ kind: "clip", video_id: clip.videoId })}>ใช้</Button>}
            />
          ))}
        </ul>
        {inLibrary && <Button className="mt-2" disabled={busy} onClick={() => onAnswer({ kind: "search" })}>ไม่ใช่ ให้ค้นใน YouTube</Button>}
      </div>
      <PasteLink busy={busy} onPaste={(url) => onAnswer({ kind: "link", url })} />
    </>
  );
}

/** Asks about one uncertain song at a time. */
export function Review() {
  const waiting = useStore((s) => s.spotify?.review ?? 0);
  const importing = useStore((s) => (s.spotify?.imported ?? 0) > 0);
  const unfinished = useStore((s) => s.spotify !== null);
  const [songs, setSongs] = useState<Question[] | null>(null);
  const [answered, setAnswered] = useState<Question[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const song = songs?.[0];

  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    try {
      await action();
    } catch (error) {
      setProblem(explain(error));
    }
    setBusy(false);
  };
  // Also when a search under way finds more songs to ask about.
  useEffect(() => {
    if (songs === null || (songs.length === 0 && waiting > 0)) void attempt(async () => setSongs(await api.spotifyQuestions()));
  }, [songs, waiting]);

  const answer = (given: Answer) =>
    attempt(async () => {
      await actions.answerSpotify(song!, given);
      setSongs(songs!.slice(1));
      // A library song has its clip at once, so only skipping it can be taken back.
      if (song!.forTrack === null || given.kind === "skip") setAnswered([...answered, song!]);
    });
  const undo = () =>
    attempt(async () => {
      const last = answered.at(-1)!;
      await actions.answerSpotify(last, { kind: "undo" });
      setSongs([last, ...songs!]);
      setAnswered(answered.slice(0, -1));
    });
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-6">
      <TaskHeading back="spotify" aside={waiting > 0 && <p className="text-muted">เหลือ {waiting} เพลง</p>}>ตรวจเพลง</TaskHeading>
      <div className="grid max-w-[68ch] gap-5 px-3">
        {song && <Ask key={song.id} song={song} busy={busy} onAnswer={answer} />}
        {songs?.length === 0 && waiting === 0 && (
          <div>
            <h2>ตรวจครบแล้ว</h2>
            {importing && <p>ขั้นต่อไปคือเพิ่มเพลงที่เลือกไว้เข้าคลัง</p>}
            <Button primary className="mt-3" onClick={() => actions.openTask(unfinished ? "spotify" : null)}>{unfinished ? "ไปต่อ" : "กลับไปคลัง"}</Button>
          </div>
        )}
        <p role="alert" className={problem ? "text-warning" : "sr-only"}>{problem}</p>
        <div className="flex flex-wrap gap-3">
          {song && <Button disabled={busy} onClick={() => answer({ kind: "skip" })}>{song.forTrack === null ? "ไม่เอาเพลงนี้" : "ข้ามเพลงนี้"}</Button>}
          {song && songs!.length > 1 && <Button disabled={busy} onClick={() => setSongs([...songs!.slice(1), song])}>ไว้ทีหลัง</Button>}
          {answered.length > 0 && <Button disabled={busy} onClick={undo}>ย้อนเพลงก่อน</Button>}
        </div>
      </div>
    </section>
  );
}
