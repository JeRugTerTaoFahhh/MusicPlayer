import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** A button that opens a menu. The menu stays inside `main`, so it never covers the YouTube player. */
export function Menu({ label, icon = "more", value, children }: { label: string; icon?: IconName; /** Shows a choice instead of the icon. */ value?: string; children: (close: () => void) => ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={button} type="button" aria-label={value === undefined ? label : `${label}: ${value}`} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        className={`${value === undefined ? "grid size-10 shrink-0 place-items-center" : "flex h-10 w-full items-center justify-between gap-2 border border-muted px-3 text-left"} rounded-ui hover:bg-text/10 aria-expanded:bg-text/10`}
      >
        {value === undefined ? <Icon name={icon} /> : <><span className="truncate">{value}</span><Icon name="open" /></>}
      </button>
      {open && <Popup anchor={button.current!} label={label} close={() => setOpen(false)}>{children}</Popup>}
    </>
  );
}

function Popup({ anchor, label, close, children }: { anchor: HTMLElement; label: string; close: () => void; children: (close: () => void) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const items = () => [...box.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];

  useEffect(() => {
    const menu = box.current!;
    const place = () => {
      const room = document.querySelector("main")!.getBoundingClientRect();
      const from = anchor.getBoundingClientRect();
      menu.style.maxHeight = `${room.height - 8}px`;
      menu.style.left = `${Math.max(room.left + 4, from.right - menu.offsetWidth)}px`;
      menu.style.top = `${Math.max(room.top, Math.min(from.bottom + 2, room.bottom - menu.offsetHeight - 8))}px`;
    };
    menu.showPopover();
    place();
    const resized = new ResizeObserver(place);
    resized.observe(menu);
    // The button would scroll away from its menu.
    const scrolled = (event: Event) => { if (!menu.contains(event.target as Node)) close(); };
    document.addEventListener("scroll", scrolled, true);
    (items().find((item) => item.ariaCurrent) ?? items()[0])?.focus();
    return () => {
      resized.disconnect();
      document.removeEventListener("scroll", scrolled, true);
    };
  }, []);

  const move = (event: KeyboardEvent) => {
    event.stopPropagation();
    if ((event.target as HTMLElement).matches("input")) return;
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    all[(to + all.length) % all.length]?.focus();
  };
  return (
    <div
      ref={box} popover="auto" role="menu" aria-label={label} onKeyDown={move}
      onToggle={(event) => { if (event.newState !== "closed") return;
        if (document.activeElement === document.body) anchor.focus();
        close();
      }}
      className="fixed inset-auto m-0 w-64 overflow-y-auto rounded-ui border border-line bg-surface p-1 text-text shadow-menu"
    >
      {children(() => { box.current?.hidePopover(); anchor.focus(); })}
    </div>
  );
}

type ItemLook = { icon: IconName; chosen?: never } | { icon?: never; /** For menus that pick one of several. */ chosen: boolean };

export function MenuItem({ icon, chosen, children, onSelect }: ItemLook & { children: ReactNode; onSelect: () => void }) {
  return (
    <button type="button" role="menuitem" aria-current={chosen || undefined} onClick={onSelect} className="flex min-h-10 w-full items-center gap-3 rounded-[max(0px,calc(var(--radius)-4px))] px-3 text-left hover:bg-text/10">
      {icon || chosen ? <Icon name={icon ?? "check"} /> : <span className="size-[22px] shrink-0" />}
      <span className="min-w-0 truncate">{children}</span>
    </button>
  );
}

/** Asks once more before doing something that cannot be undone. */
export function ConfirmItem({ children, confirm, onSelect }: { children: ReactNode; confirm: string; onSelect: () => void }) {
  const [asking, setAsking] = useState(false);
  return <MenuItem icon="delete" onSelect={() => (asking ? onSelect() : setAsking(true))}>{asking ? <strong>{confirm}</strong> : children}</MenuItem>;
}
