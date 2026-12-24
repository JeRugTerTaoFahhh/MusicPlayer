// End-to-end check of "เพลงใหม่", its settings and the extension in the installed Chrome, on a debug build.
// Usage: node scripts/check-inbox.mjs <shots folder>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Chrome } from "./chrome.mjs";
import { AppUnderTest, root, sleep } from "./driver.mjs";

const PORT = "47931";
const shots = path.resolve(process.argv[2]);
mkdirSync(shots, { recursive: true });
const data = mkdtempSync(path.join(tmpdir(), "music-player-e2e-"));
const [HOME, HOME_LYRICS, RAIN, REVIEW, STAR] = ["aqz-KE-bpKQ", "eRsGyueVLvQ", "R6MlUcmOul8", "TLkA0RELQ1g", "SkVqJ1SGeL0"];
const helpers = [
  spawn(process.execPath, [path.join(root, "scripts/fake-youtube.mjs"), "inbox"], { stdio: "inherit" }),
  spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js")], { cwd: root, stdio: "ignore" }),
];
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(ok ? "PASS" : "FAIL", name, detail && JSON.stringify(detail));
};
const launch = () => new AppUnderTest("debug", data, { MUSICPLAYER_PORT: PORT });
let app = launch();
const chrome = new Chrome(data, PORT);
const says = (text, ms) => app.until(`document.querySelector("main").textContent.includes(${JSON.stringify(text)})`, ms);
const lacks = (text) => app.until(`!document.querySelector("main").textContent.includes(${JSON.stringify(text)})`);
const shot = (name) => app.screenshot(path.join(shots, `${name}.png`));
const go = async (page) => {
  await app.eval(`[...document.querySelectorAll("nav button")].find((b) => b.textContent.endsWith(${JSON.stringify(page)})).click()`);
  await app.until(`document.querySelector("main h1").textContent === ${JSON.stringify(page)}`);
};
/** Sends to the app as any program on this computer could. Returns the status and the body. */
const post = (body, headers) => new Promise((resolve, reject) => {
  const text = JSON.stringify(body);
  const sent = request({ host: "127.0.0.1", port: PORT, path: "/videos", method: "POST", headers: { "Content-Length": Buffer.byteLength(text), ...headers } }, (response) => {
    let answer = "";
    response.on("data", (d) => (answer += d)).on("end", () => resolve([response.statusCode, answer]));
  });
  sent.on("error", reject);
  sent.end(text);
});
let popup;
const popupSays = async (text, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    if ((await chrome.eval(popup, `document.getElementById("status").textContent`)).includes(text)) return true;
  }
  return false;
};
const popupShot = async (name, scheme) => {
  await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }, popup);
  await chrome.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 300, deviceScaleFactor: 2, mobile: false }, popup);
  const { data: png } = await chrome.send("Page.captureScreenshot", { format: "png" }, popup);
  writeFileSync(path.join(shots, `${name}.png`), Buffer.from(png, "base64"));
};
const pair = async (code) => {
  await chrome.eval(popup, `document.getElementById("token").value = ${JSON.stringify(code)}; document.querySelector("#pair button").click()`);
};
const watch = (id) => `https://www.youtube.com/watch?v=${id}`;
const stored = (area, key) => chrome.eval(popup, `chrome.storage.${area}.get(${JSON.stringify(key)})`);

try {
  await sleep(1200);
  app.start();
  await app.connect();
  await app.send("Page.enable");
  await app.size(1180, 720);
  await go("เพลงใหม่");
  check("an empty page says where songs come from", await says("เลือกก่อนว่าจะรับจากทางไหน"));
  await shot("60-inbox-empty");
  await app.click("ตั้งค่าการรับเพลง", "main");
  await app.type("input[type=password]", "test-key");
  await app.click("บันทึก", "main");
  await says("บันทึกแล้ว");
  await shot("61-settings");
  await app.click("สร้างรหัสจับคู่", "main");
  const code = await app.until(`document.querySelector("main input[readonly]")?.value`);
  check("a pairing code is made", /^[0-9a-f]{32}$/.test(code));
  await app.eval(`document.querySelector("main input[readonly]").scrollIntoView({ block: "center" })`);
  await shot("62-pairing");

  await chrome.load();
  check("the extension keeps the ID the app expects", (await post({ videoIds: [] }, { Origin: `chrome-extension://${chrome.id}`, Authorization: `Bearer ${code}` }))[0] === 200, chrome.id);
  popup = await chrome.open(`chrome-extension://${chrome.id}/popup.html`);
  check("the popup asks for the code", await popupSays("ยังไม่ได้จับคู่"));
  await popupShot("63-popup-unpaired-light", "light");
  await popupShot("63-popup-unpaired-dark", "dark");
  await pair("0".repeat(32));
  check("a wrong code is refused", await popupSays("รหัสไม่ตรงกับแอป"));
  await pair(code);
  check("the right code pairs", await popupSays("จับคู่กับแอปแล้ว"));
  await popupShot("64-popup-paired", "dark");
  check("the extension stays out of Incognito", (await chrome.eval(popup, `chrome.extension.isAllowedIncognitoAccess()`)) === false);

  const started = Date.now();
  const until = (seconds) => sleep(Math.max(0, started + seconds * 1000 - Date.now()));
  await chrome.open(watch(HOME));
  await chrome.open(`https://music.youtube.com/watch?v=${REVIEW}`);
  const moving = await chrome.open(watch("M7lc1UVf-VE"));
  await chrome.open("https://www.youtube.com/results?search_query=test");

  // While the 45 seconds run: who else may talk to the app, and the Inbox playlist.
  const origin = `chrome-extension://${chrome.id}`;
  const bearer = `Bearer ${code}`;
  check("a web page is refused", (await post({ videoIds: [RAIN] }, { Origin: "https://www.youtube.com", Authorization: bearer }))[0] === 403);
  check("a missing code is refused", (await post({ videoIds: [RAIN] }, { Origin: origin }))[0] === 401);
  check("anything but a video ID is refused", (await post({ videoIds: ["../../x"] }, { Origin: origin, Authorization: bearer }))[0] === 400);

  await app.type(`main input[placeholder*="playlist"]`, "https://www.youtube.com/watch?v=aqz-KE-bpKQ&list=RDaqz");
  await app.click("ใช้เพลย์ลิสต์นี้", "main");
  check("a Mix cannot be the Inbox", await says("ไม่ใช่วิดีโอหรือ Mix"));
  await app.eval(`document.querySelector('main input[placeholder*="playlist"]').select()`);
  await app.type(`main input[placeholder*="playlist"]`, "https://www.youtube.com/playlist?list=PLinbox");
  await app.click("ใช้เพลย์ลิสต์นี้", "main");
  check("the Inbox playlist is accepted", await says("ใช้เพลย์ลิสต์นี้แล้ว"));
  await go("เพลงใหม่");
  check("its songs arrive without the one that is gone", (await says("รถไฟเที่ยวสุดท้าย")) && (await app.eval(`document.querySelectorAll("main li").length`)) === 2);
  check("the menu shows how many are new", (await app.eval(`document.querySelector('nav [aria-label="เพลงใหม่ 2 เพลง"]') !== null`)));

  await until(20);
  await chrome.eval(moving, `history.pushState({}, "", "/watch?v=${HOME_LYRICS}&t=5")`);
  await until(30);
  const late = await chrome.open(watch(STAR));
  await until(42);
  check("nothing is sent before 45 seconds", (await app.eval(`document.querySelectorAll("main li").length`)) === 2);
  check("a video open for 45 seconds arrives", await says("ทางกลับบ้าน [Official MV]", 12000), `${Math.round((Date.now() - started) / 1000)} s`);
  check("another category is marked", await says("ไม่ได้อยู่ในหมวดเพลง"));
  await shot("65-inbox");

  await app.click("เก็บ วงทดสอบ - ทางกลับบ้าน [Official MV]", "main");
  check("keeping a song moves it to the library", (await app.until(`document.body.textContent.includes("เข้าคลังแล้ว")`)) && (await app.eval(`!document.querySelector("main ul").textContent.includes("Official MV")`)));
  check("the keyboard stays in the list", await app.until(`document.activeElement.matches("main [data-main]")`));
  await app.click("ลบ รีวิวหูฟังตัวใหม่", "main");
  await lacks("รีวิวหูฟัง");
  await post({ videoIds: [REVIEW, HOME] }, { Origin: origin, Authorization: bearer });
  await sleep(700);
  check("a deleted or kept song does not come back", (await app.eval(`document.querySelectorAll("main li").length`)) === 2);

  check("a tab that moved on sends only the later video", await says("ทางกลับบ้าน (Lyric Video)", 25000), `${Math.round((Date.now() - started) / 1000)} s`);
  check("the earlier one was not sent", !(await app.eval(`document.querySelector("main").textContent.includes("ปั๊มน้ำมัน")`)));
  check("a likely duplicate is marked", await says(`คล้าย "วงทดสอบ - ทางกลับบ้าน`));
  await shot("66-inbox-similar");
  await app.size(620, 680);
  await sleep(300);
  await shot("67-inbox-620");
  await app.size(1180, 720);

  app.stop();
  await until(76);
  check("a video waits while the app is closed", await popupSays("แอปปิดอยู่ จะส่งให้เองเมื่อเปิดแอป (รอส่ง 1 คลิป)"));
  await popupShot("68-popup-waiting", "light");
  await sleep(500);
  app = launch();
  app.start();
  await app.connect();
  await app.send("Page.enable");
  await app.size(1180, 720);
  await chrome.eval(popup, `document.getElementById("send").click()`);
  await go("เพลงใหม่");
  check("it is sent once the app is open", (await says("ดาวดวงที่ห้า")) && (await popupSays("จับคู่กับแอปแล้ว")));
  check("the queue is empty", (await stored("local", "queue")).queue.length === 0);

  await app.window("close");
  await sleep(1500);
  check("songs are taken in the tray", (await post({ videoIds: [RAIN] }, { Origin: origin, Authorization: bearer }))[1] === '{"capturing":true}');
  await sleep(800);
  app.reopen();
  await app.connect();
  await app.send("Page.enable");
  await app.size(1180, 720);
  await go("เพลงใหม่");
  check("and wait there when the window opens", await says("ฝนปลายปี"));

  await app.click("เก็บ 4 เพลงที่ไม่มีคำเตือน", "main");
  check("keeping all leaves the marked ones", (await lacks("ฝนปลายปี")) && (await says("Lyric Video")) && (await app.eval(`document.querySelectorAll("main li").length`)) === 1);
  await go("คลัง");
  check("the library has them", (await says("ฝนปลายปี")) && (await app.eval(`document.querySelectorAll("main li").length`)) === 5);

  await go("ตั้งค่า");
  await app.eval(`[...document.querySelectorAll("main label")].find((l) => l.textContent.includes("เก็บเพลงจาก Chrome")).click()`);
  await app.until(`![...document.querySelectorAll("main label")].find((l) => l.textContent.includes("เก็บเพลงจาก Chrome")).querySelector("input").checked`);
  check("the code is not shown again", (await says("สร้างรหัสไว้แล้ว")) && !(await app.eval(`document.documentElement.outerHTML.includes("${code}")`)));
  await chrome.send("Page.navigate", { url: `chrome-extension://${chrome.id}/popup.html` }, popup);
  await sleep(500);
  check("the extension says when the app does not collect", await popupSays("แอปปิดการเก็บเพลงไว้"));

  await chrome.eval(popup, `document.getElementById("on").click()`);
  check("the extension can be turned off", await popupSays("ปิดอยู่"));
  await chrome.eval(late, `history.pushState({}, "", "/watch?v=${RAIN}")`);
  await sleep(500);
  const idle = await chrome.eval(popup, `Promise.all([chrome.alarms.getAll(), chrome.storage.session.get(), chrome.action.getBadgeText({})])`);
  check("and then follows nothing", idle[0].length === 0 && Object.keys(idle[1]).length === 0 && idle[2] === "ปิด", idle);
  await popupShot("69-popup-off", "dark");

  await go("ธีม");
  await app.click("สวนตอนเช้า", "main");
  await go("เพลงใหม่");
  await sleep(300);
  await shot("70-inbox-light");
  await go("ตั้งค่า");
  await shot("71-settings-light");
  check("no errors in the app", app.problems.length === 0, app.problems);
  check("no errors in the extension", chrome.problems.length === 0, chrome.problems);
} catch (error) {
  check("the run finished", false, String(error));
} finally {
  await app.eval(`window.__TAURI_INTERNALS__.invoke("delete_api_key")`).catch(() => {});
  app.stop();
  await chrome.stop();
  // The pairing code of this run stays in Windows Credential Manager otherwise.
  const secret = execFileSync("cmdkey", ["/list"], { encoding: "latin1" }).split(/\r?\n/).find((l) => l.includes("extension-token") && l.includes(path.basename(data)));
  if (secret) execFileSync("cmdkey", [`/delete:${secret.split("target=")[1]}`]);
  helpers.forEach((h) => h.kill());
  console.log("library:", data);
}
process.exit(failed ? 1 : 0);
