// Starts the built app with its own library and drives the real UI over WebView2's DevTools port.
import { spawn } from "node:child_process";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export { sleep };
export const root = path.resolve(import.meta.dirname, "..");
const PORT = 9333;

export function powershell(script, args) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "scripts", script), ...args.map(String)]);
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => (code || err ? reject(new Error(err)) : resolve(out)));
  });
}

export class AppUnderTest {
  #id = 0;
  #waiting = new Map();
  problems = [];

  constructor(build, dataDir, env = {}) {
    this.exe = path.join(root, "src-tauri/target", build, "music-player.exe");
    this.env = {
      ...process.env,
      ...env,
      MUSICPLAYER_DATA_DIR: dataDir,
      MUSICPLAYER_API_BASE: "http://127.0.0.1:8099",
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
    };
  }
  start() {
    this.process = spawn(this.exe, { env: this.env, stdio: ["ignore", "ignore", "inherit"] });
    this.process.on("exit", () => (this.exited = true));
  }
  /** A second launch hands over to the running app, which opens its window. */
  reopen() {
    spawn(this.exe, { env: this.env, stdio: "ignore" });
  }
  async connect() {
    for (let i = 0; i < 100; i++) {
      const pages = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json(), () => []);
      // A window that has just been replaced may still be listed.
      const page = pages.find((p) => p.type === "page" && !p.url.startsWith("about") && p.id !== this.page);
      if (page) {
        this.page = page.id;
        this.socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve) => (this.socket.onopen = resolve));
        this.socket.onmessage = ({ data }) => {
          const message = JSON.parse(data);
          if (message.method === "Log.entryAdded" && message.params.entry.level === "error") this.problems.push(`${message.params.entry.text} ${message.params.entry.url ?? ""}`);
          if (message.method === "Runtime.exceptionThrown") this.problems.push(message.params.exceptionDetails.exception?.description);
          this.#waiting.get(message.id)?.(message);
        };
        await this.send("Runtime.enable");
        await this.send("Log.enable");
        return this.until("!!document.querySelector('nav, .mini')");
      }
      await sleep(100);
    }
    throw new Error("the window did not open");
  }
  send(method, params = {}) {
    const id = ++this.#id;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve) => this.#waiting.set(id, (m) => { this.#waiting.delete(id); resolve(m.result ?? {}); }));
  }
  async eval(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(`${expression}: ${exceptionDetails.exception?.description}`);
    return result?.value; // absent while the page is still loading
  }
  async until(expression, ms = 15000) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const value = await this.eval(expression);
      if (value) return value;
      await sleep(100);
    }
    return null;
  }
  click(label, scope = "body") {
    return this.eval(`(() => { const b = [...document.querySelector(${JSON.stringify(scope)}).querySelectorAll("button, label")].find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === ${JSON.stringify(label)}); if (!b) throw new Error("no control " + ${JSON.stringify(label)}); b.click(); return true; })()`);
  }
  async type(selector, text) {
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await this.send("Input.insertText", { text });
  }
  async screenshot(file) {
    const { writeFileSync } = await import("node:fs");
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(file, Buffer.from(data, "base64"));
  }
  size(width, height) {
    return this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  }
  window(action, out) {
    return powershell("window.ps1", ["-Id", this.process.pid, "-Do", action, ...(out ? ["-Out", out] : [])]);
  }
  async measure(seconds) {
    return JSON.parse(await powershell("measure.ps1", ["-RootId", this.process.pid, "-Seconds", seconds]));
  }
  stop() {
    this.socket?.close();
    this.process.kill();
  }
}
