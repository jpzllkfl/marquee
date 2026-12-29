// External ratings, the way Plex shows them: RT tomato + popcorn, IMDb, TMDB, Metacritic.
import React from "react";

export type Rating = { source: string; icon: string; value: string };

function icon(key: string, s: number): React.ReactNode {
  switch (key) {
    case "rt-crit-fresh":
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" aria-hidden><path d="M16.5 8.6c6 0 9.5 4.7 9.5 10.6S22 30 16 30 6 25.4 6 19.2 9.5 8.6 16.5 8.6Z" fill="#FA320A" /><path d="M15 9.2c-1.4-2.7-4.1-3.5-6.4-2.5C9.7 9 12.2 9.9 15 9.2Zm2.3 0c1.2-2.8 4-3.7 6.3-2.6C22 9.2 19.6 10 17.3 9.2Z" fill="#5FB94B" /></svg>
      );
    case "rt-crit-rotten":
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" aria-hidden><path d="M16 3.5l2.4 5.2 5.4-2.2-1.4 5.7 5.3 2.1-4.6 3.2 2.9 5.4-5.8-1.3L16 28.5l-4.2-8.4-5.8 1.3 2.9-5.4L4.3 13l5.3-2.1L8.2 6.5l5.4 2.2z" fill="#00C853" /></svg>
      );
    case "rt-aud-fresh":
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" aria-hidden><circle cx="11" cy="9.5" r="3.2" fill="#F7C548" /><circle cx="16.5" cy="7" r="3.2" fill="#FBE3A1" /><circle cx="22" cy="10" r="3" fill="#F7C548" /><circle cx="14" cy="11.5" r="2.5" fill="#FBE3A1" /><path d="M8.5 12.5h15L21.5 28h-11z" fill="#E0243D" /><path d="M12.5 12.5l1 15.5M16.3 12.5v15.5M20 12.5l-1 15.5" stroke="#fff" strokeWidth="1.3" /></svg>
      );
    case "rt-aud-rotten":
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" aria-hidden><circle cx="11" cy="10" r="3" fill="#9fb0ad" /><circle cx="16.5" cy="8" r="3" fill="#c3cecc" /><circle cx="22" cy="10.5" r="2.8" fill="#9fb0ad" /><path d="M8.5 12.5h15L21.5 28h-11z" fill="#0d9b6c" /><path d="M12.5 12.5l1 15.5M16.3 12.5v15.5M20 12.5l-1 15.5" stroke="#eafaf3" strokeWidth="1.3" /></svg>
      );
    case "imdb":
      return <span className="rounded-[3px] font-extrabold tracking-[-0.03em]" style={{ background: "#F5C518", color: "#000", fontSize: s * 0.62, padding: `${s * 0.06}px ${s * 0.34}px` }}>IMDb</span>;
    case "tmdb":
      return <span className="rounded-[3px] font-extrabold tracking-[-0.02em]" style={{ background: "linear-gradient(90deg,#90cea1,#01b4e4)", color: "#032541", fontSize: s * 0.58, padding: `${s * 0.06}px ${s * 0.34}px` }}>TMDB</span>;
    case "metacritic":
      return <span className="grid place-items-center rounded-[4px] font-extrabold" style={{ background: "#00CE7A", color: "#000", width: s * 1.15, height: s * 1.15, fontSize: s * 0.6 }} aria-hidden>M</span>;
    default:
      return null;
  }
}

export function Ratings({ items, center = false, compact = false, limit }: { items?: Rating[]; center?: boolean; compact?: boolean; limit?: number }) {
  if (!items?.length) return null;
  const list = limit ? items.slice(0, limit) : items;
  const s = compact ? 14 : 17;
  const ts = compact ? 12 : 13.5;
  return (
    <div className={`flex flex-wrap items-center gap-y-1.5 ${center ? "justify-center" : ""} ${compact ? "gap-x-2.5" : "gap-x-3.5"}`}>
      {list.map((r) => {
        const ic = icon(r.icon, s);
        if (!ic) return null;
        return (
          <div key={r.icon} className="flex items-center gap-1.5">
            {ic}
            <span className="font-bold tabular-nums" style={{ fontSize: ts, color: "var(--color-fog-100)" }}>{r.value}</span>
          </div>
        );
      })}
    </div>
  );
}
