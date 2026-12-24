// End-to-end check of media keys, keyboard shortcuts and what happens when songs cannot play, on a debug build.
// Usage: node scripts/check-controls.mjs <shots folder>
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
writeFileSync(answers, songs);
await powershell("make-songs.ps1", ["-Out", songs]);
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
const store = (code) => app.eval(`import("/src/app/store.ts").then(({ useStore, actions, fromPlayer, currentTrack }) => { const s = useStore.getState(); return ${code}; })`);
const until = async (test, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true;
  return false;
};
const title = () => store("currentTrack(s)?.title");
const playback = () => store("s.playback");
const plays = (name) => until(async () => (await playback()) === "playing" && (!name || (await title()).includes(name)), 25000);
const media = async (action, song) => {
  const out = await powershell("media.ps1", ["-Do", action, ...(song ? ["-Title", Buffer.from(song).toString("base64")] : [])]);
  return action === "list" ? JSON.parse(out || "[]") : out.trim();
};
const panel = async (song) => (await media("list")).filter((s) => s.title === song);
const Ctrl = 2, Shift = 8;
const codes = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, KeyM: 77, KeyF: 70 };
const press = async (code, modifiers = 0) => {
  const key = code === "Space" ? { key: " ", code, windowsVirtualKeyCode: 32, text: " " } : { key: code.replace("Key", "").toLowerCase(), code, windowsVirtualKeyCode: codes[code] };
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers, ...key });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers, ...key });
  await sleep(150);
};
const clickAt = async (expression) => {
  const { x, y } = await app.eval(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
};
const row = (name) => `[...document.querySelectorAll("main li")].find((r) => r.querySelector("[data-main]")?.title.endsWith(${JSON.stringify(name)})).querySelector("[data-main]")`;
const shot = (name) => app.screenshot(path.join(shots, `${name}.png`));
const says = (text, ms) => app.until(`document.body.textContent.includes(${JSON.stringify(text)})`, ms);

try {
  const others = (await media("list")).length;
  app.start();
  await app.connect();
  await app.send("Page.enable");
  await app.eval(`window.__TAURI_INTERNALS__.invoke("set_api_key", { key: "test-key" })`);
  await app.eval(`(async () => { const call = window.__TAURI_INTERNALS__.invoke; const { id } = await call("import_start", { url: "https://www.youtube.com/playlist?list=PLtest" }); await call("import_commit", { id }); })()`);
  await app.eval(`window.__TAURI_INTERNALS__.invoke("files_pick", { folder: true }).then(() => window.__TAURI_INTERNALS__.invoke("files_commit"))`);
  await app.send("Page.reload");
  await sleep(1500);
  await app.until(`!!document.querySelector("nav")`);
  await app.click("คลัง", "nav");
  await app.eval(`(() => { const f = document.querySelector("main input[type=search]"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, "ปั๊มน้ำมัน"); f.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await app.until(`document.querySelector("main [data-main]").title.endsWith("ปั๊มน้ำมัน 1")`);

  // Shortcuts
  await clickAt(row("ปั๊มน้ำมัน 1"));
  check("a song plays", await plays("ปั๊มน้ำมัน 1"));
  await press("Space");
  check("space pauses, though the clicked row still has focus", await until(async () => (await playback()) === "paused"), await app.eval(`document.activeElement.title`));
  await press("Space");
  check("space plays again", await plays());
  await press("ArrowRight", Shift);
  check("shift and right skip ahead", await until(() => store("s.seconds >= 10")), await store("s.seconds"));
  await press("ArrowDown", Ctrl);
  check("control and down lower the volume, not the focus", (await store("s.player.volume")) === 65 && (await app.eval(`document.activeElement.title`)).endsWith(" 1"));
  await press("KeyM", Ctrl);
  const muted = await store("s.player.volume");
  await press("KeyM", Ctrl);
  check("control and M mute and unmute", muted === 0 && (await store("s.player.volume")) === 65, muted);
  await press("KeyF", Ctrl);
  await sleep(200);
  check("control and F go to the search field", await app.eval(`document.activeElement.type === "search"`));
  await app.eval(`document.activeElement.select()`);
  await press("Space");
  await press("KeyM", Ctrl);
  check("typing uses no shortcut", ["playing", "loading"].includes(await playback()) && (await store("s.player.volume")) === 65 && (await app.eval(`document.activeElement.value`)) === " ", await store("[s.playback, s.player.volume, document.activeElement.value, document.visibilityState]"));

  // Media keys with a window
  const first = await title();
  await until(async () => (await panel(first))[0]?.status === "Playing", 5000);
  const shown = await panel(first);
  check("the media panel shows the song once", shown.length === 1 && shown[0].status === "Playing" && shown[0].artist === "ช่องทดสอบ", shown);
  check("YouTube adds no second entry", (await media("list")).length === others + 1, await media("list"));
  await media("pause", first);
  check("the pause key pauses YouTube", await until(async () => (await playback()) === "paused"));
  check("the panel follows", await until(async () => (await panel(first))[0]?.status === "Paused"));
  await media("play", first);
  check("the play key continues", await plays());
  await app.window("minimize");
  check("a minimised YouTube song cannot be started", await until(async () => (await panel(first))[0]?.status === "Paused") && !(await panel(first))[0].canPlay, await panel(first));
  await app.window("restore");
  await plays();

  // A video that cannot play
  await media("next", first);
  check("the next key moves on, past a video that cannot play", await plays("ปั๊มน้ำมัน 3"), await title());
  check("the skip is explained and offers another clip", await app.until(`!!document.querySelector(".notice [role=status]").textContent.startsWith("ข้าม") && [...document.querySelectorAll(".notice button")].some((b) => b.textContent === "เลือกคลิปใหม่")`));
  await shot("90-skipped");
  await store(`actions.playFrom(s.player.entries.map((e) => e.trackId), 1)`);
  await plays("ปั๊มน้ำมัน 3");
  for (const [w, h] of [[620, 680], [1180, 720]]) {
    await app.size(w, h);
    await sleep(300);
    const box = await app.eval(`(() => { const s = document.querySelector(".notice"), p = document.querySelector("iframe").getBoundingClientRect(); return { wide: s.scrollWidth - s.clientWidth, player: [Math.round(p.width), Math.round(p.height)], bottom: Math.round(s.getBoundingClientRect().bottom), height: innerHeight, offer: s.textContent.includes("เลือกคลิปใหม่") }; })()`);
    check(`${w}x${h}: a long message fits`, box.offer && box.wide <= 0 && box.bottom <= h && box.player[0] >= 480 && box.player[1] >= 270, box);
    await shot(`90-skipped-${w}`);
  }
  await app.click("เลือกคลิปใหม่", ".notice");
  await app.until(`document.querySelector("main h1").textContent === "เลือกคลิปใหม่"`);
  const before = (await (await fetch("http://127.0.0.1:8099/searches")).json()).searches;
  await shot("91-choose");
  check("nothing is searched before the user asks", before === 0);
  await app.click("ค้นใน YouTube", "main");
  await app.until(`document.querySelectorAll("main li").length > 0`);
  const clips = await app.eval(`[...document.querySelectorAll("main li")].map((l) => l.innerText)`);
  check("clips are offered best first, without those in the library", clips.length === 2 && clips[0].includes("Official MV") && clips[1].includes("เป็นคนละเวอร์ชัน"), clips);
  await shot("92-clips");
  await app.click("กลับไปคลัง", "main");
  await app.until(`document.querySelector("main h1").textContent === "คลัง"`);
  check("the library counts broken songs", await app.until(`[...document.querySelectorAll("main button")].some((b) => b.textContent === "เล่นไม่ได้ 1")`));
  await app.click("เล่นไม่ได้ 1", "main");
  check("only broken songs are listed", await app.until(`document.querySelectorAll("main li").length === 1`));
  await shot("93-broken");
  await app.eval(`document.querySelector("main li [aria-haspopup=menu]").click()`);
  await app.until(`!!document.querySelector("[role=menu]")`);
  await app.eval(`[...document.querySelectorAll("[role=menuitem]")].find((i) => i.textContent === "เลือกคลิปใหม่").click()`);
  check("coming back costs no second search", (await app.until(`document.querySelectorAll("main li").length === 2`)) && (await (await fetch("http://127.0.0.1:8099/searches")).json()).searches === 1);
  await app.type("main form input", "https://www.youtube.com/watch?v=aqz-KE-bpKQ");
  await app.click("ใช้ลิงก์นี้", "main");
  check("a clip of another song is refused", await says("เป็นของเพลงอื่นในคลังแล้ว"));
  await app.eval(`document.querySelector("main li button").click()`);
  check("the song has its new clip", await until(() => store(`s.tracks.some((t) => t.videoId === "_cMxraX_5RE" && t.status === "ok")`)));
  await app.until(`[...document.querySelectorAll(".notice button")].some((b) => b.textContent === "เล่นเพลงนี้")`);
  await app.click("เล่นเพลงนี้", ".notice");
  check("the new clip plays", await plays("Official MV"), await title());

  // Stops and answers
  await store(`actions.playFrom(s.tracks.filter((t) => t.videoId?.startsWith("test00000")).map((t) => t.id), 0)`);
  check("five failures in a row stop playback", (await until(async () => (await playback()) === "stopped", 60000)) && (await store("s.halt")) === "failures" && (await store("s.player.entries.findIndex((e) => e.id === s.player.currentId)")) === 4, await store("[s.halt, s.notice]"));
  await app.click("กำลังเล่น", "nav");
  await shot("94-five");
  await app.click("ลองใหม่", ".stage");
  check("trying again starts a new count", (await until(async () => (await playback()) !== "stopped")) && (await until(async () => (await store("s.player.entries.findIndex((e) => e.id === s.player.currentId)")) > 4, 30000)));
  await store(`actions.playFrom([s.tracks.find((t) => t.title.endsWith("ปั๊มน้ำมัน 1")).id], 0)`);
  await plays("ปั๊มน้ำมัน 1");
  await store("fromPlayer.unavailable()");
  check("no connection stops without skipping", (await says("ต่อ YouTube ไม่ได้")) && (await title()).endsWith(" 1"));
  await shot("95-network");
  await app.click("ลองใหม่", ".stage");
  check("trying again continues the song", (await plays("ปั๊มน้ำมัน 1")) && (await store("s.playback")) === "playing");
  await store(`import("/src/player/youtube.ts").then((y) => { y.pause(); setTimeout(() => fromPlayer.blocked(y.play), 500); })`);
  check("blocked autoplay offers a button", await app.until(`[...document.querySelectorAll(".notice button")].some((b) => b.textContent === "เล่น")`));
  await sleep(9000);
  check("the button waits for the user", await app.eval(`[...document.querySelectorAll(".notice button")].some((b) => b.textContent === "เล่น")`));
  await shot("96-blocked");
  await app.click("เล่น", ".notice");
  check("pressing it plays and clears the message", (await plays()) && (await until(async () => (await store("s.notice")) === "")));

  // Media keys in the tray
  await store(`actions.playFrom(["long tone", "ปั๊มน้ำมัน 1", "middle tone"].map((n) => s.tracks.find((t) => t.title.endsWith(n)).id), 0)`);
  await plays("long tone");
  await app.click("ตั้งค่า", "nav");
  await app.eval(`[...document.querySelectorAll("main h2")].find((h) => h.textContent === "คีย์ลัด").scrollIntoView()`);
  await shot("97-shortcuts");
  app.socket.close();
  await app.window("close");
  await sleep(2500);
  const inTray = (name, status) => until(async () => (await panel(name))[0]?.status === status);
  check("a local song stays in the panel in the tray", await inTray("long tone", "Playing"));
  await media("pause", "long tone");
  check("the pause key works in the tray", await inTray("long tone", "Paused"));
  await media("play", "long tone");
  check("the play key works in the tray", await inTray("long tone", "Playing"));
  await media("next", "long tone");
  check("the next key skips YouTube in the tray", await inTray("middle tone", "Playing"));
  await media("previous", "middle tone");
  check("the previous key works in the tray", await inTray("long tone", "Playing"));
  check("no window opened", (await app.measure(1)).processes === 1);
  await media("pause", "long tone");
  app.reopen();
  await app.connect();
  check("a reopened window agrees", (await playback()) === "paused" && (await title()) === "long tone");
  const problems = app.problems.filter((p) => !p?.includes("i.ytimg.com"));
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
