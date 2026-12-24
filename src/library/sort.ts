export const sorts = { newest: "เพิ่มล่าสุดก่อน", oldest: "เพิ่มเก่าสุดก่อน", title: "ชื่อเพลง", artist: "ศิลปิน" } as const;
export type Sort = keyof typeof sorts;

const { compare } = new Intl.Collator("th", { numeric: true, ignorePunctuation: true });

/** Orders songs that come newest first. Songs without an artist go last when sorted by artist. */
export function sorted<T extends { title: string; artist: string }>(songs: T[], by: Sort): T[] {
  if (by === "newest") return songs;
  if (by === "oldest") return songs.toReversed();
  if (by === "title") return songs.toSorted((a, b) => compare(a.title, b.title));
  return songs.toSorted((a, b) => Number(!a.artist) - Number(!b.artist) || compare(a.artist, b.artist) || compare(a.title, b.title));
}

const KEY = "library-sort";

export function savedSort(): Sort {
  const saved = localStorage.getItem(KEY) ?? "";
  return Object.hasOwn(sorts, saved) ? (saved as Sort) : "newest";
}
export const saveSort = (sort: Sort) => localStorage.setItem(KEY, sort);
