import { useEffect, useRef } from "react";
import { actions, currentTrack, fromPlayer, useStore } from "../app/store";
import { isMini } from "../app/window";
import { Snail } from "../character/Snail";
import { useLook } from "../theme/look";
import { Button } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { load, mount, type Request } from "./youtube";

function YouTubePlayer({ videoId }: { videoId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const request = useRef<Request>(null!);
  const loadId = useStore((s) => s.loadId);
  const loaded = useRef(loadId);

  if (request.current === null || loaded.current !== loadId) {
    const { seconds, player } = useStore.getState();
    request.current = { videoId, seconds, play: player.wantsPlay };
  }
  useEffect(() => mount(host.current!, () => request.current), []);
  useEffect(() => {
    if (loaded.current === loadId) return;
    loaded.current = loadId;
    load(request.current);
  }, [loadId]);

  return <div ref={host} className="stage-picture w-full bg-player-empty" />;
}

/** Rust plays the file; this only shows it and keeps the clock going between Rust's reports. */
function LocalSong() {
  const loadId = useStore((s) => s.loadId);
  const playing = useStore((s) => s.playback === "playing");
  const duration = useStore((s) => (currentTrack(s)?.durationMs ?? 0) / 1000);
  const character = useLook((s) => s.design.character);
  useEffect(() => {
    if (!playing) return;
    const { seconds } = useStore.getState();
    const startedAt = performance.now();
    const tick = () => fromPlayer.progress(Math.min(seconds + (performance.now() - startedAt) / 1000, duration || Infinity), duration);
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [playing, loadId]);
  return (
    <div className="stage-picture grid w-full place-items-center bg-player-empty text-muted">
      {character ? <Snail mood={playing ? "playing" : "paused"} className="w-[min(40%,15rem)]" /> : <Icon name="file" className="size-20" />}
    </div>
  );
}

const halts = {
  clip: ["เพลงนี้ยังไม่มีคลิป", "เลือกคลิปจาก YouTube ก่อนจึงจะเล่นได้"],
  nowhere: ["หยุดเล่นแล้ว", "เพลงนี้เล่นไม่ได้ และไม่มีเพลงอื่นให้ข้ามไป"],
  failures: ["หยุดเล่นแล้ว", "เล่นไม่ได้ 5 เพลงติดกัน ตรวจอินเทอร์เน็ตแล้วลองใหม่ หรือเลือกเพลงอื่น"],
  network: ["ต่อ YouTube ไม่ได้", "ตรวจอินเทอร์เน็ตแล้วลองใหม่"],
  refused: ["YouTube ไม่ให้แอปนี้เล่น", "ลองใหม่ ถ้ายังไม่ได้ให้ออกจากแอปแล้วเปิดอีกครั้ง (153)"],
} as const;

function Message() {
  const libraryEmpty = useStore((s) => s.tracks.length === 0);
  const halt = useStore((s) => (s.playback === "stopped" && s.player.currentId !== null ? s.halt : null));
  const [title, help, action] = halt
    ? [...halts[halt], "เลือกเพลงอื่น"]
    : libraryEmpty
      ? ["ยังไม่มีเพลง", "วางลิงก์ YouTube หรือเลือกไฟล์เพลงในเครื่อง", "เพิ่มเพลง"]
      : ["คิวว่างอยู่", "เลือกเพลงจากคลังเพื่อเริ่มฟัง", "ไปที่คลัง"];
  return (
    <div className="stage-picture flex w-full items-center justify-center gap-6 bg-player-empty px-6">
      <Snail mood={halt ? "error" : "empty"} className="w-36 shrink-0" />
      <div className="max-w-64">
        <h2>{title}</h2>
        <p>{help}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {halt && <Button primary onClick={actions.retry}>{halt === "clip" ? "เลือกคลิป" : "ลองใหม่"}</Button>}
          <Button primary={!halt} onClick={() => actions.go("library")}>{isMini ? "เปิดหน้าต่างหลัก" : action}</Button>
        </div>
      </div>
    </div>
  );
}

/** The YouTube player, the local song, or the snail when there is nothing to play. Nothing is ever drawn over the player. */
export function Stage() {
  const track = useStore(currentTrack);
  const stopped = useStore((s) => s.playback === "stopped");
  if (!track || stopped) return <Message />;
  return track.videoId ? <YouTubePlayer videoId={track.videoId} /> : <LocalSong />;
}
