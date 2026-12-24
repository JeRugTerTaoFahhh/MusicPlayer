import { listen } from "@tauri-apps/api/event";
import { useEffect, useState, type FormEvent } from "react";
import { api, explain, type FilesFound, type ImportSummary } from "../app/api";
import { actions, useStore } from "../app/store";
import { Button, TextField } from "../ui/controls";

function counts({ add, duplicate, unavailable }: ImportSummary) {
  return [`เพิ่ม ${add} เพลง`, duplicate && `ข้ามเพลงซ้ำ ${duplicate}`, unavailable && `ข้ามคลิปที่เล่นไม่ได้ ${unavailable}`].filter(Boolean).join(", ");
}

const fileCounts = ({ add, duplicate, unreadable }: FilesFound) =>
  [`เพิ่ม ${add} ไฟล์`, duplicate && `ข้ามไฟล์ที่มีแล้ว ${duplicate}`, unreadable && `ข้ามไฟล์ที่อ่านไม่ได้ ${unreadable}`].filter(Boolean).join(", ");

export function Import() {
  const hasApiKey = useStore((s) => s.hasApiKey);
  const imports = useStore((s) => s.imports);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState(0);
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<FilesFound | null>(null);

  useEffect(() => {
    const listening = listen<number>("import-progress", (e) => setRead(e.payload));
    return () => void listening.then((stop) => stop());
  }, []);

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setRead(0);
    setMessage("");
    try {
      setMessage((await action()) ?? "");
    } catch (error) {
      setMessage(explain(error));
    }
    await actions.refreshImports();
    setBusy(false);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { mixVideoOnly } = await api.importStart(url);
      setUrl("");
      if (mixVideoOnly) return "ลิงก์นี้เป็น Mix ซึ่ง YouTube ไม่ให้ดึงทั้งรายการ จึงได้เฉพาะวิดีโอในลิงก์ เพลงที่เหลือให้เปิดฟังใน Chrome แล้ว extension จะเก็บให้ เปิดใช้ได้ที่หน้าตั้งค่า";
    });
  };

  const pick = (folder: boolean) =>
    run(async () => {
      const found = await api.filesPick(folder);
      if (found && found.add + found.duplicate + found.unreadable === 0) return "ไม่พบไฟล์ MP3, FLAC หรือ M4A ในที่ที่เลือก";
      if (found) setFiles(found);
    });

  return (
    <div className="grid gap-3 px-3 pb-4">
      {!hasApiKey && (
        <div className="flex flex-wrap items-center gap-4">
          <p className="flex-1 basis-64">ต้องมี YouTube API key ก่อนจึงจะนำเข้าจาก YouTube ได้</p>
          <Button primary onClick={() => actions.go("settings")}>ใส่ API key</Button>
        </div>
      )}
      {hasApiKey && <form onSubmit={submit} className="flex items-end gap-3">
        <TextField label="ลิงก์เพลย์ลิสต์หรือวิดีโอ YouTube" className="min-w-0 flex-1" value={url} onChange={(e) => setUrl(e.currentTarget.value)} placeholder="https://www.youtube.com/playlist?list=" spellCheck={false} />
        <Button type="submit" disabled={busy || !url.trim()}>ดึงรายการ</Button>
      </form>}
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 basis-56">ไฟล์ MP3, FLAC, M4A ในเครื่องที่คุณมีสิทธิ์ใช้</p>
        <Button disabled={busy} onClick={() => pick(false)}>เลือกไฟล์</Button>
        <Button disabled={busy} onClick={() => pick(true)}>เลือกโฟลเดอร์</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 basis-56">รายชื่อเพลงจาก Spotify เป็นไฟล์ CSV</p>
        <Button disabled={busy} onClick={() => run(actions.pickSpotify)}>เลือก CSV</Button>
      </div>
      <p role="status" className={busy || message ? "max-w-[65ch]" : "sr-only"}>{busy ? (read ? `อ่านแล้ว ${read} รายการ` : "กำลังอ่านรายการ") : message}</p>
      {!busy && files && (
        <div className="flex flex-wrap items-center gap-3 rounded-ui bg-surface px-4 py-3">
          <p className="flex-1 basis-52">{fileCounts(files)}</p>
          {files.add > 0 && <Button primary onClick={() => run(async () => { await actions.commitFiles(); setFiles(null); return `เพิ่มแล้ว ${files.add} ไฟล์`; })}>เพิ่มเข้าคลัง</Button>}
          <Button onClick={() => run(async () => { await api.filesCancel(); setFiles(null); })}>{files.add > 0 ? "ยกเลิก" : "ปิด"}</Button>
        </div>
      )}
      {!busy && imports.map((item) => (
        <div key={item.id} className="flex flex-wrap items-center gap-3 rounded-ui bg-surface px-4 py-3">
          <p className="flex-1 basis-52">{item.complete ? counts(item) : `ดึงค้างไว้ที่ ${item.add + item.duplicate + item.unavailable} รายการ`}</p>
          {!item.complete ? (
            <Button primary onClick={() => run(async () => void (await api.importResume(item.id)))}>ดึงต่อ</Button>
          ) : item.add > 0 && (
            <Button primary onClick={() => run(() => actions.commitImport(item.id))}>เพิ่มเข้าคลัง</Button>
          )}
          <Button onClick={() => run(() => actions.cancelImport(item.id))}>{item.complete && item.add === 0 ? "ปิด" : "ยกเลิก"}</Button>
        </div>
      ))}
    </div>
  );
}
