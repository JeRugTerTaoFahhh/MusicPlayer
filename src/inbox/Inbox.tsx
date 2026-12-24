import { useRef } from "react";
import { explain, type InboxItem } from "../app/api";
import { actions, useStore } from "../app/store";
import { Cover } from "../library/TrackRow";
import { VirtualList } from "../library/VirtualList";
import { clock } from "../ui/clock";
import { Button, IconButton } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { ConfirmItem, Menu, MenuItem } from "../ui/Menu";

function Row({ item, onKeep, onReject }: { item: InboxItem; onKeep: () => void; onReject: () => void }) {
  const similar = useStore((s) => (item.similarTo === null ? undefined : s.byId.get(item.similarTo)));
  const doubt = !item.music ? "ไม่ได้อยู่ในหมวดเพลง" : similar ? `คล้าย "${similar.title}" ในคลัง` : "";
  const detail = [item.artist, item.durationMs && clock(item.durationMs / 1000)].filter(Boolean).join(", ");
  return (
    <div className="flex h-full items-center gap-3 rounded-ui px-3 hover:bg-text/6">
      <Cover videoId={item.videoId} />
      <div className="min-w-0 flex-1 leading-normal">
        <p className="truncate" title={item.title}>{item.title}</p>
        <p className={`truncate text-sm ${doubt ? "text-warning" : "text-muted"}`} title={doubt || detail}>{doubt || detail}</p>
      </div>
      <div className="flex shrink-0 items-center">
        <a href={`https://www.youtube.com/watch?v=${item.videoId}`} target="_blank" rel="noreferrer" aria-label={`เปิด ${item.title} ใน YouTube`} title="เปิดใน YouTube" className="grid size-10 shrink-0 place-items-center rounded-ui hover:bg-text/10">
          <Icon name="expand" />
        </a>
        <IconButton icon="delete" label={`ลบ ${item.title}`} title="ลบ และไม่รับเพลงนี้อีก" onClick={onReject} />
        <Button data-main aria-label={`เก็บ ${item.title}`} className="ml-1" onClick={onKeep}>เก็บ</Button>
      </div>
    </div>
  );
}

function Empty() {
  const connected = useStore((s) => s.inbox.paired || s.inbox.playlist !== null);
  return connected ? (
    <p className="max-w-[60ch] px-3">ยังไม่มีเพลงใหม่ วิดีโอที่เปิดค้างไว้ใน Chrome 45 วินาที หรือเพลงที่ใส่ในเพลย์ลิสต์ Inbox จะมารอที่นี่</p>
  ) : (
    <div className="grid max-w-[60ch] justify-items-start gap-3 px-3">
      <p>เพลงที่คุณฟังใน Chrome หรือใส่ในเพลย์ลิสต์ Inbox บน YouTube มารอที่นี่ได้ เลือกก่อนว่าจะรับจากทางไหน</p>
      <Button primary onClick={() => actions.go("settings")}>ตั้งค่าการรับเพลง</Button>
    </div>
  );
}

/** Songs that arrived by themselves and wait for a decision. */
export function Inbox() {
  const { items, waiting, playlist, problem } = useStore((s) => s.inbox);
  const page = useRef<HTMLElement>(null);
  const clear = items.filter((item) => item.music && item.similarTo === null);
  const failed = problem !== null && (waiting > 0 || playlist !== null);

  const decide = async (action: Promise<void>, index: number) => {
    await action;
    // Keep keyboard users where they were.
    const at = (i: number) => page.current!.querySelector<HTMLElement>(`[data-index="${i}"] [data-main]`);
    (at(index) ?? at(index - 1) ?? page.current!.querySelector<HTMLElement>("h1"))?.focus();
  };
  return (
    <section ref={page} className="flex min-h-0 flex-1 flex-col px-3 pt-4">
      <div className="flex min-h-10 flex-wrap items-center gap-2 px-3 pb-2">
        <h1 tabIndex={-1} className="flex-1 outline-none">เพลงใหม่</h1>
        {clear.length > 1 && (
          <Button primary onClick={() => actions.keep(clear)}>{clear.length === items.length ? "เก็บทั้งหมด" : `เก็บ ${clear.length} เพลงที่ไม่มีคำเตือน`}</Button>
        )}
        <Menu label="ตัวเลือกของเพลงใหม่">
          {(close) => (
            <>
              <MenuItem icon="repeat" onSelect={() => { void actions.checkInbox(); close(); }}>ตรวจเพลงใหม่ตอนนี้</MenuItem>
              {items.length > 0 && <ConfirmItem confirm={`ยืนยันลบ ${items.length} เพลง`} onSelect={() => { void actions.reject(items); close(); }}>ลบทั้งหมด</ConfirmItem>}
            </>
          )}
        </Menu>
      </div>
      <div role="status" className="max-w-[65ch] px-3">
        {waiting > 0 && <p className="pb-2">{waiting} คลิปรอตรวจข้อมูลกับ YouTube</p>}
        {failed && <p className="pb-2 text-warning">{explain(problem)}</p>}
      </div>
      {items.length === 0 && waiting === 0 && <Empty />}
      {items.length > 0 && (
        <VirtualList items={items} label="เพลงใหม่" keyOf={(item) => item.videoId}>
          {(item, index) => (
            <Row item={item} onKeep={() => decide(actions.keep([item]), index)} onReject={() => decide(actions.reject([item]), index)} />
          )}
        </VirtualList>
      )}
    </section>
  );
}
