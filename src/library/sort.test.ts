import assert from "node:assert/strict";
import { test } from "node:test";
import { sorted, type Sort } from "./sort.ts";

const songs = [
  { title: "เพลงที่ 10", artist: "" },
  { title: "กอด", artist: "KLEAR" },
  { title: "Zebra", artist: "abba" },
  { title: "เพลงที่ 2", artist: "KLEAR" },
];
const titles = (by: Sort) => sorted(songs, by).map((s) => s.title);

test("Thai titles follow the dictionary, and numbers their value", () => {
  assert.deepEqual(titles("title").filter((t) => t !== "Zebra"), ["กอด", "เพลงที่ 2", "เพลงที่ 10"]);
});

test("songs of one artist stay together, and those without one go last", () => {
  assert.deepEqual(titles("artist"), ["Zebra", "กอด", "เพลงที่ 2", "เพลงที่ 10"]);
});

test("sorting by date never changes the library itself", () => {
  assert.equal(sorted(songs, "newest"), songs);
  assert.deepEqual(titles("oldest"), ["เพลงที่ 2", "Zebra", "กอด", "เพลงที่ 10"]);
  assert.equal(songs[0]!.title, "เพลงที่ 10");
});
