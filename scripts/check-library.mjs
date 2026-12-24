// End-to-end check of local files, playlists, search, themes and the mini player, on a debug build.
// Usage: node scripts/check-library.mjs <shots folder>
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AppUnderTest, powershell, root, sleep } from "./driver.mjs";

const shots = path.resolve(process.argv[2]);
mkdirSync(shots, { recursive: true });
const data = mkdtempSync(path.join(tmpdir(), "music-player-e2e-"));
const songs = path.join(data, "songs");
const answers = path.join(data, "answers.txt");
const themeFile = path.join(data, "theme.json");
const answer = (...paths) => writeFileSync(answers, paths.join("\n"));
await powershell("make-songs.ps1", ["-Out", songs]);
writeFileSync(path.join(songs, "broken.mp3"), "not music");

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
const title = `document.querySelector(".shelf p.truncate")?.textContent`;
const status = `document.querySelector(":is(.notice, .shelf) [role=status]").textContent`;
const clock = `document.querySelector(".shelf .tabular-nums span").textContent`;
const seconds = async () => (await app.eval(clock)).split(":").reduce((a, b) => a * 60 + Number(b), 0);
const playing = `!!document.querySelector(".shelf [aria-label='หยุด']")`;
const says = (text) => app.until(`document.body.textContent.includes(${JSON.stringify(text)})`);
const row = (name) => `[...document.querySelectorAll("main li")].find((r) => r.querySelector("[data-main]")?.textContent.includes(${JSON.stringify(name)}))`;
const order = () => app.eval(`[...document.querySelectorAll("main li [data-main]")].sort((a, b) => a.closest("li").dataset.index - b.closest("li").dataset.index).map((b) => b.title || b.textContent)`);
const css = (name) => app.eval(`getComputedStyle(document.documentElement).getPropertyValue("${name}")`);
const key = (name, code) => app.send("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code });
const shot = (name) => app.screenshot(path.join(shots, `${name}.png`));
const openMenu = async (name) => {
  await app.eval(`${row(name)}.querySelector("[aria-haspopup=menu]").focus()`);
  await app.eval(`document.activeElement.click()`);
  await app.until(`!!document.querySelector("[role=menu]")`);
  await sleep(150);
};
const setField = (selector, value) =>
  app.eval(`(() => { const f = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, ${JSON.stringify(value)}); f.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const reopen = async () => { app.reopen(); await app.connect(); };
const close = async () => { app.socket.close(); await app.window("close"); };

try {
  await sleep(1000);
  app.start();
  await app.connect();
  await app.send("Page.enable");

  // Local files
  answer(songs);
  await app.click("เลือกโฟลเดอร์");
  check("files are counted before saving", await says("เพิ่ม 3 ไฟล์, ข้ามไฟล์ที่อ่านไม่ได้ 1"));
  await shot("10-files");
  await app.click("เพิ่มเข้าคลัง");
  await app.until(`document.querySelectorAll("main li").length === 3`);
  check("files keep their folder order", (await order()).join() === "long tone,middle tone,short tone", await order());
  await app.click("เพิ่มเพลง");
  await app.click("เลือกโฟลเดอร์");
  check("the same files are not added twice", await says("เพิ่ม 0 ไฟล์, ข้ามไฟล์ที่มีแล้ว 3"));
  await app.click("ปิด", "main .bg-surface");
  await app.click("ปิด", "main");

  for (const name of ["middle tone", "short tone", "long tone"]) {
    await app.eval(`${row(name)}.querySelector("[data-main]").click()`);
    check(`${name} plays`, (await app.until(`${title} === "${name}" && ${playing} && ${clock} >= "0:02"`)) && !(await app.eval(`!!document.querySelector("iframe")`)));
  }
  await app.eval(`(() => { const s = document.querySelector("[aria-label='ตำแหน่งเพลง']"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(s, 100); s.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight" });
  await app.eval(`document.querySelector("[aria-label='ตำแหน่งเพลง']").dispatchEvent(new FocusEvent("focusout", { bubbles: true }))`);
  await sleep(1500);
  const sought = await seconds();
  check("seeking works", sought >= 100 && sought <= 103, sought);
  await app.click("หยุด");
  await sleep(300);
  const held = await seconds();
  await sleep(1500);
  check("pause holds the place", (await seconds()) === held && !(await app.eval(playing)), held);
  await app.click("เล่น", ".shelf");
  await sleep(2200);
  check("play goes on from there", (await seconds()) - held >= 1 && (await seconds()) - held <= 4, [held, await seconds()]);

  await close();
  await sleep(2000);
  const tray = await app.measure(6);
  check("the tray plays with one process", tray.processes === 1, tray);
  await reopen();
  await app.until(playing);
  await sleep(1200);
  check("the file kept playing in the tray", (await seconds()) - held >= 9, [held, await seconds()]);

  // YouTube songs for the mixed cases
  await app.click("ตั้งค่า", "nav");
  await app.type("input[type=password]", "test-key");
  await app.click("บันทึก");
  await says("มี key แล้ว");
  await app.click("คลัง", "nav");
  await app.click("เพิ่มเพลง");
  await app.type("main form input", "https://www.youtube.com/playlist?list=PLtest");
  await app.click("ดึงรายการ");
  await says("เพิ่ม 309 เพลง");
  await app.click("เพิ่มเข้าคลัง");
  await app.until(`document.querySelectorAll("main li").length > 5`);

  // Search
  await app.type("main input[type=search]", "TONE sho");
  check("search finds a song by parts of its name", (await app.until(`document.querySelectorAll("main li").length === 1`)) && (await order())[0] === "short tone");
  await shot("11-search");
  await setField("main input[type=search]", "ไม่มีเพลงนี้");
  check("no match is explained", await says(`ไม่พบ "ไม่มีเพลงนี้"`));
  await setField("main input[type=search]", "tone");
  await app.until(`document.querySelectorAll("main li").length === 3`);

  // Playlists
  await openMenu("short tone");
  check("focus enters the menu", await app.eval(`document.activeElement.matches("[role=menuitem]")`));
  await shot("12-menu");
  await key("Escape", 27);
  await sleep(200);
  check("Escape closes the menu and returns focus", await app.eval(`!document.querySelector("[role=menu]") && document.activeElement.matches("[aria-haspopup=menu]")`));
  await openMenu("short tone");
  await app.click("เพิ่มเข้าเพลย์ลิสต์", "[role=menu]");
  await app.until(`!!document.querySelector("[role=menu] input")`);
  await app.type("[role=menu] input", "ผสม");
  await app.click("สร้างแล้วเพิ่มเพลงนี้", "[role=menu]");
  await app.until(`${status}.includes("ผสม")`);
  const addTo = async (song) => {
    await openMenu(song);
    await app.click("เพิ่มเข้าเพลย์ลิสต์", "[role=menu]");
    await app.until(`document.querySelector("[role=menu]").textContent.includes("ผสม")`);
    await app.click("ผสม", "[role=menu]");
    await app.until(`!document.querySelector("[role=menu]") && ${status}.includes(${JSON.stringify(song)})`);
  };
  await addTo("middle tone");
  await addTo("long tone");
  await setField("main input[type=search]", "ปั๊มน้ำมัน 1");
  await app.until(`${row("ปั๊มน้ำมัน 1")} && document.querySelectorAll("main li").length > 0`);
  const video = (await order())[0];
  await addTo(video);
  await addTo(video);
  check("a song is in a playlist once", await app.until(`${status}.endsWith("อยู่ใน \\"ผสม\\" แล้ว")`), await app.eval(status));
  await app.click("เพลย์ลิสต์", "nav");
  await app.until(`!!${row("ผสม")}`);
  await shot("13-playlists");
  await app.eval(`${row("ผสม")}.querySelector("[data-main]").click()`);
  await app.until(`document.querySelectorAll("main li").length === 4`);

  await app.eval(`${row(video)}.querySelector("[data-grip]").focus()`);
  await key("ArrowUp", 38);
  await sleep(250);
  await key("ArrowUp", 38);
  await sleep(250);
  const wanted = ["short tone", video, "middle tone", "long tone"].join();
  check("the keyboard moves a song and keeps focus", (await order()).join() === wanted && (await app.eval(`document.activeElement.closest("li")?.dataset.index`)) === "1", await order());
  const grip = await app.eval(`(() => { const r = ${row("long tone")}.querySelector("[data-grip]").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, row: ${row("long tone")}.offsetHeight }; })()`);
  const mouse = (type, y) => app.send("Input.dispatchMouseEvent", { type, x: grip.x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  await mouse("mousePressed", grip.y);
  for (let i = 1; i <= 6; i++) await mouse("mouseMoved", grip.y - (grip.row * 3 * i) / 6);
  await shot("14-drag");
  await mouse("mouseReleased", grip.y - grip.row * 3);
  await sleep(300);
  check("dragging moves a song", (await order()).join() === ["long tone", "short tone", video, "middle tone"].join(), await order());
  await shot("15-playlist");

  // The tray passes over YouTube
  await app.eval(`${row("short tone")}.querySelector("[data-main]").click()`);
  await app.until(`${title} === "short tone" && ${playing}`);
  await close();
  await sleep(10000);
  check("the tray opens no window for a YouTube song", (await app.measure(1)).processes === 1);
  await reopen();
  check("the tray skips YouTube and plays the next file", await app.until(`${title} === "middle tone" && ${playing}`), await app.eval(title));

  // With a window, a file hands over to YouTube
  await app.click("เพลย์ลิสต์", "nav");
  await app.eval(`${row("ผสม")}.querySelector("[data-main]").click()`);
  await app.until(`document.querySelectorAll("main li").length === 4`);
  await app.eval(`${row("short tone")}.querySelector("[data-main]").click()`);
  check("a file hands over to YouTube", await app.until(`${title} === ${JSON.stringify(video)} && ${clock} >= "0:02" && !!document.querySelector("iframe")`, 30000), await app.eval(title));

  // Menus never cover the player
  for (const [w, h] of [[1180, 720], [620, 680]]) {
    await app.size(w, h);
    await sleep(300);
    await openMenu("short tone");
    const clear = await app.eval(`(() => { const m = document.querySelector("[role=menu]").getBoundingClientRect(), f = document.querySelector("iframe").getBoundingClientRect(); return m.right <= f.left || m.left >= f.right || m.top >= f.bottom || m.bottom <= f.top; })()`);
    check(`${w}x${h}: the menu leaves the player clear`, clear);
    await shot(`16-menu-${w}`);
    await key("Escape", 27);
  }
  await app.send("Emulation.clearDeviceMetricsOverride");

  // Mini player
  await app.click("มินิ", ".shelf");
  app.socket.close();
  await app.connect();
  const before = await seconds();
  check("the mini player goes on with the song", await app.until(`${title} === ${JSON.stringify(video)} && ${playing} && ${clock} >= "0:03"`, 25000), [before, await seconds()]);
  await sleep(2500);
  const mini = await app.eval(`(() => { const f = document.querySelector("iframe").getBoundingClientRect(), s = document.querySelector(".shelf"); return { w: f.width, h: f.height, inside: f.top >= 0 && f.right <= innerWidth && f.bottom <= s.getBoundingClientRect().top + 1, cut: s.scrollHeight > s.clientHeight || document.documentElement.scrollWidth > innerWidth }; })()`);
  check("the mini player shows all of YouTube", mini.w >= 480 && mini.h >= 270 && mini.inside && !mini.cut, mini);
  check("the mini player stays on top", (await app.window("topmost")).trim() === "True");
  await shot("17-mini");
  await app.window("minimize");
  await sleep(1500);
  const still = await seconds();
  await sleep(1500);
  check("minimising the mini player pauses YouTube", (await seconds()) === still, still);
  await app.window("restore");
  check("restoring it goes on", await app.until(`${playing} && ${clock} > "0:0${Math.min(9, still)}"`), still);
  await app.click("เปิดหน้าต่างหลัก");
  app.socket.close();
  await app.connect();
  check("the main window comes back", await app.until(`!!document.querySelector("nav") && ${title} === ${JSON.stringify(video)}`));

  // Themes
  await app.click("ธีม", "nav");
  await app.click("น้ำแข็งไส", "main");
  check("a preset applies at once", (await css("--bg")) === "#f6d3dc" && (await css("--radius")) === "18px");
  await shot("18-theme-ice");
  await app.click("โกโก้มินต์", "main");
  await sleep(200);
  await shot("19-theme-cocoa");
  await setField("main input[maxlength='7']", "#7a6a60");
  check("an unreadable colour is reported", await says("ไม่มีสีข้อความที่อ่านได้"));
  await shot("20-theme-warning");
  const fix = await app.eval(`[...document.querySelectorAll("main [role=status] button")][0].textContent.trim()`);
  await app.eval(`document.querySelector("main [role=status] button").click()`);
  check("the suggested colour settles it", await app.until(`!document.querySelector("main [role=status] button")`), fix);
  const custom = await css("--bg");
  await app.type("main form input", "ของฉัน");
  await app.click("บันทึก", "main");
  check("a theme can be saved", await says("บันทึกธีมแล้ว"));
  answer(themeFile);
  await app.click("ส่งออก JSON", "main");
  await says("ส่งออกแล้ว");
  const exported = existsSync(themeFile) && JSON.parse(readFileSync(themeFile, "utf8"));
  check("a theme exports as JSON", exported?.name === "ของฉัน" && exported.design.bg === custom, exported);
  writeFileSync(themeFile, JSON.stringify({ name: "ร้าย", design: { ...exported.design, bg: "url(x)" } }));
  await app.click("นำเข้า JSON", "main");
  check("a bad theme file is refused", await says("ไม่ใช่ธีมของแอปนี้"));
  writeFileSync(themeFile, JSON.stringify({ name: "เพื่อนส่งมา", design: { ...exported.design, radius: 0 } }));
  await app.click("นำเข้า JSON", "main");
  check("a theme can be imported", (await says("นำเข้าธีมแล้ว")) && (await css("--radius")) === "0px");
  await app.click("แสดงหอยทาก", "main");
  check("the snail can be turned off", await app.until(`!document.querySelector(".character")`));
  await sleep(600);
  await close();
  await sleep(1500);
  await reopen();
  check("the theme is remembered", (await css("--bg")) === custom && (await css("--radius")) === "0px" && !(await app.eval(`!!document.querySelector(".character")`)));
  await app.click("ธีม", "nav");
  await app.click("คืนค่าเดิม", "main");
  check("a theme can be reset", await app.until(`!!document.querySelector(".character")`));
  await app.click("สวนกลางคืน", "main");

  // A file that has gone
  renameSync(path.join(songs, "middle tone.m4a"), path.join(songs, "moved.m4a"));
  await app.click("คลัง", "nav");
  await setField("main input[type=search]", "tone");
  await app.until(`document.querySelectorAll("main li").length === 3`);
  await app.eval(`${row("middle tone")}.querySelector("[data-main]").click()`);
  check("a missing file is explained and skipped", (await app.until(`${status}.includes("ไม่พบไฟล์")`)) && (await app.until(`${title} === "short tone"`)), await app.eval(status));
  await shot("21-missing");
  renameSync(path.join(songs, "moved.m4a"), path.join(songs, "middle tone.m4a"));
  await app.eval(`${row("middle tone")}.querySelector("[data-main]").click()`);
  check("a file that came back plays again", await app.until(`${title} === "middle tone" && ${playing} && !${row("middle tone")}.textContent.includes("เล่นไม่ได้")`));

  // Opening with Windows
  const run = () => { try { return execFileSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", "MusicPlayer"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
  const already = run();
  const autostart = `[...document.querySelectorAll("main label")].find((l) => l.textContent.includes("เข้าสู่ Windows")).querySelector("input")`;
  if (already) console.log("SKIP opening with Windows: it is already switched on for a real copy of the app");
  else {
    await app.click("ตั้งค่า", "nav");
    check("opening with Windows is off by default", !(await app.eval(`${autostart}.checked`)));
    await app.eval(`${autostart}.click()`);
    await app.until(`${autostart}.checked`);
    check("opening with Windows starts in the tray", run()?.includes("--tray"), run());
    await app.eval(`${autostart}.click()`);
    await app.until(`!${autostart}.checked`);
    check("it can be switched off", run() === null);
  }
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
