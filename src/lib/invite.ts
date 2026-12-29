import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { LinkAddress, Share } from "./api";

// An invite link is only as good as the address in it. The server says which address to build
// links on and how far it reaches (see link_address in server/app.py): the outside address
// from Settings > Network, or the home-network address, or nothing at all when the owner is
// looking at Marquee through an address that only works on the server itself (localhost).

export function inviteLink(a: LinkAddress | undefined, s: Pick<Share, "url">): string {
  if (!a) return typeof location !== "undefined" ? location.origin + s.url : s.url;   // an older server
  return a.url ? a.url + s.url : "";
}

/** What to tell the owner about the link, or null when it works from anywhere. */
export function reachNote(a: LinkAddress | undefined): { tone: "warn" | "bad"; text: string } | null {
  if (!a || a.reach === "anywhere") return null;
  if (a.reach === "home") {
    return { tone: "warn", text: "These links only work on your home network. For people elsewhere, add an outside address in Settings › Network." };
  }
  return {
    tone: "bad",
    text: "There is no address to share yet. You opened Marquee at an address that only works on this computer. Open it by its home-network address, or add an outside address in Settings › Network.",
  };
}

/** The same, for the link to a watch-together room (the room code works either way). */
export function roomReachNote(a: LinkAddress | undefined): { tone: "warn" | "bad"; text: string } | null {
  if (!a || a.reach === "anywhere") return null;
  if (a.reach === "home") {
    return { tone: "warn", text: "This link only works on your home network. For people elsewhere, add an outside address in Settings › Network." };
  }
  return {
    tone: "bad",
    text: "There is no link to share yet. You opened Marquee at an address that only works on this computer. Open it by its home-network address, or add an outside address in Settings › Network. The room code still works.",
  };
}

/** The libraries a person can be limited to: the ones that hold something, by the owner's names. */
export function useShareableLibraries(selected: string[] = []): { kind: string; label: string }[] {
  const q = useQuery({ queryKey: ["libraries"], queryFn: () => api.libraries(), staleTime: 60_000 });
  const all = q.data?.libraries ?? [];
  const used = all.filter((l) => l.titles > 0 || l.folders.length > 0 || !!l.plex || selected.includes(l.kind));
  return (used.length ? used : all).map((l) => ({ kind: l.kind, label: l.name }));
}
