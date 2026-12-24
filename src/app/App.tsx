import { Playlists } from "../playlists/Playlists";
import { ThemePage } from "../theme/ThemePage";
import { Inbox } from "../inbox/Inbox";
import { Library } from "../library/Library";
import { Queue } from "../player/Queue";
import { MiniShelf, Notice, Shelf } from "../player/Shelf";
import { Stage } from "../player/Stage";
import { Settings } from "../settings/Settings";
import { Icon, type IconName } from "../ui/Icon";
import { actions, useStore, type Page } from "./store";
import { isMini } from "./window";

const pages: [Page, string, IconName][] = [
  ["now", "กำลังเล่น", "play"],
  ["library", "คลัง", "library"],
  ["inbox", "เพลงใหม่", "inbox"],
  ["playlists", "เพลย์ลิสต์", "playlist"],
  ["theme", "ธีม", "theme"],
  ["settings", "ตั้งค่า", "settings"],
];
const views = { now: Queue, library: Library, inbox: Inbox, playlists: Playlists, theme: ThemePage, settings: Settings };

const navItem = "grid justify-items-center rounded-ui px-1 py-2 text-sm hover:bg-text/10 aria-[current]:bg-surface aria-[current]:font-semibold";

function Mini() {
  return (
    <div className="mini">
      <Stage />
      <MiniShelf />
    </div>
  );
}

export const App = isMini ? Mini : Main;

function Main() {
  const page = useStore((s) => s.page);
  const fresh = useStore((s) => s.inbox.items.length);
  const View = views[page];
  return (
    <div className="shell" data-page={page}>
      <nav aria-label="เมนูหลัก" className="flex flex-col gap-1.5 px-1 pt-3">
        {pages.map(([id, label, icon]) => (
          <button
            key={id} type="button" aria-current={page === id ? "page" : undefined} aria-label={id === "inbox" && fresh > 0 ? `${label} ${fresh} เพลง` : undefined} onClick={() => actions.go(id)}
            className={navItem}
          >
            <span className="relative">
              <Icon name={icon} />
              {id === "inbox" && fresh > 0 && <span className="absolute -top-1.5 left-4 min-w-5 rounded-full bg-primary px-1 text-center text-xs leading-5 font-semibold text-on-primary">{fresh > 99 ? "99+" : fresh}</span>}
            </span>
            {label}
          </button>
        ))}
      </nav>
      <div className="stage">
        <Stage />
      </div>
      <main className="relative flex min-h-0 flex-col">
        <View />
        <Notice />
      </main>
      <Shelf />
    </div>
  );
}
