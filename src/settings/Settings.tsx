import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, explain, type BackupContent, type Discord } from "../app/api";
import { actions, useStore } from "../app/store";
import { Sources } from "../inbox/Sources";
import { Button, TextField } from "../ui/controls";

function Link({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-4">{children}</a>;
}

function ApiKey() {
  const hasApiKey = useStore((s) => s.hasApiKey);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await actions.setApiKey(key);
      setMessage("บันทึกแล้ว ไปที่คลังเพื่อนำเข้าเพลงได้เลย");
      setKey("");
    } catch (error) {
      setMessage(explain(error));
    }
    setBusy(false);
  };
  return (
    <section className="grid gap-3">
      <h2>YouTube API key</h2>
      <p>{hasApiKey ? "มี key แล้ว เก็บอยู่ใน Windows Credential Manager" : "ใช้ดึงรายชื่อเพลงจากเพลย์ลิสต์ วิธีขออยู่ใน README"}</p>
      <form onSubmit={submit} className="flex items-end gap-3">
        <TextField label={hasApiKey ? "เปลี่ยน key" : "วาง key"} type="password" autoComplete="off" className="min-w-0 flex-1" value={key} onChange={(e) => setKey(e.currentTarget.value)} />
        <Button type="submit" primary disabled={busy || !key.trim()}>{busy ? "กำลังตรวจ" : "บันทึก"}</Button>
        {hasApiKey && <Button onClick={() => { setMessage(""); void actions.deleteApiKey(); }}>ลบ key</Button>}
      </form>
      <p role="status">{message}</p>
    </section>
  );
}

const links: Record<Discord["link"], string> = {
  off: "",
  connecting: "กำลังต่อ Discord",
  ready: "ต่อกับ Discord แล้ว สถานะขึ้นเมื่อเพลงเล่น",
  closed: "ไม่พบ Discord ในเครื่องนี้ เปิดโปรแกรม Discord แล้วเล่นเพลง",
  bad_id: "Discord ไม่รู้จัก Application ID นี้ ตรวจว่าคัดลอกครบ",
  refused: "Discord ไม่รับสถานะ ลองปิดแล้วเปิดใหม่",
};

function DiscordStatus() {
  const { id, on, link } = useStore((s) => s.discord);
  const [typed, setTyped] = useState(id);
  const [problem, setProblem] = useState("");
  const save = async (to: string, show: boolean) => {
    try {
      await actions.setDiscord(to, show);
      setProblem("");
    } catch (error) {
      setProblem(explain(error));
    }
  };
  return (
    <section className="grid gap-3">
      <h2>สถานะใน Discord</h2>
      <p>คนที่เห็นโปรไฟล์คุณใน Discord จะเห็นชื่อเพลง ศิลปิน และปกของเพลงที่กำลังเล่น</p>
      {!id && <p>สร้างแอปที่ <Link href="https://discord.com/developers/applications">Discord Developer Portal</Link> ชื่อแอปคือชื่อที่จะขึ้นในสถานะ แล้ววาง Application ID ที่นี่</p>}
      <form onSubmit={(event) => { event.preventDefault(); void save(typed, true); }} className="flex items-end gap-3">
        <TextField label="Application ID" inputMode="numeric" autoComplete="off" className="min-w-0 flex-1" value={typed} onChange={(e) => setTyped(e.currentTarget.value)} />
        <Button type="submit" primary disabled={!typed.trim() || typed.trim() === id}>บันทึก</Button>
      </form>
      {id && (
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={on} onChange={(e) => save(id, e.currentTarget.checked)} />
          แสดงเพลงที่กำลังเล่น
        </label>
      )}
      <p role="status">{problem || (on ? links[link] : "")}</p>
    </section>
  );
}

const day = new Intl.DateTimeFormat("th-TH", { dateStyle: "long" });

function Backup() {
  const songs = useStore((s) => s.tracks.length);
  const [latest, setLatest] = useState<string | null>(null);
  const [found, setFound] = useState<BackupContent | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => void api.backupLatest().then(setLatest), []);

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    try {
      setMessage(await action());
    } catch (error) {
      setMessage(explain(error));
    }
    setBusy(false);
  };
  const pick = () => run(async () => { setFound(await api.backupPick()); return ""; });
  const restore = () => run(async () => { setFound(null); await actions.restoreBackup(); return ""; });
  return (
    <section className="grid gap-3">
      <h2>สำรองคลัง</h2>
      <p>
        แอปเก็บสำเนาไว้ในเครื่องวันละครั้ง 7 สำเนาล่าสุด {latest ? `ล่าสุดวันที่ ${day.format(new Date(`${latest}T00:00`))}` : "ตอนนี้ยังไม่มีสำเนา"} ส่งออกไปเก็บที่อื่นด้วย เผื่อเครื่องเสียหรือย้ายเครื่อง
      </p>
      {found ? (
        <div className="grid gap-3">
          <p>ไฟล์นี้มี {found.songs} เพลง และ {found.playlists} เพลย์ลิสต์ จะแทนที่คลังตอนนี้ที่มี {songs} เพลง รวมถึงคิว ธีม และการตั้งค่า คลังตอนนี้จะถูกเก็บสำเนาไว้ก่อน</p>
          <div className="flex flex-wrap gap-3">
            <Button primary disabled={busy} onClick={restore}>แทนที่คลังตอนนี้</Button>
            <Button disabled={busy} onClick={() => setFound(null)}>ยกเลิก</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <Button disabled={busy} onClick={() => run(async () => ((await api.backupExport()) ? "ส่งออกแล้ว" : ""))}>ส่งออกคลัง</Button>
          <Button disabled={busy} onClick={pick}>กู้คืนจากไฟล์</Button>
        </div>
      )}
      <p role="status">{message}</p>
    </section>
  );
}

const shortcuts = [
  ["Space", "เล่นหรือหยุด"],
  ["Ctrl + → / ←", "เพลงถัดไป / เพลงก่อนหน้า"],
  ["Shift + → / ←", "ข้ามไปข้างหน้า / ถอยหลัง 10 วินาที"],
  ["Ctrl + ↑ / ↓", "เพิ่ม / ลดเสียง"],
  ["Ctrl + M", "ปิดหรือเปิดเสียง"],
  ["Ctrl + F", "ค้นหาในคลัง"],
];

export function Settings() {
  const autostart = useStore((s) => s.autostart);
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-8">
      <div className="grid max-w-[62ch] gap-8">
        <h1>ตั้งค่า</h1>
        <ApiKey />
        <Sources />
        <DiscordStatus />
        <Backup />
        <section className="grid gap-2">
          <h2>เปิดพร้อมเครื่อง</h2>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={autostart} onChange={(e) => actions.setAutostart(e.currentTarget.checked)} />
            เปิดแอปไว้ใน tray เมื่อเข้าสู่ Windows
          </label>
        </section>
        <section className="grid gap-2">
          <h2>คีย์ลัด</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
            {shortcuts.map(([keys, does]) => (
              <div key={keys} className="contents">
                <dt className="font-semibold">{keys}</dt>
                <dd>{does}</dd>
              </div>
            ))}
          </dl>
          <p className="text-muted">ใช้ไม่ได้ขณะพิมพ์ ปุ่มมีเดียบนคีย์บอร์ดใช้ได้แม้อยู่ในแอปอื่นหรือใน tray</p>
        </section>
        <section className="grid gap-2">
          <h2>ปิดหน้าต่างกับออกจากแอป</h2>
          <p>ปิดหน้าต่างแล้วแอปย้ายไปอยู่ใน tray เพลง YouTube จะหยุด ส่วนไฟล์ในเครื่องเล่นต่อ ถ้าต้องการปิดจริง คลิกขวาที่ไอคอนใน tray แล้วเลือก "ออกจากแอป"</p>
        </section>
        <section className="grid gap-2">
          <h2>ข้อมูลและความเป็นส่วนตัว</h2>
          <p>แอปนี้ใช้บริการ YouTube API การใช้งานถือว่ายอมรับ <Link href="https://www.youtube.com/t/terms">ข้อกำหนดของ YouTube</Link> และ <Link href="https://policies.google.com/privacy">นโยบายความเป็นส่วนตัวของ Google</Link></p>
          <p>คลังเพลง คิว การตั้งค่า และวิดีโอที่ extension ส่งมาอยู่ในเครื่องนี้เท่านั้น ยกเว้นเพลงที่กำลังเล่นถ้าเปิดสถานะใน Discord เมื่อเล่นเพลง YouTube จะได้รับข้อมูลการเล่นและใช้คุกกี้ตามนโยบายของ Google</p>
        </section>
      </div>
    </section>
  );
}
