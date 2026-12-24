import { create } from "zustand";
import { api, type SavedTheme } from "../app/api";
import { parseDesign, presets, variables, type Design, type PresetId } from "./design";

/** What the current look started from: a preset, "system", or "saved:<id>". */
export type Base = PresetId | "system" | `saved:${number}`;

interface Look {
  base: Base;
  design: Design;
  saved: SavedTheme[];
}

const systemDark = matchMedia("(prefers-color-scheme: dark)");
export const useLook = create<Look>(() => ({ base: "night", design: presets.night.design, saved: [] }));
const { getState: get, setState: set } = useLook;

export function designOf(base: Base, saved: SavedTheme[]): Design {
  if (base === "system") return presets[systemDark.matches ? "night" : "morning"].design;
  if (base in presets) return presets[base as PresetId].design;
  return parseDesign(saved.find((t) => base === `saved:${t.id}`)?.design) ?? presets.night.design;
}

export const isEdited = ({ base, design, saved }: Look) => {
  const original = designOf(base, saved);
  return (Object.keys(design) as (keyof Design)[]).some((key) => design[key] !== original[key]);
};

function paint() {
  for (const [name, value] of Object.entries(variables(get().design))) document.documentElement.style.setProperty(name, value);
}

let saving: number | undefined;
function change(look: Partial<Look>) {
  set(look);
  paint();
  // Dragging in a colour picker changes the look many times a second.
  clearTimeout(saving);
  saving = window.setTimeout(() => void api.setTheme({ base: get().base, design: get().design }), 300);
}

export const looks = {
  choose: (base: Base) => change({ base, design: designOf(base, get().saved) }),
  edit: (part: Partial<Design>) => change({ design: { ...get().design, ...part } }),
  reset: () => looks.choose(get().base),

  async saveAs(name: string, design = get().design) {
    const { id, themes } = await api.themeSave(null, name, design);
    change({ saved: themes, base: `saved:${id}`, design });
  },
  async overwrite(theme: SavedTheme) {
    const { themes } = await api.themeSave(theme.id, theme.name, get().design);
    set({ saved: themes });
  },
  /** Deletes the saved theme but keeps the look on screen. */
  async remove(id: number) {
    change({ saved: await api.themeDelete(id), base: "night" });
  },
  export: (name: string) => api.themeExport(name, JSON.stringify({ name, design: get().design }, null, 2)),
  /** Returns false when the user cancels. Throws `bad_file` when the file is not a theme. */
  async import(): Promise<boolean> {
    const text = await api.themeImport();
    if (text === null) return false;
    let file: { name?: unknown; design?: unknown } | null = null;
    try {
      file = JSON.parse(text);
    } catch { /* Reported below, like any other file that is not a theme. */ }
    const design = parseDesign(file?.design);
    if (!design) throw { kind: "bad_file" };
    await looks.saveAs(typeof file?.name === "string" && file.name.trim() ? file.name.trim().slice(0, 60) : "ธีมที่นำเข้า", design);
    return true;
  },
};

export function startLook(setting: string | null, saved: SavedTheme[]) {
  const { base = "night", design } = (setting ? JSON.parse(setting) : {}) as { base?: Base; design?: unknown };
  set({ base, saved, design: parseDesign(design) ?? designOf(base, saved) });
  paint();
}

systemDark.addEventListener("change", () => {
  const { base, design } = get();
  const before = presets[systemDark.matches ? "morning" : "night"].design;
  // Leaves the user's own changes alone.
  if (base === "system" && JSON.stringify(design) === JSON.stringify(before)) looks.choose("system");
});
