import { characters } from "./characters.js";

const designs = {
  eraser: {
    scheme: "light", font: "IBM Plex Sans Thai Looped",
    idea: "โต๊ะเขียนหนังสือที่เก็บเรียบร้อย เปิดมาเจอคลังเพลงก่อน player อยู่ประจำด้านขวา เหมาะกับคนที่จัดคลังบ่อยและมีเพลงเยอะ",
    layout: "ตารางเต็มความสูงทางซ้าย คอลัมน์ player กว้าง 480 ทางขวา มุมคมและรายการแน่น",
    character: "ยางลบในปลอกกระดาษ ถูไปมาเมื่อเล่น ล้มนอนเมื่อคิวว่าง และสึกเมื่อเล่นไม่ได้",
    risk: "ต้องกว้างราว 1,000 px ถึงจะเห็นครบ ถ้าแคบกว่านั้น player จะย้ายขึ้นบน",
  },
  snail: {
    scheme: "dark", font: "Kodchasan",
    idea: "ของเล่นสังกะสีบนชั้น เปิดมาเจอเพลงที่กำลังเล่น player ใหญ่ที่สุดในสามแบบ เหมาะกับคนที่เปิดฟังและดูคลิปไปด้วย",
    layout: "แถบเมนูเล็กทางซ้าย player 640×360 ตรงกลาง คิวทางขวา คลังอยู่อีกหน้า",
    character: "หอยทากไขลาน ลานหมุนเฉพาะตอนเล่น หดเข้ากระดองเมื่อหยุด และลานหลุดเมื่อเล่นไม่ได้",
    risk: "ค้นและจัดคลังต้องสลับหน้า และฟอนต์ไม่มีหัว อ่านรายการยาวช้ากว่าแบบแรก",
  },
  beanbag: {
    scheme: "light", font: "Mali",
    idea: "ของเล่นชิ้นเดียววางข้างงาน ทั้งแอปเป็นคอลัมน์เดียวและใช้สีเต็มพื้น หน้าต่างหลักกับมินิเพลเยอร์จึงแทบเป็นตัวเดียวกัน",
    layout: "คอลัมน์เดียวกว้าง 528 player อยู่บน ปุ่มใหญ่ตรงกลาง รายการอยู่ล่าง เมนูติดขอบล่าง",
    character: "ถุงถั่วผูกปาก นั่งตรงเมื่อเล่น ยวบเมื่อหยุด แบนราบเมื่อคิวว่าง และถั่วหกเมื่อเล่นไม่ได้",
    risk: "เห็นเพลงต่อหน้าจอน้อยที่สุด และสีพื้นแรง ถ้าเปิดทั้งวันอาจอยากสลับเป็นธีมมืด",
  },
};

const songs = [
  ["เพลงตัวอย่าง กู้ภัยที่ปั๊มน้ำมัน", "ศิลปิน ก", "3:42", "YouTube"],
  ["เพลงตัวอย่าง ผู้ใหญ่ซื้อน้ำปั่นให้พี่", "ศิลปิน ข", "4:08", "YouTube"],
  ["Sample song with an English title", "Artist C", "2:57", "ไฟล์ในเครื่อง"],
  ["เพลงตัวอย่าง ชื่อยาวมากจนต้องตัดเพราะพื้นที่ในรายการมีไม่พอสำหรับทั้งหมด", "ศิลปิน ง", "5:21", "YouTube"],
  ["เพลงตัวอย่าง ปีที่แล้วเมื่อฝนตก", "ศิลปิน จ", "3:15", "YouTube"],
  ["เพลงตัวอย่าง น้ำขึ้นให้รีบตัก", "ศิลปิน ฉ", "3:50", "ไฟล์ในเครื่อง"],
  ["เพลงตัวอย่าง ฤๅษีนั่งใต้ต้นไม้", "ศิลปิน ช", "4:44", "YouTube"],
  ["เพลงตัวอย่าง รูปเก่าในลิ้นชัก", "ศิลปิน ซ", "3:33", "YouTube"],
];

const paths = {
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  previous: '<path d="M18 6v12l-9-6zM6 6v12"/>',
  next: '<path d="M6 6v12l9-6zM18 6v12"/>',
  shuffle: '<path d="M3 7h4l9 10h5M3 17h4l2.5-2.8M13.500 9.800 16 7h5M18.500 4.500 21 7l-2.500 2.500M18.500 14.500 21 17l-2.500 2.500"/>',
  repeat: '<path d="M4 11V9q0-3 3-3h12M16.500 3.500 19 6l-2.500 2.500M20 13v2q0 3-3 3H5M7.500 20.500 5 18l2.500-2.500"/>',
  volume: '<path d="M4 10v4h3.500L12 18V6l-4.500 4zM15.500 9q2 3 0 6M18.500 6.500q4 5.500 0 11"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m15.500 15.500 4.500 4.500"/>',
  library: '<path d="M5 5v14M9.500 5v14M14 5.500l4.500 13"/>',
  playlist: '<path d="M4 7h11M4 12h11M4 17h6M17.500 18V9.500l3 1.500"/><circle cx="15.500" cy="18" r="2"/>',
  inbox: '<path d="M4 13l3-8h10l3 8v6H4zM4 13h5q0 3 3 3t3-3h5"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
const button = (name, label, extra = "") => `<button type="button" class="tool" aria-label="${label}" ${extra}>${icon(name)}</button>`;

const pick = (name) => document.querySelector(`input[name=${name}]:checked`).value;

const messages = {
  empty: ["คิวว่างอยู่", "เลือกเพลงจากคลังเพื่อเริ่มฟัง", "ไปที่คลัง"],
  error: ["คลิปนี้ถูกลบแล้ว", "เลือกคลิปใหม่ให้เพลงนี้ หรือข้ามไปเพลงถัดไป", "เลือกคลิปใหม่"],
};

// With no playable video the player is removed, so the character may use its space.
function stage(character, state) {
  if (!messages[state]) return `<div class="player"><span>พื้นที่ YouTube player<br>ไม่มีอะไรวางทับ</span></div>`;
  const [title, help, action] = messages[state];
  return `<div class="stage-message">${character}<div><h2>${title}</h2><p>${help}</p><button type="button" class="primary" data-go="playing">${action}</button></div></div>`;
}

function now(character, state) {
  if (state === "empty") return "";
  const [title, artist] = songs[0];
  return `<div class="now">${messages[state] ? "" : character}<div class="now-text"><strong>${title}</strong><span>${artist}, จาก YouTube</span></div></div>`;
}

function transport(state) {
  const playing = state === "playing";
  const off = messages[state] ? "disabled" : "";
  const main = `<button type="button" class="play" aria-label="${playing ? "หยุด" : "เล่น"}" data-go="${playing ? "paused" : "playing"}" ${off}>${icon(playing ? "pause" : "play")}</button>`;
  return `<div class="seek"><span>${off ? "–:––" : "1:16"}</span><progress max="222" value="${off ? 0 : 76}" aria-label="ตำแหน่งเพลง"></progress><span>${off ? "–:––" : "3:42"}</span></div>
    <div class="buttons">${button("shuffle", "สุ่ม")}${button("previous", "เพลงก่อนหน้า")}${main}${button("next", "เพลงถัดไป")}${button("repeat", "วนซ้ำ")}${button("volume", "ระดับเสียง")}</div>`;
}

const row = ([title, artist, time, source], current) =>
  `<li ${current ? 'aria-current="true"' : ""}><span class="title">${title}</span><span class="artist">${artist}</span><span class="source">${source}</span><span class="time">${time}</span></li>`;
const list = (items, state, label) =>
  `<ul class="songs" aria-label="${label}">${items.map((s, i) => row(s, i === 0 && items === songs && state !== "empty")).join("")}</ul>`;

const nav = (icons) =>
  `<nav aria-label="เมนูหลัก">${[["library", "คลัง"], ["playlist", "เพลย์ลิสต์"], ["inbox", "เพลงใหม่"]]
    .map(([name, label], i) => `<button type="button" ${i === icons.current ? 'aria-current="page"' : ""}>${icons.show ? icon(name) : ""}<span>${label}</span></button>`).join("")}</nav>`;
const search = `<label class="search">${icon("search")}<input type="search" placeholder="ค้นหาเพลง" aria-label="ค้นหาเพลง"></label>`;

const layouts = {
  eraser: (c, s) => `
    <div class="bar">${nav({ current: 0 })}${search}${button("more", "เมนูเพิ่มเติม")}</div>
    <div class="library"><h2>คลัง</h2>${list(songs, s, "เพลงในคลัง")}</div>
    <aside>${stage(c, s)}${now(c, s)}${transport(s)}</aside>`,
  snail: (c, s) => `
    <div class="rail">${nav({ show: true, current: -1 })}${button("more", "เมนูเพิ่มเติม")}</div>
    <div class="centre">${stage(c, s)}<div class="shelf">${now(c, s)}${transport(s)}</div></div>
    <aside><h2>ต่อไป</h2>${s === "empty" ? "<p>เพลงที่เพิ่มเข้าคิวจะอยู่ตรงนี้</p>" : list(songs.slice(1), s, "คิว")}</aside>`,
  beanbag: (c, s) => `
    <div class="column">${stage(c, s)}${now(c, s)}${transport(s)}
    ${s === "empty" ? "" : `<h2>ต่อไป</h2>${list(songs.slice(1, 5), s, "คิว")}`}</div>
    ${nav({ show: true, current: -1 })}`,
};

const tokenNames = { bg: "พื้นหลัง", surface: "พื้นผิว", primary: "สีหลัก", text: "ข้อความ", muted: "ข้อความรอง", toy: "ตัวละคร" };

function render() {
  const key = pick("design"), state = pick("state"), design = designs[key], draw = characters[key];
  document.documentElement.dataset.design = key;
  document.documentElement.dataset.scheme = pick("scheme");
  document.querySelector("#idea").textContent = design.idea;
  document.querySelector("#mock").innerHTML = `<div class="app ${key}" data-state="${state}">${layouts[key](draw(state), state)}</div>`;
  const style = getComputedStyle(document.documentElement);
  document.querySelector("#sheet").innerHTML = `
    <div class="poses">${Object.keys({ playing: 1, paused: 1, empty: 1, error: 1 }).map((s) => `<figure>${draw(s)}<figcaption>${{ playing: "เล่น", paused: "หยุด", empty: "คิวว่าง", error: "ผิดพลาด" }[s]}</figcaption></figure>`).join("")}</div>
    <ul class="swatches">${Object.entries(tokenNames).map(([t, label]) => `<li><span style="background:var(--${t})"></span>${label}<code>${style.getPropertyValue(`--${t}`).trim()}</code></li>`).join("")}</ul>
    <dl><dt>ฟอนต์</dt><dd>${design.font}: ที่นี่มีกุ้งกู้ภัยปั๊มน้ำ ผู้ใหญ่ชื่นชอบ Aa 0123</dd>
    <dt>เลย์เอาต์</dt><dd>${design.layout}</dd><dt>ตัวละคร</dt><dd>${design.character}</dd><dt>ข้อเสีย</dt><dd>${design.risk}</dd></dl>`;
}

document.addEventListener("change", (e) => {
  if (e.target.name === "design") document.querySelector(`input[value=${designs[e.target.value].scheme}]`).checked = true;
  if (e.target.type === "radio") render();
});
document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-go]")?.dataset.go;
  if (!go) return;
  document.querySelector(`input[value=${go}]`).checked = true;
  render();
  document.querySelector(".play").focus();
});
for (const [name, value] of new URLSearchParams(location.search)) {
  const input = document.querySelector(`input[name="${CSS.escape(name)}"][value="${CSS.escape(value)}"]`);
  if (input) input.checked = true;
}
render();
