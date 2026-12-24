import { useRef, useState, type FormEvent } from "react";
import { api, explain } from "../app/api";
import { actions, useStore } from "../app/store";
import { Button, TextField } from "../ui/controls";

function Pairing() {
  const { paired, listening } = useStore((s) => s.inbox);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const field = useRef<HTMLDivElement>(null);

  const create = async () => {
    try {
      setCode(await api.pairExtension());
      setMessage("วางรหัสนี้ใน extension รหัสจะแสดงครั้งเดียว");
    } catch (error) {
      setMessage(explain(error));
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setMessage("คัดลอกแล้ว วางใน extension แล้วกดจับคู่");
    } catch {
      field.current!.querySelector("input")!.select();
      setMessage("กด Ctrl+C เพื่อคัดลอก");
    }
  };
  if (!listening) return <p className="text-warning">รับเพลงจาก Chrome ไม่ได้ เพราะโปรแกรมอื่นใช้พอร์ต 47831 อยู่ ปิดโปรแกรมนั้นแล้วเปิดแอปนี้ใหม่</p>;
  return (
    <>
      {!code && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 basis-64">{paired ? "สร้างรหัสไว้แล้ว ถ้าสร้างใหม่ต้องจับคู่ extension อีกครั้ง" : "ติดตั้ง extension ตาม README แล้วสร้างรหัสไปวางใน extension"}</p>
          <Button onClick={create}>{paired ? "สร้างรหัสใหม่" : "สร้างรหัสจับคู่"}</Button>
        </div>
      )}
      {code && (
        <div ref={field} className="flex items-end gap-3">
          <TextField label="รหัสจับคู่" readOnly value={code} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1" />
          <Button primary onClick={copy}>คัดลอก</Button>
          <Button onClick={() => { setCode(""); setMessage(""); }}>ปิด</Button>
        </div>
      )}
      <p role="status">{message}</p>
    </>
  );
}

function Playlist() {
  const playlist = useStore((s) => s.inbox.playlist);
  const hasApiKey = useStore((s) => s.hasApiKey);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const save = async (link: string, done: string) => {
    setBusy(true);
    try {
      await api.setInboxPlaylist(link);
      setMessage(done);
      setUrl("");
    } catch (error) {
      setMessage(explain(error));
    }
    setBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(url, "ใช้เพลย์ลิสต์นี้แล้ว เพลงจะเข้ามาในเพลงใหม่");
  };
  return (
    <section className="grid gap-3">
      <h2>เพลย์ลิสต์ Inbox</h2>
      <p>สร้างเพลย์ลิสต์แบบไม่เป็นสาธารณะ (unlisted) ใน YouTube แล้ววางลิงก์ที่นี่ แอปจะดูเพลงที่เพิ่มเข้าไปทุก 30 นาที ใช้เพิ่มเพลงจากโทรศัพท์ได้</p>
      {playlist ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 basis-64"><a href={`https://www.youtube.com/playlist?list=${playlist}`} target="_blank" rel="noreferrer" className="underline underline-offset-4">เปิดเพลย์ลิสต์ที่ใช้อยู่</a></p>
          <Button disabled={busy} onClick={() => save("", "เลิกใช้แล้ว เพลงที่เข้ามาแล้วยังอยู่")}>เลิกใช้</Button>
        </div>
      ) : hasApiKey ? (
        <form onSubmit={submit} className="flex items-end gap-3">
          <TextField label="ลิงก์เพลย์ลิสต์" className="min-w-0 flex-1" value={url} onChange={(e) => setUrl(e.currentTarget.value)} placeholder="https://www.youtube.com/playlist?list=" spellCheck={false} />
          <Button type="submit" disabled={busy || !url.trim()}>{busy ? "กำลังตรวจ" : "ใช้เพลย์ลิสต์นี้"}</Button>
        </form>
      ) : <p className="text-muted">ใส่ YouTube API key ด้านบนก่อน</p>}
      <p role="status">{message}</p>
    </section>
  );
}

/** Settings for where "เพลงใหม่" gets its songs. */
export function Sources() {
  const { capture, addAtOnce } = useStore((s) => s.inbox);
  return (
    <>
      <section className="grid gap-3">
        <h2>เพลงใหม่จาก Chrome</h2>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={capture} onChange={(e) => actions.setCapture(e.currentTarget.checked)} />
          เก็บเพลงจาก Chrome
        </label>
        <Pairing />
      </section>
      <Playlist />
      <section className="grid gap-2">
        <h2>เมื่อมีเพลงใหม่</h2>
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={addAtOnce} onChange={(e) => actions.setAddAtOnce(e.currentTarget.checked)} />
          เพิ่มเข้าคลังทันที
        </label>
        <p className="text-muted">คลิปนอกหมวดเพลง หรือคล้ายเพลงที่มีอยู่แล้ว ยังรอให้คุณเลือกในหน้าเพลงใหม่</p>
      </section>
    </>
  );
}
