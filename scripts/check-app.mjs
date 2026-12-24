// End-to-end check of a debug build. Usage: node scripts/check-app.mjs <shots folder>
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AppUnderTest, root, sleep } from "./driver.mjs";

const shots = path.resolve(process.argv[2]);
mkdirSync(shots, { recursive: true });
const data = mkdtempSync(path.join(tmpdir(), "music-player-e2e-"));
const helpers = [
  spawn(process.execPath, [path.join(root, "scripts/fake-youtube.mjs")], { stdio: "inherit" }),
  spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js")], { cwd: root, stdio: "ignore" }),
];
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(ok ? "PASS" : "FAIL", name, detail && JSON.stringify(detail));
};

const app = new AppUnderTest("debug", data);
const title = `document.querySelector(".shelf p.truncate")?.textContent`;
const status = `document.querySelector(":is(.notice, .shelf) [role=status]").textContent`;
const clock = `document.querySelector(".shelf .tabular-nums span").textContent`;
const isPlaying = `document.querySelector(".character")?.getAttribute("aria-label") === "หอยทากกำลังเล่น" && ${clock} !== "0:00"`;
const isPaused = `document.querySelector(".character")?.getAttribute("aria-label") === "หอยทากหยุดอยู่"`;
const seconds = async () => (await app.eval(clock)).split(":").reduce((a, b) => a * 60 + Number(b), 0);

try {
  await sleep(1500);
  app.start();
  await app.connect();
  await app.send("Page.enable");
  check("a new library opens on the library page", await app.until(`document.querySelector("main h1").textContent === "คลัง"`));
  await app.screenshot(path.join(shots, "01-first-run.png"));

  await app.click("ใส่ API key");
  await app.type("input[type=password]", "wrong");
  await app.click("บันทึก");
  check("a wrong key is refused", await app.until(`document.body.textContent.includes("ไม่รับ API key นี้")`));
  await app.eval(`document.querySelector("input[type=password]").select()`);
  await app.type("input[type=password]", "test-key");
  await app.click("บันทึก");
  check("a good key is saved", await app.until(`document.body.textContent.includes("มี key แล้ว")`));
  check("the key never returns to the UI", !(await app.eval(`window.__TAURI_INTERNALS__.invoke("boot").then((b) => JSON.stringify(b).includes("test-key"))`)));

  await app.click("คลัง", "nav");
  const field = "main form input";
  await app.type(field, "https://example.com/list");
  await app.click("ดึงรายการ");
  check("a foreign link is explained", await app.until(`document.body.textContent.includes("ไม่ใช่ลิงก์ YouTube")`));
  await app.eval(`document.querySelector("${field}").select()`);
  await app.type(field, "https://www.youtube.com/watch?v=test0000011&list=RDtest&start_radio=1");
  await app.click("ดึงรายการ");
  check("an endless Mix stops", await app.until(`document.body.textContent.includes("เพิ่ม 50 เพลง")`));
  await app.click("ยกเลิก", "main");
  await app.until(`!document.body.textContent.includes("เพิ่ม 50 เพลง")`);
  await fetch("http://127.0.0.1:8099/quota?left=4");
  await app.type(field, "https://www.youtube.com/playlist?list=PLtest");
  await app.until(`!document.querySelector("main form button").disabled`);
  await app.click("ดึงรายการ");
  check("running out of quota keeps progress", await app.until(`document.body.textContent.includes("ดึงค้างไว้ที่ 100 รายการ")`));
  await fetch("http://127.0.0.1:8099/quota?left=100000");
  await app.click("ดึงต่อ");
  const counts = `[...document.querySelectorAll("main p")].map((p) => p.textContent).find((t) => t.startsWith("เพิ่ม "))`;
  const summary = await app.until(counts);
  check("counts are shown before saving", summary === "เพิ่ม 309 เพลง, ข้ามเพลงซ้ำ 1, ข้ามคลิปที่เล่นไม่ได้ 1", summary);
  await app.screenshot(path.join(shots, "02-import.png"));
  await app.click("เพิ่มเข้าคลัง");
  const rows = await app.until(`document.querySelectorAll("main li").length`);
  check("the long list is virtual", rows > 3 && rows < 40, rows);

  // Music rightly stays paused if someone minimised the window during the run.
  await app.window("restore");
  await app.eval(`document.querySelector("main [data-main]").click()`);
  check("a song plays", await app.until(isPlaying, 25000), await app.eval(title));
  check("the song comes from the YouTube embed", await app.eval(`document.querySelector("iframe").src.startsWith("https://www.youtube.com/embed/")`));
  await app.eval(`(document.querySelector("iframe").dataset.same = "yes")`);
  await app.click("กำลังเล่น", "nav");
  await sleep(1500);
  check("changing page keeps the same player", (await app.eval(`document.querySelector("iframe").dataset.same`)) === "yes" && (await app.eval(isPlaying)));

  await app.click("เพลงถัดไป");
  check("a blocked video is skipped with a reason", await app.until(`${status}.includes("ข้าม") && ${isPlaying}`, 25000), [await app.eval(status), await app.eval(title)]);
  await app.screenshot(path.join(shots, "03-now-dark.png"));
  await app.window("shot", path.join(shots, "04-window.png"));

  await app.window("minimize");
  await sleep(1500);
  const paused = await seconds();
  await sleep(2000);
  check("minimising pauses", (await app.eval(isPaused)) && (await seconds()) === paused, paused);
  await app.window("restore");
  check("restoring resumes", await app.until(isPlaying));
  await sleep(2500);

  const [before, song] = [await seconds(), await app.eval(title)];
  app.socket.close();
  await app.window("close");
  await sleep(3000);
  check("closing leaves the app in the tray", !app.exited);
  const tray = await app.measure(5);
  check("the webview is gone", tray.processes === 1, tray);
  app.reopen();
  await app.connect();
  check("reopening continues the song", (await app.until(isPlaying, 25000)) && (await app.eval(title)) === song && Math.abs((await seconds()) - before) <= 4, [before, await seconds()]);

  await app.click("หยุด");
  await sleep(3000);
  const held = await seconds();
  await sleep(1200);
  check("pausing while the song loads holds", (await app.eval(isPaused)) && (await seconds()) === held, held);
  await app.click("สุ่ม");
  await app.click("วนซ้ำ: ปิด");
  check("shuffle and repeat switch on", await app.until(`document.querySelector("[aria-label='สุ่ม']").ariaPressed === "true" && !!document.querySelector("[aria-label='วนซ้ำ: ทั้งคิว']")`));
  await app.click("สุ่ม");
  await app.click("คลัง", "nav");
  await app.eval(`document.querySelector("main li [data-main]").focus()`);
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
  await sleep(200);
  check("arrow keys move through the list", (await app.eval(`document.activeElement.closest("li")?.dataset.index`)) === "1");
  await app.click("เพิ่มท้ายคิว", "main li");
  check("adding to the queue is confirmed", await app.until(`${status}.includes("ท้ายคิวแล้ว")`));
  const firstRow = `document.querySelector("main li [data-main]").title`;
  const doomed = await app.eval(firstRow);
  await app.click(`ตัวเลือกของ ${doomed}`, "main li");
  await app.until(`!!document.querySelector("[role=menu]")`);
  await app.click("ลบออกจากคลัง", "main li");
  await app.until(`document.querySelector("main li").textContent.includes("ยืนยันลบ")`);
  await app.click("ยืนยันลบ", "main li");
  check("a song can be deleted", await app.until(`${firstRow} !== ${JSON.stringify(doomed)}`));
  check("focus moves to the next song", await app.until(`document.activeElement.matches("main li[data-index='0'] [data-main]")`));

  // Deleting several at once
  const ids = () => app.eval(`window.__TAURI_INTERNALS__.invoke("tracks").then((t) => t.map((x) => x.id))`);
  const all = await ids();
  const third = await app.eval(`document.querySelector("main li[data-index='2'] [data-main]").title`);
  await app.click(`ตัวเลือกของ ${third}`, "main li[data-index='2']");
  await app.until(`!!document.querySelector("[role=menu]")`);
  await app.click("เลือกหลายเพลง", "main li[data-index='2']");
  check("picking starts with that song", await app.until(`document.activeElement.matches("main li[data-index='2'] [role=checkbox][aria-checked=true]")`));
  await app.eval(`document.querySelector("main li[data-index='4'] [data-main]").dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }))`);
  check("shift picks the songs in between", await app.until(`document.querySelectorAll("main [aria-checked=true]").length === 3`));
  for (const [w, h] of [[620, 680], [1180, 720]]) {
    await app.size(w, h);
    await sleep(300);
    check(`${w}x${h}: the picking buttons fit`, await app.eval(`(() => { const m = document.querySelector("main"); return m.scrollWidth <= m.clientWidth && document.querySelector("main input[type=search]").clientWidth >= 90; })()`));
    await app.screenshot(path.join(shots, `05-picking-${w}.png`));
  }
  await app.click("ลบ 3 เพลง", "main");
  await app.until(`document.querySelector("main").textContent.includes("ยืนยันลบ 3 เพลง")`);
  check("nothing is deleted before the user is sure", (await ids()).length === all.length);
  await app.click("ยืนยันลบ 3 เพลง", "main");
  await app.until(`!document.querySelector("main [role=checkbox]")`);
  const left = await ids();
  check("only the picked songs are deleted", JSON.stringify(left) === JSON.stringify(all.filter((_, i) => i < 2 || i > 4)), [all.length, left.length]);
  check("the queue lost them too", await app.eval(`import("/src/app/store.ts").then(({ useStore: { getState } }) => getState().player.entries.every((e) => getState().byId.has(e.trackId)))`));

  for (const [page, name] of [["กำลังเล่น", "now"], ["คลัง", "library"], ["เพลย์ลิสต์", "playlists"], ["ธีม", "theme"], ["ตั้งค่า", "settings"]]) {
    for (const theme of ["สวนตอนเช้า", "สวนกลางคืน"]) {
      await app.click("ธีม", "nav");
      await app.until(`document.querySelector("main h1").textContent === "ธีม"`);
      await app.click(theme, "main");
      await app.click(page, "nav");
      for (const [w, h] of [[1180, 720], [620, 680], [1920, 1040]]) {
        await app.size(w, h);
        await sleep(350);
        const box = await app.eval(`(() => { const r = document.querySelector("iframe").getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), inside: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, overflow: document.documentElement.scrollWidth - innerWidth, shelf: document.querySelector(".shelf").getBoundingClientRect().top >= r.bottom && document.querySelector(".shelf").getBoundingClientRect().bottom <= innerHeight + 1 }; })()`);
        check(`${name} ${theme} ${w}x${h}: player is whole`, box.w >= 480 && box.h >= 270 && box.inside && box.overflow <= 0 && box.shelf, box);
        if (name === "library") check(`${w}x${h}: songs are in view`, (await app.eval(`document.querySelector("main ul").parentElement.clientHeight`)) >= 160);
        await app.screenshot(path.join(shots, `${name}-${theme === "สวนกลางคืน" ? "dark" : "light"}-${w}.png`));
      }
    }
  }
  check("no console errors from the app", app.problems.filter((p) => !p.includes("i.ytimg.com")).length === 0, app.problems.filter((p) => !p.includes("i.ytimg.com")));
} catch (error) {
  check("the run finished", false, String(error));
  await app.screenshot(path.join(shots, "failure.png")).catch(() => {});
} finally {
  await app.eval(`window.__TAURI_INTERNALS__.invoke("delete_api_key")`).catch(() => {});
  app.stop();
  helpers.forEach((h) => h.kill());
  console.log("library:", data);
}
process.exit(failed ? 1 : 0);
