// Runs the installed Chrome without a window, with a new profile and the extension loaded.
// YouTube itself is never contacted: every page there is answered with an empty one.
import { spawn } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { root } from "./driver.mjs";

const EXE = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

export class Chrome {
  #id = 0;
  #waiting = new Map();
  problems = [];

  /** `port` replaces the app's usual one in a copy of the extension. */
  constructor(folder, port) {
    this.extension = path.join(folder, "extension");
    cpSync(path.join(root, "extension"), this.extension, { recursive: true });
    const script = path.join(this.extension, "background.js");
    writeFileSync(script, readFileSync(script, "utf8").replace("47831", port));
    this.process = spawn(EXE, [
      "--headless=new", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check",
      `--user-data-dir=${path.join(folder, "chrome")}`, "about:blank",
    ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
    let rest = "";
    this.process.stdio[4].on("data", (data) => {
      const messages = (rest + data).split("\0");
      rest = messages.pop();
      for (const text of messages) this.#hear(JSON.parse(text));
    });
  }
  #hear(message) {
    if (message.method === "Fetch.requestPaused") {
      const { requestId } = message.params;
      void this.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/html" }], body: btoa("<title>test</title>") }, message.sessionId);
    }
    if (message.method === "Runtime.exceptionThrown") this.problems.push(message.params.exceptionDetails.exception?.description);
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") this.problems.push(message.params.args.map((a) => a.description ?? a.value).join(" "));
    this.#waiting.get(message.id)?.(message);
  }
  send(method, params = {}, sessionId) {
    const id = ++this.#id;
    this.process.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    return new Promise((resolve, reject) => this.#waiting.set(id, ({ result, error }) => { this.#waiting.delete(id); error ? reject(new Error(`${method}: ${error.message}`)) : resolve(result); }));
  }
  async load() {
    this.id = (await this.send("Extensions.loadUnpacked", { path: this.extension })).id;
    return this.id;
  }
  async attach(targetId) {
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    await this.send("Runtime.enable", {}, sessionId);
    return sessionId;
  }
  async open(url) {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const session = await this.attach(targetId);
    if (url.startsWith("https:")) await this.send("Fetch.enable", { patterns: [{ urlPattern: "https://*" }] }, session);
    await this.send("Page.enable", {}, session);
    await this.send("Page.navigate", { url }, session);
    return session;
  }
  async eval(session, expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session);
    if (exceptionDetails) throw new Error(`${expression}: ${exceptionDetails.exception?.description}`);
    return result.value;
  }
  stop() {
    return this.send("Browser.close").catch(() => {});
  }
}
