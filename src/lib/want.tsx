import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

/* Whether a title you don't have yet is already on its way — read from Radarr/Sonarr and the
   request book by the server, so every card, title page and menu says the same thing, and it
   stays true after you leave the page (or asked from Jellyseerr, Studio or the arr apps). */
export type Want = "pend" | "req" | "have" | "dl";

export const WANT_LABEL: Record<Want, string> = {
  dl: "Downloading",
  req: "Requested",
  pend: "Waiting for approval",
  have: "Adding to library",
};
const WANT_SHORT: Record<Want, string> = { dl: "Downloading", req: "Requested", pend: "Pending", have: "Arriving" };
const WANT_TONE: Record<Want, { background: string; color: string }> = {
  dl: { background: "rgba(56,211,159,0.92)", color: "#04130d" },
  have: { background: "rgba(56,211,159,0.92)", color: "#04130d" },
  req: { background: "rgba(139,108,255,0.92)", color: "#fff" },
  pend: { background: "rgba(242,193,78,0.92)", color: "#1a1205" },
};

export function useWantMap(on = true) {
  return useQuery({ queryKey: ["want"], queryFn: api.want, staleTime: 30_000, refetchInterval: on ? 60_000 : false, enabled: on });
}

/** kind: "movie" | "show" | "tv". `on` false = this card is owned; don't ask. */
export function useWant(tmdb?: number | null, kind?: string | null, on = true): Want | undefined {
  const { data } = useWantMap(on && !!tmdb);
  if (!on || !tmdb || !data) return undefined;
  const m = kind === "show" || kind === "tv" ? data.tv : data.movie;
  return m?.[String(tmdb)];
}

/** Call after asking for something so every screen re-reads (the server forgets its copy too). */
export function useWantRefresh() {
  const qc = useQueryClient();
  return () => { qc.invalidateQueries({ queryKey: ["want"] }); setTimeout(() => qc.invalidateQueries({ queryKey: ["want"] }), 5000); };
}

export function WantBadge({ state, className = "" }: { state: Want; className?: string }) {
  return (
    <div className={"flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide backdrop-blur " + className} style={WANT_TONE[state]}>
      {state === "dl" ? (
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M12 4v11m-5-4 5 5 5-5M5 20h14" strokeLinecap="round" strokeLinejoin="round" /></svg>
      ) : state === "pend" ? null : (
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4"><path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      )}
      {WANT_SHORT[state]}
    </div>
  );
}
