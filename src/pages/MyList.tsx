import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Item } from "../lib/api";
import PosterCard from "../components/PosterCard";

/* My List — everything you've saved, in one place: Watchlist, Favorites, and each list you've
   made. Before this page the Watchlist only existed as a row on Home, and Favorites as another. */

type Tab = { id: string; label: string; items: Item[]; empty: string };

export default function MyList() {
  const { data, isLoading } = useQuery({ queryKey: ["mylist"], queryFn: api.myList, staleTime: 15_000 });
  const [tab, setTab] = useState("watchlist");

  const tabs: Tab[] = [
    { id: "watchlist", label: "Watchlist", items: data?.watchlist ?? [], empty: "Nothing saved yet. Tap “My List” on any title to keep it here for later." },
    { id: "favorites", label: "Favorites", items: data?.favorites ?? [], empty: "No favorites yet. Tap the heart on a title you love." },
    ...(data?.lists ?? []).map((l) => ({ id: "list-" + l.id, label: l.name, items: l.items, empty: "This list is empty. Long-press any title and choose “Add to list”." })),
  ];
  const cur = tabs.find((t) => t.id === tab) || tabs[0];

  return (
    <div className="min-h-screen px-4 pb-[calc(env(safe-area-inset-bottom)+7rem)] pt-[calc(env(safe-area-inset-top)+5.5rem)] sm:px-8">
      <div className="page-wide">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">My List</h1>
        <p className="mt-1.5 text-[14px]" style={{ color: "var(--color-fog-500)" }}>Your watchlist, your favorites and the lists you’ve made.</p>

        <div className="rail -mx-4 mt-6 flex gap-2 overflow-x-auto px-4 sm:-mx-8 sm:px-8" role="tablist" aria-label="My List sections">
          {tabs.map((t) => {
            const on = t.id === cur.id;
            return (
              <button key={t.id} role="tab" aria-selected={on} onClick={() => setTab(t.id)}
                className="shrink-0 rounded-full px-4 py-2 text-[13.5px] font-bold transition active:scale-[0.97]"
                style={on ? { background: "#fff", color: "#000" } : { background: "rgba(255,255,255,0.07)", color: "var(--color-fog-100)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.08)" }}>
                {t.label}{t.items.length ? <span className="ml-1.5 tabular-nums opacity-60">{t.items.length}</span> : null}
              </button>
            );
          })}
        </div>

        <div className="mt-7">
          {isLoading ? (
            <div className="poster-grid">{Array.from({ length: 12 }).map((_, i) => <div key={i} className="skeleton aspect-[2/3] w-full rounded-2xl" />)}</div>
          ) : cur.items.length ? (
            <div className="poster-grid">{cur.items.map((it) => <PosterCard key={it.id} item={it} grid />)}</div>
          ) : (
            <div className="grid place-items-center rounded-2xl px-6 py-20 text-center" style={{ background: "rgba(255,255,255,0.03)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.06)" }}>
              <p className="max-w-sm text-[15px] font-semibold" style={{ color: "var(--color-fog-300)" }}>{cur.empty}</p>
              <Link to="/discover" className="mt-5 rounded-full bg-white px-5 py-2.5 text-[14px] font-bold text-black transition active:scale-[0.98]">Find something to watch</Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
