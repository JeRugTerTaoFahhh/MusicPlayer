export type Rgb = [number, number, number];

export const isHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const hex = (parts: number[]) => `#${parts.map((p) => Math.round(p).toString(16).padStart(2, "0")).join("")}`;

/** Moves `from` towards `to`; 0 keeps it and 1 replaces it. */
export function mix(from: string, to: string, amount: number): string {
  const [a, b] = [rgb(from), rgb(to)];
  return hex(a.map((part, i) => part + (b[i]! - part) * amount));
}

/** WCAG 2 relative luminance. */
export function luminance(colour: string): number {
  const [r, g, b] = rgb(colour).map((part) => {
    const c = part / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** The lowest contrast of `colour` against any of `grounds`. */
export const worst = (colour: string, grounds: string[]) => Math.min(...grounds.map((g) => contrast(colour, g)));

/** The colour nearest to `colour` that reaches `least` on every ground, or null if none does. */
export function nearest(colour: string, grounds: string[], least: number): string | null {
  for (let step = 0; step <= 50; step++) {
    for (const end of ["#000000", "#ffffff"]) {
      const candidate = mix(colour, end, step / 50);
      if (worst(candidate, grounds) >= least) return candidate;
    }
  }
  return null;
}

export const blackOrWhite = (ground: string) => (contrast("#000000", ground) > contrast("#ffffff", ground) ? "#000000" : "#ffffff");
