import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast, nearest, worst } from "./colour.ts";
import { parseDesign, presets, problems, READABLE, variables, VISIBLE, type Design } from "./design.ts";

const night = presets.night.design;

test("contrast matches the WCAG examples", () => {
  assert.equal(contrast("#000000", "#ffffff"), 21);
  assert.equal(contrast("#777777", "#ffffff").toFixed(2), "4.48");
});

test("every preset is readable, including its derived colours", () => {
  for (const { name, design } of Object.values(presets)) {
    assert.deepEqual(problems(design), [], name);
    const v = variables(design);
    const grounds = [v["--bg"]!, v["--surface"]!, v["--player-empty"]!];
    for (const key of ["--text", "--muted", "--warning"]) assert.ok(worst(v[key]!, grounds) >= READABLE, `${name} ${key}`);
    assert.ok(contrast(v["--on-primary"]!, v["--primary"]!) >= READABLE, name);
  }
});

test("a suggestion fixes the problem and stays close", () => {
  const design: Design = { ...night, text: "#2f5a4d", primary: "#17453a" };
  let fixed = design;
  for (const { fix } of problems(design)) fixed = { ...fixed, ...fix };
  assert.deepEqual(problems(design).map((p) => p.key), ["primary", "text"]);
  assert.deepEqual(problems(fixed), []);
  assert.ok(worst(fixed.primary, [night.bg, night.surface]) < VISIBLE + 0.4);
});

test("following suggestions always ends in a readable theme", () => {
  // A fixed sequence, so a failure can be repeated.
  let seed = 7;
  const colour = () => {
    seed = (seed * 48271) % 2147483647;
    return `#${(seed % 0x1000000).toString(16).padStart(6, "0")}`;
  };
  const starts: Design[] = [{ ...night, bg: "#101010", surface: "#f4f4f4" }, { ...presets.cocoa.design, bg: "#7a6a60" }];
  for (let i = 0; i < 500; i++) starts.push({ ...night, bg: colour(), surface: colour(), primary: colour(), text: colour() });
  for (const start of starts) {
    let design = start;
    for (let round = 0; round < 4; round++) design = { ...design, ...problems(design)[0]?.fix };
    assert.deepEqual(problems(design), [], JSON.stringify(start));
  }
});

test("nearest gives up when nothing works", () => {
  assert.equal(nearest("#808080", ["#000000", "#ffffff"], 7), null);
});

test("imported designs are checked and stripped of anything else", () => {
  assert.deepEqual(parseDesign({ ...night, extra: "url(https://example.com)" }), night);
  for (const bad of [{ bg: "red" }, { bg: "#12332b;x" }, { size: 40 }, { radius: "8" }, { density: "toString" }, { character: "yes" }]) {
    assert.equal(parseDesign({ ...night, ...bad }), null);
  }
  assert.equal(parseDesign(null), null);
});
