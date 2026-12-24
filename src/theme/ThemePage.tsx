import { useState, type FormEvent } from "react";
import { explain } from "../app/api";
import { Button, Slider, TextField } from "../ui/controls";
import { isHex } from "./colour";
import { limits, presets, problems, type ColourKey, type Density, type Design } from "./design";
import { designOf, isEdited, looks, useLook, type Base } from "./look";

const colours: [ColourKey, string][] = [["bg", "พื้นหลัง"], ["surface", "พื้นผิว"], ["primary", "สีหลัก"], ["text", "ข้อความ"]];
const snailColours: [ColourKey, string][] = [["body", "ตัว"], ["shell", "กระดอง"]];
const densities: [Density, string][] = [["compact", "แน่น"], ["regular", "พอดี"], ["roomy", "โปร่ง"]];

/** A tiny page in the theme's own colours. */
function Sample({ design }: { design: Design }) {
  return (
    <svg viewBox="0 0 64 40" className="h-10 w-16 shrink-0" aria-hidden="true">
      <rect x="0.5" y="0.5" width="63" height="39" rx={design.radius / 2.5} fill={design.bg} stroke={design.text} strokeOpacity="0.35" />
      <rect x="6" y="7" width="30" height="26" rx={design.radius / 4} fill={design.surface} />
      <path d="M11 14h20M11 20h13" stroke={design.text} strokeWidth="3" />
      <circle cx="13" cy="28" r="2.5" fill={design.primary} />
      <path d="M41 33q0-3 3-3h9V20q0-3 3-3t3 3v9q0 4-4 4z" fill={design.body} />
      <circle cx="48" cy="24" r="7" fill={design.shell} />
    </svg>
  );
}

function Choices() {
  const { base, saved } = useLook();
  const choices: [Base, string][] = [
    ...Object.entries(presets).map(([id, { name }]) => [id, name] as [Base, string]),
    ["system", "สวน ตาม Windows"],
    ...saved.map((t) => [`saved:${t.id}`, t.name] as [Base, string]),
  ];
  return (
    <fieldset>
      <legend className="sr-only">เลือกธีม</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2">
        {choices.map(([id, name]) => (
          <label key={id} className="flex cursor-pointer items-center gap-3 rounded-ui p-2 hover:bg-text/6 has-checked:bg-primary/18 has-checked:font-semibold has-focus-visible:outline-3 has-focus-visible:outline-primary">
            <input type="radio" name="theme" className="sr-only" checked={base === id} onChange={() => looks.choose(id)} />
            <Sample design={designOf(id, saved)} />
            <span className="min-w-0 truncate" title={name}>{name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Colour({ name, label }: { name: ColourKey; label: string }) {
  const value = useLook((s) => s.design[name]);
  const [typed, setTyped] = useState<string | null>(null);
  const change = (text: string) => {
    setTyped(text);
    if (isHex(text)) looks.edit({ [name]: text.toLowerCase() });
  };
  return (
    <div className="flex items-center gap-2">
      <input type="color" aria-label={`เลือกสี${label}`} value={value} onChange={(e) => change(e.currentTarget.value)} className="size-10 shrink-0 cursor-pointer rounded-ui border border-muted" />
      <label className="flex min-w-0 flex-1 items-center gap-3">
        <span className="w-20 shrink-0">{label}</span>
        <input
          value={typed ?? value} maxLength={7} spellCheck={false} aria-invalid={typed !== null && !isHex(typed)}
          onChange={(e) => change(e.currentTarget.value)} onBlur={() => setTyped(null)}
          className="h-10 w-full max-w-28 rounded-ui border border-muted bg-bg px-3 tabular-nums"
        />
      </label>
    </div>
  );
}

function Warnings() {
  const design = useLook((s) => s.design);
  return (
    <div role="status" className="grid gap-2">
      {problems(design).map(({ key, message, fix }) => (
        <div key={key} className="flex flex-wrap items-center gap-3 rounded-ui bg-warning-ground px-4 py-2 text-warning-text">
          <p className="flex-1 basis-56">{message}</p>
          <button type="button" onClick={() => looks.edit(fix)} className="flex min-h-10 items-center gap-2 rounded-ui border border-current px-3 font-semibold">
            <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true"><circle cx="10" cy="10" r="9" fill={String(fix[key])} stroke="currentColor" /></svg>
            ใช้ {fix[key]}
          </button>
        </div>
      ))}
    </div>
  );
}

function Shape() {
  const { radius, size, density } = useLook((s) => s.design);
  return (
    <section className="grid gap-3">
      <h2>รูปทรงและขนาด</h2>
      <Slider label="ความมนของมุม" unit="px" min={limits.radius[0]} max={limits.radius[1]} value={radius} onChange={(value) => looks.edit({ radius: value })} />
      <Slider label="ขนาดตัวอักษร" unit="px" min={limits.size[0]} max={limits.size[1]} value={size} onChange={(value) => looks.edit({ size: value })} />
      <fieldset className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <legend className="float-left w-36">รายการเพลง</legend>
        {densities.map(([value, label]) => (
          <label key={value} className="flex cursor-pointer items-center gap-2">
            <input type="radio" name="density" checked={density === value} onChange={() => looks.edit({ density: value })} />
            {label}
          </label>
        ))}
      </fieldset>
    </section>
  );
}

function Saving() {
  const look = useLook();
  const { base, saved } = look;
  const theme = saved.find((t) => base === `saved:${t.id}`);
  const edited = isEdited(look);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState("");
  const run = async (action: () => Promise<string>) => {
    try {
      setMessage(await action());
    } catch (error) {
      setMessage(explain(error));
    }
  };
  const saveAs = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await looks.saveAs(name.trim());
      setName("");
      return "บันทึกธีมแล้ว";
    });
  };
  const current = theme?.name ?? (base in presets ? presets[base as keyof typeof presets].name : "ธีมของฉัน");
  return (
    <section className="grid gap-3">
      <h2>บันทึกและแบ่งปัน</h2>
      <form onSubmit={saveAs} className="flex items-end gap-3">
        <TextField label="บันทึกเป็นธีมใหม่ชื่อ" className="min-w-0 max-w-72 flex-1" value={name} maxLength={60} onChange={(e) => setName(e.currentTarget.value)} />
        <Button type="submit" primary disabled={!name.trim()}>บันทึก</Button>
      </form>
      <div className="flex flex-wrap gap-3">
        {theme && edited && <Button onClick={() => run(async () => { await looks.overwrite(theme); return `บันทึกทับ "${theme.name}" แล้ว`; })}>บันทึกทับ "{theme.name}"</Button>}
        {edited && <Button onClick={() => { looks.reset(); setMessage(""); }}>คืนค่าเดิม</Button>}
        {theme && (
          <Button onBlur={() => setDeleting(false)} onClick={() => (deleting ? run(async () => { await looks.remove(theme.id); return `ลบ "${theme.name}" แล้ว สีที่ใช้อยู่ยังเหมือนเดิม`; }) : setDeleting(true))}>
            {deleting ? "ยืนยันลบ" : "ลบธีมนี้"}
          </Button>
        )}
        <Button onClick={() => run(async () => ((await looks.export(current)) ? "ส่งออกแล้ว" : ""))}>ส่งออก JSON</Button>
        <Button onClick={() => run(async () => ((await looks.import()) ? "นำเข้าธีมแล้ว" : ""))}>นำเข้า JSON</Button>
      </div>
      <p role="status">{message}</p>
    </section>
  );
}

export function ThemePage() {
  const character = useLook((s) => s.design.character);
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-8">
      <div className="grid max-w-[62ch] gap-8">
        <h1>ธีม</h1>
        <Choices />
        <section className="grid gap-3">
          <h2>สี</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
            {colours.map(([key, label]) => <Colour key={key} name={key} label={label} />)}
          </div>
          <Warnings />
        </section>
        <Shape />
        <section className="grid gap-3">
          <h2>หอยทาก</h2>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={character} onChange={(e) => looks.edit({ character: e.currentTarget.checked })} />
            แสดงหอยทาก
          </label>
          {character && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
              {snailColours.map(([key, label]) => <Colour key={key} name={key} label={label} />)}
            </div>
          )}
        </section>
        <Saving />
      </div>
    </section>
  );
}
