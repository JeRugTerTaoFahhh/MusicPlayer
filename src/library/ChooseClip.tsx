import { useState } from "react";
import { api, explain, type Clip, type Track } from "../app/api";
import { actions, byline, lacksClip, statusText } from "../app/store";
import { Choice, difference, PasteLink } from "../imports/Review";
import { TaskHeading } from "../imports/TaskHeading";
import { clock } from "../ui/clock";
import { Button } from "../ui/controls";

/** Results by song, so coming back to this page does not cost another search. */
const searched = new Map<number, Clip[]>();

/** Finds a clip for a song that has none, or whose video can no longer play. */
export function ChooseClip({ track }: { track: Track }) {
  const [clips, setClips] = useState(searched.get(track.id));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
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
  const search = () =>
    attempt(async () => {
      const found = await api.otherClips(track.id);
      searched.set(track.id, found);
      setClips(found);
    });
  const use = (url: string) => attempt(async () => { await actions.replaceClip(track, url); searched.delete(track.id); });
  const length = (ms: number | null) => (ms ? clock(ms / 1000) : "");
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-6">
      <TaskHeading back={null}>{lacksClip(track) ? "เลือกคลิป" : "เลือกคลิปใหม่"}</TaskHeading>
      <div className="grid max-w-[68ch] gap-5 px-3">
        <div>
          <h2>{track.title}</h2>
          <p>{[byline(track), length(track.durationMs)].filter(Boolean).join(", ")}</p>
          {track.status !== "ok" && !lacksClip(track) && <p className="text-warning">เล่นไม่ได้: {statusText(track.status)}</p>}
        </div>
        {clips === undefined ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button primary disabled={busy} onClick={search}>{busy ? "กำลังค้น" : "ค้นใน YouTube"}</Button>
            <p className="text-muted">ใช้ 1 จาก 100 ครั้งที่ค้นได้ต่อวัน</p>
          </div>
        ) : clips.length === 0 ? (
          <p>ไม่พบคลิปที่เล่นได้ ถ้ารู้จักคลิปที่ใช้แทนได้ให้วางลิงก์</p>
        ) : (
          <ul>
            {clips.map((clip) => (
              <Choice
                key={clip.videoId} videoId={clip.videoId} title={clip.title} detail={[clip.channel, length(clip.durationMs)].filter(Boolean).join(", ")} note={difference(track, clip)}
                action={<Button disabled={busy} aria-label={`ใช้คลิป ${clip.title}`} onClick={() => use(`https://www.youtube.com/watch?v=${clip.videoId}`)}>ใช้</Button>}
              />
            ))}
          </ul>
        )}
        <PasteLink busy={busy} onPaste={use} />
        <p role="alert" className={problem ? "text-warning" : "sr-only"}>{problem}</p>
      </div>
    </section>
  );
}
