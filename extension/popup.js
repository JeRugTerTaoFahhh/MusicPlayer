const element = (id) => document.getElementById(id);
const ask = (message) => chrome.runtime.sendMessage(message);

const problems = {
  closed: "แอปปิดอยู่ จะส่งให้เองเมื่อเปิดแอป",
  pairing: "รหัสไม่ตรงกับแอป สร้างรหัสใหม่แล้ววางที่นี่",
  paused: "แอปปิดการเก็บเพลงไว้ เปิดได้ที่หน้าตั้งค่าของแอป",
  refused: "แอปไม่รับข้อมูล โหลด extension ใหม่จากโฟลเดอร์ของแอปรุ่นล่าสุด",
};

async function show() {
  const { on, token, queue, problem } = await chrome.storage.local.get({ on: true, token: "", queue: [], problem: "" });
  const unpaired = !token || problem === "pairing";
  const state = !on ? "ปิดอยู่ ไม่เก็บและไม่ส่งอะไร" : !token ? "ยังไม่ได้จับคู่กับแอป" : problems[problem] ?? "จับคู่กับแอปแล้ว";
  element("on").checked = on;
  element("status").textContent = queue.length > 0 ? `${state} (รอส่ง ${queue.length} คลิป)` : state;
  element("pair").hidden = !unpaired;
  element("waiting").hidden = queue.length === 0;
  element("send").hidden = unpaired || !on;
}

element("on").addEventListener("change", (event) => ask({ on: event.target.checked }));
element("pair").addEventListener("submit", async (event) => {
  event.preventDefault();
  await ask({ token: element("token").value.trim() });
  element("token").value = "";
});
element("send").addEventListener("click", () => ask({ send: true }));
element("clear").addEventListener("click", () => ask({ clear: true }));
chrome.storage.local.onChanged.addListener(show);

await show();
// Also finds out whether the app is open and still accepts the code.
await ask({ send: true });
