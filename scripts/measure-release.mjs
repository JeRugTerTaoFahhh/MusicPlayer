// Measures the release build: playing YouTube, playing a local file in the tray, and idle in the tray.
// Usage: node scripts/measure-release.mjs <library holding a YouTube song and "long tone"> [seconds in the tray, default 600]
import { AppUnderTest, sleep } from "./driver.mjs";

const [library, traySeconds = "600"] = process.argv.slice(2);
const app = new AppUnderTest("release", library);
const clock = `document.querySelector(".shelf .tabular-nums span").textContent`;
const search = async (text) => {
  await app.click("คลัง", "nav");
  await app.eval(`(() => { const f = document.querySelector("main input[type=search]"); f.focus(); f.select(); })()`);
  await app.send("Input.insertText", { text });
  await sleep(500);
  await app.eval(`document.querySelector("main li [data-main]").click()`);
};
const report = async (name, seconds) => console.log(name, JSON.stringify(await app.measure(seconds)));

app.start();
await app.connect();
await search("ปั๊มน้ำมัน 3");
await sleep(8000);
console.log("youtube clock", await app.eval(clock), await app.eval("location.origin"));
const before = await app.eval(clock);
await report("youtube", 20);
if ((await app.eval(clock)) === before) console.log("not usable: YouTube was not playing");
await search("long tone");
await sleep(1000);
while (!(await app.eval(`!!document.querySelector("[aria-label='วนซ้ำ: เพลงนี้']")`))) {
  await app.eval(`document.querySelector("[aria-label^='วนซ้ำ']").click()`);
  await sleep(200);
}
if (!(await app.until(`!!document.querySelector(".shelf [aria-label='หยุด']")`))) throw new Error("the local file does not play");
app.socket.close();
await app.window("close");
await sleep(10000);
await report("tray, local file", Number(traySeconds));
app.reopen();
await app.connect();
await app.until(`!!document.querySelector(".shelf [aria-label='หยุด']")`);
console.log("still playing", await app.eval(clock));
await app.click("หยุด", ".shelf");
await sleep(500);
console.log("problems", JSON.stringify(app.problems.filter((p) => !p.includes("i.ytimg.com"))));
app.socket.close();
await app.window("close");
await sleep(10000);
await report("tray, idle", Number(traySeconds));
app.stop();
process.exit();
