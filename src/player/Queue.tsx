import { useMemo } from "react";
import { actions, useStore } from "../app/store";
import { TrackRow } from "../library/TrackRow";
import { VirtualList } from "../library/VirtualList";
import { Button, IconButton } from "../ui/controls";

export function Queue() {
  const entries = useStore((s) => s.player.entries);
  const currentId = useStore((s) => s.player.currentId);
  const byId = useStore((s) => s.byId);
  const upcoming = useMemo(() => {
    const at = entries.findIndex((e) => e.id === currentId);
    return entries.slice(at + 1);
  }, [entries, currentId]);

  return (
    <section className="flex min-h-0 flex-1 flex-col px-3 pt-4">
      <div className="flex min-h-10 items-center justify-between px-3 pb-2">
        <h1>ต่อไป</h1>
        {upcoming.length > 0 && <Button onClick={actions.clearQueue}>ล้างคิว</Button>}
      </div>
      {upcoming.length === 0 ? (
        <p className="px-3 text-muted">ไม่มีเพลงรออยู่ เพิ่มจากคลังได้</p>
      ) : (
        <VirtualList items={upcoming} label="คิว" keyOf={(e) => e.id}>
          {(entry) => {
            const track = byId.get(entry.trackId);
            return track && (
              <TrackRow track={track} current={false} onPlay={() => actions.jump(entry.id)}>
                <IconButton icon="remove" label="เอาออกจากคิว" onClick={() => actions.dequeue(entry.id)} />
              </TrackRow>
            );
          }}
        </VirtualList>
      )}
    </section>
  );
}
