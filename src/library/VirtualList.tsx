import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { rowRem } from "../theme/design";
import { useLook } from "../theme/look";
import { Icon } from "../ui/Icon";

const EXTRA = 4;
const EDGE = 48;

interface Props<T> {
  items: T[];
  label: string;
  keyOf: (item: T) => number | string;
  children: (item: T, index: number) => ReactNode;
  /** Makes rows movable. `to` is the row's index once it has moved. */
  order?: { nameOf: (item: T) => string; onMove: (item: T, to: number) => void };
}
interface Drag {
  from: number;
  to: number;
  /** How far the row has been pulled, in pixels. */
  offset: number;
}

/**
 * Renders only the rows in view. Up and Down move between each row's `data-main` button,
 * and move the row itself when its grip has focus.
 */
export function VirtualList<T>({ items, label, keyOf, children, order }: Props<T>) {
  const box = useRef<HTMLDivElement>(null);
  const height = useLook((s) => Math.round(s.design.size * rowRem[s.design.density]));
  const [view, setView] = useState({ top: 0, height: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const pointer = useRef({ y: 0, startedAt: 0 });
  const refocus = useRef<number | null>(null);
  const [moved, setMoved] = useState("");

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setView((v) => ({ ...v, height: entry!.contentRect.height })));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const showRow = (index: number) => {
    const list = box.current!;
    if (index * height < list.scrollTop) list.scrollTop = index * height;
    else if ((index + 1) * height > list.scrollTop + list.clientHeight) list.scrollTop = (index + 1) * height - list.clientHeight;
  };
  const at = (index: number) => box.current!.querySelector<HTMLElement>(`[data-index="${index}"]`);

  useEffect(() => {
    if (refocus.current === null) return;
    const index = refocus.current;
    refocus.current = null;
    showRow(index);
    at(index)?.querySelector<HTMLElement>("[data-grip]")?.focus();
  }, [items]);

  const move = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-index]");
    if (!step || !row) return;
    const from = Number(row.dataset.index);
    const to = from + step;
    if (to < 0 || to >= items.length) return;
    event.preventDefault();
    if (target.closest("[data-grip]")) {
      refocus.current = to;
      setMoved(`ย้ายไปลำดับ ${to + 1} จาก ${items.length}`);
      order!.onMove(items[from]!, to);
      return;
    }
    showRow(to);
    at(to)?.querySelector<HTMLElement>("[data-main]")?.focus();
  };

  const pull = () => {
    const list = box.current!;
    const offset = pointer.current.y + list.scrollTop - pointer.current.startedAt;
    setDrag((d) => d && { ...d, offset, to: Math.max(0, Math.min(items.length - 1, d.from + Math.round(offset / height))) });
  };
  const grab = (event: PointerEvent<HTMLElement>, from: number) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = { y: event.clientY, startedAt: event.clientY + box.current!.scrollTop };
    setDrag({ from, to: from, offset: 0 });
  };
  const drop = () => {
    if (drag && drag.to !== drag.from) order!.onMove(items[drag.from]!, drag.to);
    setDrag(null);
  };

  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    let frame = 0;
    const scroll = () => {
      const list = box.current!;
      const { top, bottom } = list.getBoundingClientRect();
      const { y } = pointer.current;
      const speed = y < top + EDGE ? (y - top - EDGE) / 6 : y > bottom - EDGE ? (y - bottom + EDGE) / 6 : 0;
      if (speed) {
        list.scrollTop += speed;
        pull();
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    const cancel = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setDrag(null); };
    window.addEventListener("keydown", cancel);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", cancel);
    };
  }, [dragging]);

  const first = Math.max(0, Math.floor(view.top / height) - EXTRA);
  const last = Math.min(items.length, Math.ceil((view.top + view.height) / height) + EXTRA);
  const visible = Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i);
  // Removing the row under the pointer would end the drag.
  if (drag && (drag.from < first || drag.from >= last)) visible.push(drag.from);

  return (
    <div ref={box} className="min-h-0 flex-1 overflow-y-auto" onScroll={() => setView((v) => ({ ...v, top: box.current!.scrollTop }))} onKeyDown={move}>
      <ul aria-label={label} className="relative" style={{ height: items.length * height }}>
        {visible.map((index) => {
          const item = items[index]!;
          const pulled = drag?.from === index;
          return (
            <li
              key={keyOf(item)} data-index={index} aria-setsize={items.length} aria-posinset={index + 1}
              className={`absolute inset-x-0 flex ${pulled ? "z-10 rounded-ui bg-surface" : ""}`}
              style={{ height, top: index * height + (pulled ? drag.offset : 0) }}
            >
              {order && (
                <button
                  type="button" data-grip aria-label={`ย้าย ${order.nameOf(item)} กดลูกศรขึ้นหรือลง`} title="ลากเพื่อย้าย"
                  className="grid w-8 shrink-0 touch-none cursor-grab place-items-center rounded-ui text-muted active:cursor-grabbing"
                  onPointerDown={(e) => grab(e, index)} onPointerMove={(e) => { pointer.current.y = e.clientY; if (pulled) pull(); }}
                  onPointerUp={drop} onPointerCancel={() => setDrag(null)}
                >
                  <Icon name="grip" />
                </button>
              )}
              <div className="min-w-0 flex-1">{children(item, index)}</div>
            </li>
          );
        })}
        {drag && drag.to !== drag.from && (
          <li aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-20 h-[3px] bg-primary" style={{ top: (drag.to > drag.from ? drag.to + 1 : drag.to) * height - 1 }} />
        )}
      </ul>
      {order && <p role="status" className="sr-only">{moved}</p>}
    </div>
  );
}
