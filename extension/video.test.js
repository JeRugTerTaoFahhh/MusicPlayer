import assert from "node:assert/strict";
import { test } from "node:test";
import { videoOf } from "./video.js";

test("reads the video from YouTube addresses only", () => {
  const id = "M7lc1UVf-VE";
  for (const address of [`https://www.youtube.com/watch?v=${id}&list=RDx&index=2`, `https://music.youtube.com/watch?v=${id}`, `https://www.youtube.com/shorts/${id}`]) {
    assert.equal(videoOf(address), id, address);
  }
  for (const address of [undefined, "", "chrome://newtab", "https://www.youtube.com/", "https://www.youtube.com/watch?v=short", `https://www.youtube.com/watch?v=${id}x`,
    `https://www.youtube.com/results?v=${id}`, `http://www.youtube.com/watch?v=${id}`, `https://www.youtube.com.evil.test/watch?v=${id}`]) {
    assert.equal(videoOf(address), null, address);
  }
});
