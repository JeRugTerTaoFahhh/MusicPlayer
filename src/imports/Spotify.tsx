import { useState } from "react";
import type { Columns, SpotifySummary } from "../app/api";
import { actions, useStore } from "../app/store";
import { Button } from "../ui/controls";
import { Menu, MenuItem } from "../ui/Menu";
import { TaskHeading } from "./TaskHeading";

const SEARCHES_A_DAY = 100;

export function estimate(searches: number): string {
  const days = Math.ceil(searches / SEARCHES_A_DAY);
  const cost = `ต้องค้นใน YouTube ประมาณ ${searches} ครั้ง จากโควตาวันละ ${SEARCHES_A_DAY}`;
  return days > 1 ? `${cost} ใช้ราว ${days} วัน หยุดแล้วทำต่อได้` : cost;
}

function counts({ add, duplicate, skip, review, imported }: SpotifySummary): string {
  if (imported === 0) return [review && `รอตรวจ ${review} เพลง`, skip && `ข้าม ${skip}`].filter(Boolean).join(", ");
  return [`เพิ่ม ${add} เพลง`, duplicate && `ข้ามเพลงซ้ำ ${duplicate}`, skip && `ไม่เอา ${skip}`, review && `รอตรวจ ${review}`].filter(Boolean).join(", ");
}

const nameOf = ({ imported }: SpotifySummary) => (imported > 0 ? "Spotify" : "หาคลิป");

/** One line in the library while a search or an import waits, which can be days because of the quota. */
export function SpotifyStrip() {
  const summary = useStore((s) => s.spotify);
  if (!summary) return null;
  const { add, review, search, searching } = summary;
  const left = [search && (searching ? `กำลังค้นอีก ${search}` : `รอค้น ${search}`), review && `รอตรวจ ${review}`, add && `พร้อมเพิ่ม ${add}`].filter(Boolean);
  return (
    <div className="mx-3 mb-2 flex items-center gap-3 rounded-ui bg-surface py-1.5 pr-1.5 pl-4">
      <p className="min-w-0 flex-1 truncate"><strong className="font-semibold">{nameOf(summary)}</strong> {left.join(", ") || "ไม่มีเพลงใหม่"}</p>
      <Button onClick={() => actions.openTask("spotify")}>ดูและทำต่อ</Button>
    </div>
  );
}

/** How far the search or a Spotify import has come, and what to do next. */
export function SpotifyProgress() {
  const summary = useStore((s) => s.spotify!);
  const problem = useStore((s) => s.spotifyProblem);
  const [cancelling, setCancelling] = useState(false);
  const { add, review, search, unsearched, imported, searching } = summary;
  const settled = search === 0 && review === 0;
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-6">
      <TaskHeading back={null}>{imported > 0 ? "นำเข้าจาก Spotify" : "หาคลิปให้เพลงในคลัง"}</TaskHeading>
      <div className="grid max-w-[62ch] gap-5 px-3">
        <div role="status">
          <p className="font-semibold">{counts(summary)}</p>
          {search > 0 && <p>{searching ? `กำลังค้นใน YouTube เหลือ ${search} เพลง ปิดหน้านี้ได้` : estimate(search)}</p>}
          {problem && <p className="text-warning">{problem}</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          {searching && <Button onClick={actions.stopSpotifySearch}>หยุดค้น</Button>}
          {search > 0 && !searching && <Button primary onClick={actions.searchSpotify}>ค้นใน YouTube</Button>}
          {unsearched > 0 && !searching && <Button onClick={() => actions.commitSpotify(true)}>เพิ่มโดยไม่ค้น</Button>}
          {review > 0 && <Button primary={search === 0} onClick={() => actions.openTask("review")}>ตรวจ {review} เพลง</Button>}
          {add > 0 && <Button primary={settled} onClick={() => actions.commitSpotify(false)}>เพิ่มเข้าคลัง</Button>}
          {settled && add === 0 && <Button primary onClick={() => actions.commitSpotify(false)}>เสร็จแล้ว</Button>}
          {!(settled && add === 0) && (
            <Button onClick={() => (cancelling ? actions.cancelSpotify() : setCancelling(true))} onBlur={() => setCancelling(false)}>
              {cancelling ? (imported > 0 ? "ยืนยันทิ้งรายการนี้" : "ยืนยันเลิกหา") : "ยกเลิก"}
            </Button>
          )}
        </div>
        {imported === 0 && <p className="text-muted">เพลงที่ได้คลิปแล้วเล่นได้เลย เพลงที่ไม่แน่ใจจะให้คุณตรวจ</p>}
        {unsearched > 0 && !searching && <p className="text-muted">ถ้าไม่ค้น เพลงจะเข้าคลังทันที แต่ยังเล่นไม่ได้จนกว่าจะกดที่เพลงแล้วเลือกคลิป</p>}
        {add > 0 && !settled && <p className="text-muted">เพิ่มเข้าคลังตอนนี้ได้ เพลงที่ยังไม่ค้นหรือยังไม่ตรวจจะรออยู่ที่นี่</p>}
      </div>
    </section>
  );
}

const fields: [keyof Columns, string][] = [["title", "ชื่อเพลง"], ["artist", "ศิลปิน"], ["duration", "ความยาว"], ["id", "ลิงก์หรือ ID ของ Spotify"]];

/** Lets the user say which column of the CSV holds what. */
export function ChooseColumns() {
  const sheet = useStore((s) => s.sheet!);
  const [columns, setColumns] = useState(sheet.guess);
  const [busy, setBusy] = useState(false);
  const compare = async () => {
    setBusy(true);
    await actions.compareSpotify(columns);
    setBusy(false);
  };
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-6">
      <TaskHeading back={null}>เลือกคอลัมน์</TaskHeading>
      <div className="grid max-w-[62ch] gap-5 px-3">
        <p>{sheet.name} มี {sheet.count} แถว ตรวจว่าแต่ละช่องตรงกับข้อมูลในไฟล์</p>
        <dl className="grid gap-4">
          {fields.map(([field, label]) => {
            const chosen = sheet.columns[columns[field] ?? -1];
            return (
              <div key={field} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-start gap-x-4">
                <dt className="pt-1.5 font-semibold">{label}</dt>
                <dd>
                  <Menu label={`คอลัมน์ของ${label}`} value={chosen?.name ?? (field === "title" ? "เลือกคอลัมน์" : "ไม่มี")}>
                    {(close) => (
                      <>
                        {field !== "title" && <MenuItem chosen={!chosen} onSelect={() => { setColumns({ ...columns, [field]: null }); close(); }}>ไม่มี</MenuItem>}
                        {sheet.columns.map((column, i) => (
                          <MenuItem key={i} chosen={columns[field] === i} onSelect={() => { setColumns({ ...columns, [field]: i }); close(); }}>{column.name || `คอลัมน์ที่ ${i + 1}`}</MenuItem>
                        ))}
                      </>
                    )}
                  </Menu>
                  {chosen && <p className="truncate pt-1 text-sm text-muted" title={chosen.example}>{chosen.example ? `เช่น ${chosen.example}` : "คอลัมน์นี้ว่าง"}</p>}
                </dd>
              </div>
            );
          })}
        </dl>
        <p className="text-muted">ศิลปินและความยาวช่วยให้จับคู่แม่นขึ้น ถ้าไม่มีจะต้องตรวจเองมากขึ้น</p>
        <Button primary className="justify-self-start" disabled={busy || columns.title === null} onClick={compare}>{busy ? "กำลังเทียบ" : "เทียบกับคลัง"}</Button>
      </div>
    </section>
  );
}
