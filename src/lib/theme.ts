/* Runtime theming — per-profile accent color.
   The active profile's color re-themes the whole app via the brand CSS variables
   (which the design system reads for active nav, focus, buttons, highlights). */

function hexToRgb(h: string): [number, number, number] {
  const s = h.replace("#", "");
  const n = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)];
}
const mix = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);

function softer(hex: string): string {
  try {
    const [r, g, b] = hexToRgb(hex);
    return `rgb(${mix(r, 255, 0.4)}, ${mix(g, 255, 0.4)}, ${mix(b, 255, 0.4)})`;
  } catch {
    return hex;
  }
}

const DEFAULT_BRAND = "#8b6cff";

/** Apply a profile accent (hex). Pass null/undefined to reset to the default brand. */
export function applyAccent(hex?: string | null): void {
  const root = document.documentElement;
  const valid = typeof hex === "string" && /^#?[0-9a-fA-F]{3,6}$/.test(hex);
  const c = valid ? (hex!.startsWith("#") ? hex! : "#" + hex!) : DEFAULT_BRAND;
  const soft = softer(c);
  root.style.setProperty("--color-brand", c);
  root.style.setProperty("--color-brand-soft", soft);
  root.style.setProperty("--ai", `linear-gradient(135deg, ${c}, ${soft})`);
}
