// A stand-in for the YouTube Data API, for debug builds started with
// MUSICPLAYER_API_BASE=http://127.0.0.1:8099. Playlist PLtest holds eight real
// Blender and Google videos, one that cannot be played and 300 made-up ones.
import { createServer } from "node:http";

const real = ["M7lc1UVf-VE", "aaaaaaaaaaa", "aqz-KE-bpKQ", "eRsGyueVLvQ", "R6MlUcmOul8", "TLkA0RELQ1g", "SkVqJ1SGeL0", "Z4C82eyhwgU", "YE7VzlLtp-4"];
const all = [...real, ...Array.from({ length: 300 }, (_, i) => `test${String(i).padStart(7, "0")}`), real[0], "gone0000000"];
let quotaLeft = Infinity;
let searches = 0;

// What a search finds, by a word in the query. The IDs are real videos, so covers load; the names are made up.
const found = {
  "ฝนทดสอบ": [["TLkA0RELQ1g", "ฝนทดสอบ (Live)", "วงทดสอบ", "PT3M20S"], ["aqz-KE-bpKQ", "วงทดสอบ - ฝนทดสอบ [Official MV]", "วงทดสอบ Official", "PT3M22S"]],
  "ลมทดสอบ": [["eRsGyueVLvQ", "ลมทดสอบ - วงทดสอบ (Cover by ใครสักคน)", "ใครสักคน", "PT3M20S"], ["R6MlUcmOul8", "วงทดสอบ - ลมทดสอบ [Official MV]", "วงทดสอบ Official", "PT4M10S"]],
  "Test Song": [["SkVqJ1SGeL0", "The Testers - Test Song (Official Audio)", "The Testers", "PT3M20S"]],
  "แสงจันทร์": [["M7lc1UVf-VE", "วงทดสอบ - แสงจันทร์ [Official MV]", "วงทดสอบ Official", "PT3M20S"]],
  // Other clips for the video that cannot play. The second is already in PLtest.
  "ปั๊มน้ำมัน 2": [["WhWc3b3KhnY", "เพลงทดสอบ ที่ปั๊มน้ำมัน 2 (Live)", "ช่องทดสอบ", "PT5M02S"], ["Z4C82eyhwgU", "เพลงทดสอบ ที่ปั๊มน้ำมัน 2", "ช่องทดสอบ", "PT3M42S"], ["_cMxraX_5RE", "เพลงทดสอบ ที่ปั๊มน้ำมัน 2 [Official MV]", "ช่องทดสอบ", "PT3M42S"]],
};
// Started with "inbox" as its argument, it names these videos so that no two are alike, and gives one another category.
const inbox = process.argv[2] === "inbox" ? {
  "aqz-KE-bpKQ": ["วงทดสอบ - ทางกลับบ้าน [Official MV]", "10"], "eRsGyueVLvQ": ["ทางกลับบ้าน (Lyric Video)", "10"], "R6MlUcmOul8": ["ฝนปลายปี", "10"],
  "TLkA0RELQ1g": ["รีวิวหูฟังตัวใหม่", "28"], "SkVqJ1SGeL0": ["ดาวดวงที่ห้า", "10"], "Z4C82eyhwgU": ["ชาเย็นแก้วเดิม", "10"], "YE7VzlLtp-4": ["รถไฟเที่ยวสุดท้าย", "10"],
} : {};
const clips = new Map(Object.values(found).flat().map(([id, title, channel, duration]) => [id, { title, channel, duration }]));

createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  const q = url.searchParams;
  const send = (status, body) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (url.pathname === "/searches") return send(200, { searches });
  if (url.pathname === "/quota") return send(200, { quotaLeft: (quotaLeft = Number(q.get("left"))) });
  if (request.headers["x-goog-api-key"] !== "test-key") return send(400, { error: { details: [{ reason: "API_KEY_INVALID" }] } });
  if (quotaLeft-- <= 0) return send(403, { error: { errors: [{ reason: "quotaExceeded" }] } });
  if (url.pathname === "/playlistItems") {
    // A Mix repeats itself and always offers another page.
    if (q.get("playlistId") === "RDtest") return send(200, { items: all.slice(20, 70).map((videoId) => ({ contentDetails: { videoId } })), nextPageToken: "again" });
    if (q.get("playlistId") === "PLinbox") return send(200, { items: ["Z4C82eyhwgU", "YE7VzlLtp-4", "gone0000000"].map((videoId) => ({ contentDetails: { videoId } })) });
    if (q.get("playlistId") !== "PLtest") return send(404, { error: { errors: [{ reason: "playlistNotFound" }] } });
    const from = Number(q.get("pageToken") ?? 0);
    const items = all.slice(from, from + 50).map((videoId) => ({ contentDetails: { videoId } }));
    return send(200, { items, ...(from + 50 < all.length && { nextPageToken: String(from + 50) }) });
  }
  if (url.pathname === "/search") {
    searches++;
    const hits = Object.entries(found).find(([word]) => q.get("q").includes(word))?.[1] ?? [];
    return send(200, { items: hits.map(([videoId]) => ({ id: { videoId } })) });
  }
  const spotify = q.get("id").split(",").some((id) => clips.has(id)) && searches > 0;
  const items = q.get("id").split(",").filter((id) => !id.startsWith("gone")).map((id) => ({
    id,
    snippet: inbox[id]
      ? { title: inbox[id][0], channelTitle: "วงทดสอบ", categoryId: inbox[id][1] }
      : spotify && clips.has(id)
      ? { title: clips.get(id).title, channelTitle: clips.get(id).channel, categoryId: "10" }
      : { title: `เพลงทดสอบ ที่ปั๊มน้ำมัน ${all.indexOf(id) + 1}`, channelTitle: "ช่องทดสอบ", categoryId: "10" },
    contentDetails: { duration: (spotify && clips.get(id)?.duration) || "PT3M42S" },
    status: { embeddable: true, privacyStatus: "public" },
  }));
  send(200, { items });
}).listen(8099, "127.0.0.1");
