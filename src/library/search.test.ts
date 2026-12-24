import assert from "node:assert/strict";
import { test } from "node:test";
import { fold, search } from "./search.ts";

const songs = ["น้ำตา Bodyslam", "ที่ปั๊มน้ำมัน ค็อกเทล", "Tears in Heaven Eric Clapton"];
const find = (query: string) => search(songs, fold, query);

test("finds words in any order and any case", () => {
  assert.deepEqual(find("clapton TEARS"), [songs[2]]);
  assert.deepEqual(find("ค็อก ปั๊ม"), [songs[1]]);
  assert.deepEqual(find("tears bodyslam"), []);
});

test("matches Thai typed with its marks in another order", () => {
  assert.deepEqual(find("น\u0E4D\u0E49า"), songs.slice(0, 2));
  assert.deepEqual(find("น\u0E49\u0E4Dา"), songs.slice(0, 2));
});

test("an empty query keeps everything", () => {
  assert.equal(find("  "), songs);
});
