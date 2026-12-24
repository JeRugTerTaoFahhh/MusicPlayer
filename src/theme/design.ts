import { blackOrWhite, isHex, luminance, mix, nearest, worst } from "./colour.ts";

export type Density = "compact" | "regular" | "roomy";

/** Everything the user can change about the look of the app. */
export interface Design {
  bg: string;
  surface: string;
  primary: string;
  text: string;
  radius: number;
  size: number;
  density: Density;
  character: boolean;
  body: string;
  shell: string;
}
export type ColourKey = "bg" | "surface" | "primary" | "text" | "body" | "shell";

export const limits = { radius: [0, 20], size: [13, 18] } as const;
export const rowRem: Record<Density, number> = { compact: 3.2, regular: 3.75, roomy: 4.5 };

export const presets = {
  night: { name: "สวนกลางคืน", design: { bg: "#12332b", surface: "#1b4338", primary: "#efb73e", text: "#f1eddc", radius: 8, size: 15, density: "regular", character: true, body: "#e9b949", shell: "#cf4f3a" } },
  morning: { name: "สวนตอนเช้า", design: { bg: "#d5e5da", surface: "#eff6f0", primary: "#a03222", text: "#12332b", radius: 8, size: 15, density: "regular", character: true, body: "#e9b949", shell: "#cf4f3a" } },
  cocoa: { name: "โกโก้มินต์", design: { bg: "#2c1c18", surface: "#40291f", primary: "#8fd6bd", text: "#f7e8da", radius: 2, size: 14, density: "compact", character: true, body: "#e8c9a4", shell: "#5fae95" } },
  ice: { name: "น้ำแข็งไส", design: { bg: "#f6d3dc", surface: "#fff1f4", primary: "#1f5f8b", text: "#3d1626", radius: 18, size: 16, density: "roomy", character: true, body: "#f0a27e", shell: "#2f7fae" } },
} satisfies Record<string, { name: string; design: Design }>;
export type PresetId = keyof typeof presets;

/** What text can sit on: the page, a panel, the empty player and the row of the current song. */
const grounds = (d: Design) => [d.bg, d.surface, emptyPlayer(d), mix(d.bg, d.primary, 0.18)];
const isDark = (d: Design) => luminance(d.bg) < 0.2;
const emptyPlayer = (d: Design) => (isDark(d) ? mix(d.bg, "#000000", 0.3) : mix(d.bg, "#000000", 0.08));

export interface Problem {
  key: ColourKey;
  message: string;
  /** Close colours that fix it. `fix[key]` is the one to show. */
  fix: Partial<Design>;
}

export const READABLE = 4.5;
/** WCAG's limit for icons, sliders and focus rings. */
export const VISIBLE = 3;

/** Darkens or lightens the page and panel together until some text and main colour show up on both. */
function readableGrounds(d: Design): Partial<Design> {
  const end = isDark(d) ? "#000000" : "#ffffff";
  for (let step = 0; step <= 50; step++) {
    const [bg, surface] = [mix(d.bg, end, step / 50), mix(d.surface, end, step / 50)];
    const primary = nearest(d.primary, [bg, surface], VISIBLE);
    const text = primary && nearest(d.text, grounds({ ...d, bg, surface, primary }), READABLE);
    if (text) return { bg, surface, primary, text };
  }
  return {};
}

/** Finds colours that are hard to read, each with close colours that are not. */
export function problems(d: Design): Problem[] {
  const found: Problem[] = [];
  const primary = nearest(d.primary, [d.bg, d.surface], VISIBLE);
  // Judged with the main colour already fixed, because it tints the current row.
  const text = primary && nearest(d.text, grounds({ ...d, primary }), READABLE);
  if (!primary || !text) {
    return [{ key: "bg", message: "ไม่มีสีข้อความที่อ่านได้บนพื้นหลังและพื้นผิวคู่นี้ ปรับพื้นทั้งสองให้เข้มหรือสว่างขึ้น", fix: readableGrounds(d) }];
  }
  if (primary !== d.primary) found.push({ key: "primary", message: "สีหลักกลืนกับพื้น มองปุ่มและแถบเลื่อนไม่ชัด", fix: { primary } });
  if (text !== d.text) found.push({ key: "text", message: "สีข้อความกลืนกับพื้น อ่านยาก", fix: { text } });
  return found;
}

/** Softens the text colour as far as it stays readable, also on a hovered row. */
function muted(d: Design): string {
  const all = [...grounds(d).slice(0, 3), mix(d.bg, d.text, 0.06)];
  for (let step = 35; step > 0; step -= 5) {
    const candidate = mix(d.text, d.bg, step / 100);
    if (worst(candidate, all) >= READABLE) return candidate;
  }
  return d.text;
}

/** Turns a design into the CSS variables the app uses. */
export function variables(d: Design): Record<string, string> {
  return {
    "--bg": d.bg,
    "--surface": d.surface,
    "--text": d.text,
    "--muted": muted(d),
    "--line": mix(d.surface, d.text, 0.22),
    "--primary": d.primary,
    "--on-primary": blackOrWhite(d.primary),
    "--warning": nearest(isDark(d) ? "#ffb09b" : "#8f2716", grounds(d), READABLE) ?? d.text,
    "--player-empty": emptyPlayer(d),
    "--toy": d.body,
    "--toy-shell": d.shell,
    "--radius": `${d.radius}px`,
    "--size": `${d.size}px`,
    "--row": `${rowRem[d.density]}rem`,
    "color-scheme": isDark(d) ? "dark" : "light",
  };
}

/** Reads a design from outside the app. Returns null unless every value is one the app allows. */
export function parseDesign(value: unknown): Design | null {
  const d = (value ?? {}) as Record<keyof Design, unknown>;
  const within = (n: unknown, [least, most]: readonly [number, number]) => typeof n === "number" && n >= least && n <= most;
  const valid =
    [d.bg, d.surface, d.primary, d.text, d.body, d.shell].every(isHex) &&
    within(d.radius, limits.radius) && within(d.size, limits.size) &&
    typeof d.density === "string" && Object.hasOwn(rowRem, d.density) && typeof d.character === "boolean";
  if (!valid) return null;
  const { bg, surface, primary, text, radius, size, density, character, body, shell } = d as Design;
  return { bg, surface, primary, text, radius, size, density, character, body, shell };
}
