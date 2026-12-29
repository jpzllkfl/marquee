import Rail from "./Rail";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import Img from "./Img";

/* Libraries as art. Each library is a cinematic tile with a fan of its own real
   posters behind a graded scrim — the artwork carries it, the chrome stays quiet. */

const LIBS = [
  { kind: "movies", to: "/movies", label: "Movies" },
  { kind: "shows", to: "/shows", label: "TV Shows" },
  { kind: "kids", to: "/kids", label: "Kids" },
  { kind: "comedy", to: "/comedy", label: "Comedy" },
  { kind: "documentaries", to: "/documentaries", label: "Documentaries" },
  { kind: "anime", to: "/anime", label: "Anime" },
];

function Tile({ lib }: { lib: { kind: string; to: string; label: string } }) {
  const { data } = useQuery({ queryKey: ["libshelf", lib.kind], queryFn: () => api.library(lib.kind, { sort: "random", size: 8 }), staleTime: 300_000 });
  const posters = (data?.items ?? []).filter((i) => i.poster).slice(0, 3);
  const total = data?.total ?? 0;
  const rot = [-7, 0, 7];
  const lefts = [26, 50, 74];
  return (
    <Link to={lib.to} className="group relative block w-[228px] shrink-0 sm:w-[256px]">
      <div className="relative aspect-[16/10] overflow-hidden rounded-2xl ring-1 ring-inset ring-white/[0.08]" style={{ background: "var(--color-ink-850)", boxShadow: "0 14px 34px rgba(0,0,0,0.5)" }}>
        <div className="absolute inset-0">
          {posters.map((p, idx) => (
            <Img key={p.id} src={p.poster!} alt="" loading="lazy"
              className="absolute top-1/2 h-[118%] w-auto rounded-[7px] object-cover transition-transform duration-[600ms] ease-out"
              style={{
                left: `${lefts[idx]}%`,
                transform: `translate(-50%,-50%) rotate(${rot[idx]}deg) translateY(${idx === 1 ? -6 : 4}px)`,
                boxShadow: "0 10px 26px rgba(0,0,0,0.55)",
                zIndex: idx === 1 ? 3 : 1,
                ["--tw-hover" as string]: "",
              }}
            />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to top, rgba(6,6,10,0.96) 6%, rgba(6,6,10,0.2) 44%, rgba(6,6,10,0.15) 100%)" }} />
        <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-3.5">
          <div>
            <div className="text-[15.5px] font-bold tracking-[-0.01em]">{lib.label}</div>
            <div className="text-[11.5px] font-semibold" style={{ color: "var(--color-fog-500)" }}>{total ? `${total.toLocaleString()} titles` : " "}</div>
          </div>
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full opacity-0 transition-opacity duration-300 group-hover:opacity-100" style={{ background: "rgba(255,255,255,0.14)" }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </div>
      </div>
    </Link>
  );
}

export default function LibraryShelf() {
  return (
    <section className="mb-9">
      <div className="mb-3.5 px-4 sm:px-8">
        <h2 className="font-display text-[16.5px] font-bold tracking-[-0.015em]" style={{ color: "var(--color-fog-100)" }}>Libraries</h2>
      </div>
      <Rail label="Libraries">
        {LIBS.map((l) => <Tile key={l.kind} lib={l} />)}
      </Rail>
    </section>
  );
}
