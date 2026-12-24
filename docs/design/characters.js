// Original characters. Each returns an SVG for: playing, paused, empty, error.
const svg = (label, body) =>
  `<svg class="character" viewBox="0 0 120 120" role="img" aria-label="${label}">${body}</svg>`;

const labels = { playing: "กำลังเล่น", paused: "หยุดอยู่", empty: "คิวว่าง", error: "เล่นไม่ได้" };

const eyes = {
  playing: (x1, x2, y) => `<path class="ink-line" d="M${x1 - 4} ${y + 1}q4-6 8 0M${x2 - 4} ${y + 1}q4-6 8 0"/>`,
  paused: (x1, x2, y) => `<path class="ink-line" d="M${x1 - 4} ${y}h8M${x2 - 4} ${y}h8"/>`,
  empty: (x1, x2, y) => `<circle class="ink" cx="${x1 + 1.5}" cy="${y - 1}" r="3"/><circle class="ink" cx="${x2 + 1.5}" cy="${y - 1}" r="3"/>`,
  error: (x1, x2, y) => `<path class="ink-line" d="M${x1 - 3} ${y - 3}l6 3-6 3M${x2 + 3} ${y - 3}l-6 3 6 3"/>`,
};

// An eraser in its paper sleeve. It rubs back and forth while playing and wears down on an error.
function eraser(state) {
  if (state === "empty") return svg(`ยางลบ ${labels.empty}`, `
    <path class="wear" d="M10 62h6v44h-6q-4-2-4-8V70q0-6 4-8z"/>
    <path class="body" d="M60 60h40q12 0 12 12v22q0 12-12 12H60z"/>
    <path class="sleeve" d="M14 57h56v51H14z"/><path class="sleeve-band" d="M31 57h22v51H31z"/>
    ${eyes.empty(82, 98, 82)}`);
  const top = state === "error"
    ? "M36 52V37q0-7 6-5l9 6 8-9 9 8 9-3q7-2 7 5v13z"
    : "M36 52V32q0-12 12-12h24q12 0 12 12v20z";
  const tilt = { playing: "rotate(-9 60 100)", paused: "", error: "rotate(5 60 100)" }[state];
  const crumbs = { playing: "M22 106h7M90 103h5M99 107h6", error: "M20 104h8M94 104h7M32 108h4M88 109h5" }[state] ?? "";
  return svg(`ยางลบ ${labels[state]}`, `
    <g transform="${tilt}"><g class="moves">
      <path class="body" d="${top}"/>
      <path class="wear" d="M36 96h48v4q0 6-6 6H42q-6 0-6-6z"/>
      <path class="sleeve" d="M32 52h56v46H32z"/>
      <path class="sleeve-band" d="M32 66h56v18H32z"/>
      ${eyes[state](50, 70, 42)}
    </g></g>
    <path class="crumb" d="${crumbs}"/>`);
}

// A tin snail with a wind-up key. The key turns only while playing and falls out on an error.
function snail(state) {
  const tucked = state === "paused";
  const keyAt = state === "error" ? "translate(16 24) rotate(-35)" : "translate(48 32)";
  const key = `
    <g transform="${keyAt}"><g class="key">
      <path class="key-metal" d="M-3-2h6v16h-6zM-10-17a9 9 0 1 0 .1 0zM-10-12a4 4 0 1 1-.1 0zM10-17a9 9 0 1 0 .1 0zM10-12a4 4 0 1 1-.1 0z"/>
    </g></g>`;
  const head = tucked
    ? `<path class="body" d="M14 104q0-10 12-10h50V84q0-10 14-10t14 12v6q0 12-12 12z"/>${eyes.paused(84, 96, 88)}`
    : `<path class="body" d="M10 104q0-10 12-10h50q8 0 8-12V66q0-12 13-12t13 12v20q0 18-18 18z"/>
       <path class="feeler" d="M88 56l-4-15M99 56l5-15"/><circle class="body" cx="84" cy="39" r="4"/><circle class="body" cx="104" cy="39" r="4"/>
       ${eyes[state](88, 99, 70)}`;
  return svg(`หอยทากไขลาน ${labels[state]}`, `
    ${key}
    <g class="moves">${head}
      <circle class="shell" cx="48" cy="70" r="30"/>
      <path class="shell-line" d="M48 70c0-6 10-6 10 2s-12 13-20 6-6-24 9-25 25 9 22 24"/>
      <circle class="rivet" cx="29" cy="52" r="2"/><circle class="rivet" cx="67" cy="88" r="2"/>
    </g>`);
}

// A bean bag tied at the top. It sits up while playing and slumps when it has nothing to do.
function beanbag(state) {
  const shape = {
    playing: "M60 34c20 0 34 26 34 48 0 18-12 25-34 25S26 100 26 82c0-22 14-48 34-48z",
    paused: "M60 54c22 0 42 16 42 36 0 12-14 17-42 17S18 102 18 90c0-20 20-36 42-36z",
    empty: "M58 72c26-3 54 10 54 24 0 8-18 11-54 11S6 104 6 96c0-13 26-21 52-24z",
    error: "M56 48c24-4 38 20 40 40 1 13-12 19-36 19s-38-7-38-22c0-18 14-34 34-37z",
  }[state];
  const neck = { playing: [60, 34], paused: [60, 54], empty: [58, 72], error: [56, 48] }[state];
  const faceY = { playing: 72, paused: 82, empty: 91, error: 78 }[state];
  const spill = state === "error" ? `<g class="bean"><ellipse cx="104" cy="104" rx="4" ry="3"/><ellipse cx="113" cy="107" rx="4" ry="3"/><ellipse cx="108" cy="97" rx="4" ry="3"/></g><path class="ink-line" d="M88 90l8 5M92 86l8 5"/>` : "";
  return svg(`ถุงถั่ว ${labels[state]}`, `
    <g class="moves">
      <path class="knot" d="M${neck[0]} ${neck[1] + 3}c-5-10-18-17-15-21s11 2 15 9c4-7 12-13 15-9s-10 11-15 21z"/>
      <path class="body" d="${shape}"/>
      <path class="cord" d="M${neck[0] - 9} ${neck[1] + 3}q9 5 18 0"/>
      ${eyes[state](51, 69, faceY)}
      <path class="ink-line" d="${state === "playing" ? `M56 ${faceY + 7}q4 5 8 0` : ""}"/>
    </g>${spill}`);
}

export const characters = { eraser, snail, beanbag };
