/* What the lists have already said about a title, a collection or a universe: where its logo
   and its backdrop are. Every list answer passes through here (lib/api.ts), so by the time a
   card is touched the address of its page's logo is known and the picture can be on its way
   before the page itself has been asked for (lib/warm.ts). Asked for on Dec 29 2026: "make logo
   and title art show immediately when getting into detail". */

export type Seed = { logo: string; art?: string };

const seeds = new Map<string, Seed>();

/** A card's logo address, as the page of the same title gives it (cards carry a smaller copy). */
function pageLogo(logo: string): string {
  return /[?&]t=cardlogo(?:&|$)/.test(logo)
    ? logo.replace(/([?&])t=cardlogo(?=&|$)/, "$1t=logo").replace(/([?&])w=640(?=&|$)/, "$1w=1400")
    : logo;
}

/** Remember every entry of an answer that says where its logo is. */
export function harvest(v: unknown, depth = 0): void {
  if (!v || typeof v !== "object" || depth > 6) return;
  if (Array.isArray(v)) { for (const x of v) harvest(x, depth + 1); return; }
  const o = v as Record<string, unknown>;
  const id = o.id;
  if ((typeof id === "string" || typeof id === "number") && typeof o.logo === "string" && o.logo) {
    if (seeds.size > 8000) seeds.clear();
    seeds.set(String(id), { logo: pageLogo(o.logo), art: typeof o.art === "string" && o.art ? o.art : undefined });
  }
  for (const k in o) {
    const x = o[k];
    if (x && typeof x === "object") harvest(x, depth + 1);
  }
}

export function seedOf(id: string): Seed | undefined {
  return seeds.get(id);
}
