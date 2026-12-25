// End-to-end check of the Spotify CSV import and its review page, on a debug build.
// Usage: node scripts/check-spotify.mjs <shots folder>
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AppUnderTest, powershell, root, sleep } from "./driver.mjs";

const shots = path.resolve(process.argv[2]);
mkdirSync(shots, { recursive: true });
const data = mkdtempSync(path.join(tmpdir(), "music-player-e2e-"));
const songs = path.join(data, "songs");
const answers = path.join(data, "answers.txt");
const csv = path.join(data, "ถูกใจ.csv");
const pick = (file) => writeFileSync(answers, file);
await powershell("make-songs.ps1", ["-Out", songs]);
const id = (letter) => `spotify:track:${letter.repeat(22)}`;
writeFileSync(csv, `\uFEFF"Track URI","Track Name","Album Name","Artist Name(s)","Duration (ms)","Added At"
"${id("a")}","ฝนทดสอบ","อัลบั้ม, หนึ่ง","วงทดสอบ","200000","2026-01-01"
"${id("b")}","long tone","","Tone Makers","180000","2026-01-01"
"${id("c")}","ลมทดสอบ","","วงทดสอบ;แขกรับเชิญ","200000","2026-01-01"
"${id("d")}","Test Song - Remastered 2011","","The Testers","200000","2026-01-01"
"${id("e")}","ไม่มีใครรู้จัก","","วงทดสอบ","200000","2026-01-01"
"${id("f")}","ฝนทดสอบ","อัลบั้มสอง","วงทดสอบ","200000","2026-01-01"
`);

const helpers = [
  spawn(process.execPath, [path.join(root, "scripts/fake-youtube.mjs")], { stdio: "inherit" }),
  spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js")], { cwd: root, stdio: "ignore" }),
];
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(ok ? "PASS" : "FAIL", name, detail && JSON.stringify(detail));
};
const app = new AppUnderTest("debug", data, { MUSICPLAYER_PICK: answers });
const says = (text) => app.until(`document.querySelector("main").textContent.includes(${JSON.stringify(text)})`);
const shot = (name) => app.screenshot(path.join(shots, `${name}.png`));
const heading = `document.querySelector("main h2")?.textContent`;
const panel = `(document.querySelector("main h1")?.textContent === "นำเข้าจาก Spotify" ? document.querySelector("main [role=status]").textContent : undefined)`;
const quota = (left) => fetch(`http://127.0.0.1:8099/quota?left=${left}`);
const searches = async () => (await (await fetch("http://127.0.0.1:8099/searches")).json()).searches;
const openCsv = async () => {
  pick(csv);
  if (!(await app.eval(`!![...document.querySelectorAll("main button")].find((b) => b.textContent === "เลือก CSV")`))) await app.click("เพิ่มเพลง", "main");
  await app.click("เลือก CSV", "main");
  await says("เลือกคอลัมน์");
};

try {
  await sleep(1200);
  app.start();
  await app.connect();
  await app.send("Page.enable");
  await app.size(1180, 720);

  pick(songs);
  await app.click("เลือกโฟลเดอร์", "main");
  await says("เพิ่ม 3 ไฟล์");
  await app.click("เพิ่มเข้าคลัง", "main");
  await app.until(`document.querySelectorAll("main li").length === 3`);

  // Columns
  pick(path.join(songs, "long tone.mp3"));
  if (!(await app.eval(`document.body.textContent.includes("เลือก CSV")`))) await app.click("เพิ่มเพลง", "main");
  await app.click("เลือก CSV", "main");
  check("a file that is not a CSV is explained", await says("อ่านรายชื่อเพลงจากไฟล์นี้ไม่ได้"));
  await openCsv();
  const picked = () => app.eval(`[...document.querySelectorAll("main dd [aria-haspopup]")].map((b) => b.textContent)`);
  check("the columns are recognised", JSON.stringify(await picked()) === JSON.stringify(["Track Name", "Artist Name(s)", "Duration (ms)", "Track URI"]), await picked());
  await shot("30-columns");
  await app.eval(`document.querySelectorAll("main dd [aria-haspopup]")[1].click()`);
  await app.until(`!!document.querySelector("[role=menu]")`);
  await sleep(150);
  await shot("31-column-menu");
  await app.eval(`[...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent === "ไม่มี").click()`);
  check("a column can be left out", (await picked())[1] === "ไม่มี");
  await app.eval(`document.querySelectorAll("main dd [aria-haspopup]")[1].click()`);
  await app.until(`!!document.querySelector("[role=menu]")`);
  await app.eval(`[...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent === "Artist Name(s)").click()`);

  // Compared with the library first
  await app.click("เทียบกับคลัง", "main");
  check("the library is compared before any search", (await app.until(`${panel}?.includes("ข้ามเพลงซ้ำ 1, รอตรวจ 1")`)) && (await searches()) === 0, await app.eval(panel));
  check("the number of searches is shown first", (await app.eval(panel)).includes("ประมาณ 4 ครั้ง"));
  await shot("32-compared");
  await app.click("ค้นใน YouTube", "main");
  check("a missing key is explained", await says("ยังไม่ได้ใส่ API key"));
  await app.click("ตั้งค่า", "nav");
  await app.type("main input[type=password]", "test-key");
  await app.click("บันทึก", "main");
  await says("บันทึกแล้ว");
  await app.click("คลัง", "nav");
  check("the library shows what is waiting", await says("Spotify รอค้น 4, รอตรวจ 1"));
  await app.size(620, 680);
  await sleep(300);
  check("the list still fits in a small window", (await app.eval(`document.querySelector("main ul").parentElement.clientHeight`)) > 110);
  await shot("32-strip-620");
  await app.size(1180, 720);
  await app.click("ดูและทำต่อ", "main");

  // Quota and resuming
  await quota(3);
  await app.click("ค้นใน YouTube", "main");
  check("running out of quota is explained", await says("โควตา YouTube วันนี้หมดแล้ว"), await app.eval(panel));
  check("what was found is kept", (await app.eval(panel)).includes("เพิ่ม 1 เพลง"), await app.eval(panel));
  await shot("33-quota");
  await app.size(620, 680);
  await sleep(300);
  await shot("33-quota-620");
  await app.size(1180, 720);
  await quota(100000);
  const before = await searches();
  await app.click("ค้นใน YouTube", "main");
  await app.until(`!${panel}.includes("ครั้ง") && !${panel}.includes("กำลังค้น")`);
  check("only the rest is searched", (await searches()) - before === 3, (await searches()) - before);
  check("counts are shown before saving", (await app.eval(panel)).includes("เพิ่ม 2 เพลง, ข้ามเพลงซ้ำ 1, รอตรวจ 3"), await app.eval(panel));
  await shot("34-searched");

  // Review
  await app.click("ตรวจ 3 เพลง", "main");
  check("the review asks about the library first", (await app.until(heading)) === "long tone" && (await says("อาจเป็นเพลงนี้ในคลัง")));
  check("focus is on the song", await app.eval(`document.activeElement.textContent === "long tone"`));
  await shot("35-review-library");
  await app.click("ใช่", "main");
  check("the next song offers clips", (await app.until(`${heading} === "ลมทดสอบ"`)) && (await app.eval(`document.querySelectorAll("main li").length`)) === 2);
  check("differences are named", (await says("เป็นคนละเวอร์ชัน")) && (await says("ยาวกว่า 0:50")));
  await sleep(400);
  await shot("36-review-clips");
  await app.size(620, 680);
  await sleep(300);
  await shot("37-review-620");
  const clear = await app.eval(`document.querySelector(".stage").getBoundingClientRect().bottom <= document.querySelector("main").getBoundingClientRect().top && document.documentElement.scrollWidth <= innerWidth`);
  check("the review leaves the player clear in a small window", clear);
  await app.size(1180, 720);
  await app.eval(`[...document.querySelectorAll("main li button")].find((b) => b.ariaLabel.includes("Official MV")).click()`);
  check("a song without clips asks for a link", (await app.until(`${heading} === "ไม่มีใครรู้จัก"`)) && (await says("ไม่พบคลิปที่เล่นได้")));
  await shot("38-review-none");
  await app.click("ย้อนเพลงก่อน", "main");
  check("an answer can be taken back", await app.until(`${heading} === "ลมทดสอบ"`));
  await app.eval(`[...document.querySelectorAll("main li button")].find((b) => b.ariaLabel.includes("Official MV")).click()`);
  await app.until(`${heading} === "ไม่มีใครรู้จัก"`);
  await app.type("main form input", "https://www.youtube.com/playlist?list=PLtest");
  await app.click("ใช้ลิงก์นี้", "main");
  check("a link that is not a video is explained", await says("ไม่ใช่ลิงก์ของวิดีโอ"));
  await app.eval(`document.querySelector("main form input").select()`);
  await app.type("main form input", "https://youtu.be/YE7VzlLtp-4");
  await app.click("ใช้ลิงก์นี้", "main");
  check("a pasted link is used", await says("ตรวจครบแล้ว"));
  await shot("39-review-done");
  await app.click("ไปต่อ", "main");

  // Saving
  check("everything is settled", (await app.eval(panel))?.includes("เพิ่ม 4 เพลง, ข้ามเพลงซ้ำ 2"), await app.eval(panel));
  await app.click("เพิ่มเข้าคลัง", "main");
  await app.until(`document.querySelectorAll("main li").length === 7`);
  const names = await app.eval(`[...document.querySelectorAll("main li [data-main]")].map((b) => b.title)`);
  check("songs keep their Spotify names and order", JSON.stringify(names.slice(0, 4)) === JSON.stringify(["ฝนทดสอบ", "ลมทดสอบ", "Test Song - Remastered 2011", "ไม่มีใครรู้จัก"]), names);
  check("the import is finished", !(await app.eval(`document.querySelector("main").textContent.includes("ดูและทำต่อ")`)));
  await shot("40-saved");

  const used = await searches();
  await openCsv();
  await app.click("เทียบกับคลัง", "main");
  check("the same file again adds and searches nothing", (await app.until(`${panel}?.includes("เพิ่ม 0 เพลง, ข้ามเพลงซ้ำ 6")`)) && (await searches()) === used, await app.eval(panel));
  await app.click("เสร็จแล้ว", "main");
  await app.until(`!${panel}`);

  // Library songs without a clip
  writeFileSync(csv, "Track Name,Artist Name,Duration (ms)\nแสงจันทร์,วงทดสอบ,200000\nเพลงที่หาไม่เจอ,วงทดสอบ,200000\n");
  await openCsv();
  await app.click("เทียบกับคลัง", "main");
  await app.until(`!!${panel}`);
  await app.click("เพิ่มโดยไม่ค้น", "main");
  await app.until(`document.querySelectorAll("main li").length === 9`);
  await app.click("เล่นไม่ได้ 2", "main");
  check("the cost of searching for all is shown first", await says("ประมาณ 2 ครั้ง"));
  await app.size(620, 680);
  await sleep(300);
  await shot("44-search-all-620");
  await app.size(1180, 720);
  const spent = await searches();
  await app.click("ค้นทั้งหมด", "main");
  check("a song gets its clip at once", await app.until(`[...document.querySelectorAll("main button")].some((b) => b.textContent === "เล่นไม่ได้ 1")`));
  check("an unclear song waits", (await says("หาคลิป รอตรวจ 1")) && (await searches()) - spent === 2, (await searches()) - spent);
  check("a song that is waiting is not offered again", !(await app.eval(`document.querySelector("main").textContent.includes("ค้นทั้งหมด")`)));
  await shot("45-search-all-done");
  await app.click("ดูและทำต่อ", "main");
  await says("หาคลิปให้เพลงในคลัง");
  await shot("46-search-all-status");
  await app.click("ตรวจ 1 เพลง", "main");
  await app.until(`${heading} === "เพลงที่หาไม่เจอ"`);
  await app.type("main form input", "https://youtu.be/Z4C82eyhwgU");
  await app.click("ใช้ลิงก์นี้", "main");
  await says("ตรวจครบแล้ว");
  await app.click("กลับไปคลัง", "main");
  check("every song has a clip now", await app.until(`document.querySelectorAll("main li").length === 9 && !document.querySelector("main").textContent.includes("เล่นไม่ได้")`));

  // Cancelling asks first
  writeFileSync(csv, "เพลง;ศิลปิน\nเพลงอื่น;วงอื่น\n");
  await openCsv();
  await app.click("เทียบกับคลัง", "main");
  await app.until(`!!${panel}`);
  await app.click("ยกเลิก", "main");
  check("cancelling asks once more", !!(await app.eval(panel)) && (await says("ยืนยันทิ้งรายการนี้")));
  await app.click("ยืนยันทิ้งรายการนี้", "main");
  check("a cancelled import is gone", await app.until(`!${panel}`));
  await sleep(300);

  // Every page of the import in the light theme
  await app.click("ธีม", "nav");
  await app.click("สวนตอนเช้า", "main");
  await app.click("คลัง", "nav");
  writeFileSync(csv, "Track Name,Artist Name\nTest Song (Live),The Testers\nลมทดสอบ พิเศษ,วงทดสอบ\n");
  await openCsv();
  await shot("41-columns-light");
  await app.click("เทียบกับคลัง", "main");
  await app.until(`!!${panel}`);
  await app.eval(`[...document.querySelectorAll("main button")].find((b) => b.textContent === "ค้นใน YouTube")?.click()`);
  await app.until(`[...document.querySelectorAll("main button")].some((b) => /^ตรวจ \\d+ เพลง$/.test(b.textContent)) && !${panel}.includes("กำลังค้น")`);
  await shot("42-status-light");
  await app.eval(`[...document.querySelectorAll("main button")].find((b) => /^ตรวจ \\d+ เพลง$/.test(b.textContent)).click()`);
  await app.until(heading);
  await sleep(400);
  await shot("43-review-light");
  const problems = app.problems.filter((p) => !p.includes("i.ytimg.com"));
  check("no console errors from the app", problems.length === 0, problems);
} catch (error) {
  check("the run finished", false, String(error));
  await shot("failure").catch(() => {});
} finally {
  await app.eval(`window.__TAURI_INTERNALS__.invoke("delete_api_key")`).catch(() => {});
  app.stop();
  helpers.forEach((h) => h.kill());
  console.log("library:", data);
}
process.exit(failed ? 1 : 0);
