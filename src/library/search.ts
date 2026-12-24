/** Lower-cases text and gives Thai vowels and tone marks one order, however they were typed. */
export function fold(text: string): string {
  return text.normalize("NFKC").replace(/\u0E4D([\u0E48-\u0E4B])/g, "$1\u0E4D").toLowerCase();
}

/** Keeps the items whose text contains every word of the query. */
export function search<T>(items: T[], textOf: (item: T) => string, query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((item) => {
    const text = textOf(item);
    return words.every((word) => text.includes(word));
  });
}
