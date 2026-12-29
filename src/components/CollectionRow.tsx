import { Link } from "react-router-dom";
import type { Row as RowT } from "../lib/api";
import { sized, cardSized } from "../lib/img";
import SmartImg from "./SmartImg";
import { SectionHead } from "./HomeSections";
import Rail from "./Rail";
import { useLongPress } from "./ItemMenu";
import Img from "./Img";

// Landscape collection cards in a rail (the "land" row style) — art + logo/name, long-pressable.
function CollTile({ it }: { it: RowT["items"][number] }) {
  const lp = useLongPress({ type: "collection", id: it.id, title: it.title, poster: it.poster ?? it.art ?? null, count: it.count });
  const label = it.title.replace(/ Collection$/, "");
  return (
    <Link to={`/collection/${it.id}`} {...lp.handlers}
      onClick={(e) => { if (lp.fired()) { e.preventDefault(); lp.clearFired(); } }}
      className="group relative block w-[210px] shrink-0 sm:w-[246px]">
      <div className="card-elev relative aspect-[16/10] overflow-hidden rounded-2xl ring-1 ring-inset ring-white/[0.08]" style={{ background: "var(--color-ink-800)" }}>
        {it.art || it.poster ? (
          <SmartImg src={cardSized(it.art || it.poster || undefined)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06]" />
        ) : <div className="absolute inset-0" style={{ background: "radial-gradient(120% 100% at 30% 0%, rgba(139,108,255,0.28), var(--color-ink-900))" }} />}
        <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(4,4,8,0.92) 4%, rgba(4,4,8,0.2) 54%, transparent)" }} />
        <div className="absolute inset-x-0 bottom-0 p-3.5">
          {it.logo ? <Img src={sized(it.logo, 420)} alt={label} loading="lazy" decoding="async" className="mb-1.5 max-h-[40px] w-auto max-w-[76%] object-contain" style={{ filter: "drop-shadow(0 2px 10px rgba(0,0,0,0.85))" }} />
            : <div className="text-[15px] font-bold leading-tight" style={{ textShadow: "0 2px 8px rgba(0,0,0,0.7)" }}>{label}</div>}
          {it.count ? <div className="text-[11px] font-semibold" style={{ color: "rgba(255,255,255,0.6)" }}>{it.count} titles</div> : null}
        </div>
      </div>
    </Link>
  );
}

export default function CollectionRow({ row }: { row: RowT }) {
  if (!row.items.length) return null;
  return (
    <section className="group/row mb-11">
      <SectionHead title={row.title} />
      <Rail label={row.title}>
        {row.items.map((it) => <CollTile key={it.id} it={it} />)}
      </Rail>
    </section>
  );
}
