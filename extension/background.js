import { videoOf } from "./video.js";

// The port is also in src-tauri/src/receiver.rs.
const APP = "http://127.0.0.1:47831/videos";
const WAIT_MINUTES = 0.75;
const RETRY_MINUTES = 5;
const RETRY = "retry";
/** The app takes this many videos at a time. */
const BATCH = 50;

const saved = () => chrome.storage.local.get({ on: true, token: "", queue: [] });

let last = Promise.resolve();
/** Runs one thing at a time, so two events never overwrite each other's changes. */
function inTurn(action) {
  last = last.then(action).catch(console.error);
  return last;
}

/** Starts the wait for a tab's video, or ends it when the tab moved on. */
async function follow(tabId, address) {
  const key = `tab-${tabId}`;
  const video = videoOf(address);
  const before = (await chrome.storage.session.get(key))[key] ?? null;
  if (video === before) return;
  if (video && (await saved()).on) {
    await chrome.storage.session.set({ [key]: video });
    await chrome.alarms.create(key, { delayInMinutes: WAIT_MINUTES });
  } else {
    await chrome.storage.session.remove(key);
    await chrome.alarms.clear(key);
  }
}

async function followOpenTabs() {
  const tabs = await chrome.tabs.query({ url: ["https://www.youtube.com/*", "https://music.youtube.com/*"] });
  for (const tab of tabs) await follow(tab.id, tab.url);
}

/** Queues the video if the tab still shows it. */
async function waited(key) {
  const video = (await chrome.storage.session.get(key))[key];
  const tab = await chrome.tabs.get(Number(key.slice("tab-".length))).catch(() => null);
  if (!video || videoOf(tab?.url) !== video) return;
  const { queue } = await saved();
  if (!queue.includes(video)) await chrome.storage.local.set({ queue: [...queue, video] });
  await send();
}

/** Sends the queue to the app. Whatever the app did not take stays for the next try. */
async function send() {
  await chrome.alarms.clear(RETRY);
  const { on, token, queue } = await saved();
  if (!on || !token) return;
  let problem = "";
  let rest = queue;
  // An empty list still tells whether the pairing works.
  do {
    const videoIds = rest.slice(0, BATCH);
    let response;
    try {
      response = await fetch(APP, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ videoIds }) });
    } catch {
      problem = "closed";
      break;
    }
    if (!response.ok) {
      problem = response.status === 401 ? "pairing" : "refused";
      break;
    }
    if (!(await response.json()).capturing) problem = "paused";
    rest = rest.slice(BATCH);
  } while (rest.length > 0);
  await chrome.storage.local.set({ queue: rest, problem });
  if (problem === "closed" && rest.length > 0) await chrome.alarms.create(RETRY, { delayInMinutes: RETRY_MINUTES });
}

async function turn(on) {
  await chrome.action.setBadgeText({ text: on ? "" : "ปิด" });
  if (on) {
    await followOpenTabs();
    await send();
  } else {
    await chrome.alarms.clearAll();
    await chrome.storage.session.clear();
  }
}

const begin = () => inTurn(async () => turn((await saved()).on));
chrome.runtime.onInstalled.addListener(begin);
chrome.runtime.onStartup.addListener(begin);

chrome.tabs.onUpdated.addListener((tabId, { url }) => {
  if (url) inTurn(() => follow(tabId, url));
});
chrome.tabs.onRemoved.addListener((tabId) => inTurn(() => follow(tabId, "")));
chrome.alarms.onAlarm.addListener(({ name }) => inTurn(() => (name === RETRY ? send() : waited(name))));

/** Requests from the popup. The answer only says that it is done; the popup reads the result from storage. */
chrome.runtime.onMessage.addListener((message, _sender, done) => {
  inTurn(async () => {
    if ("on" in message) {
      await chrome.storage.local.set({ on: message.on });
      await turn(message.on);
    } else if ("token" in message) {
      await chrome.storage.local.set({ token: message.token });
      await send();
    } else if (message.clear) {
      await chrome.storage.local.set({ queue: [], problem: "" });
      await chrome.alarms.clear(RETRY);
    } else {
      await send();
    }
  }).then(() => done(true));
  return true;
});
