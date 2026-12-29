import type { Row as RowT } from "../lib/api";
import PosterCard from "./PosterCard";
import { SectionHead, rowLink } from "./HomeSections";
import Rail from "./Rail";

export default function Row({ row, big }: { row: RowT; big?: boolean }) {
  if (!row.items.length) return null;

  return (
    <section className="group/row mb-10">
      <SectionHead title={row.title} accent={row.accent} to={rowLink(row)} />
      <Rail gap="gap-3" label={row.title}>
        {row.items.map((it) => (
          <PosterCard key={it.id} item={it} big={big} />
        ))}
      </Rail>
    </section>
  );
}
