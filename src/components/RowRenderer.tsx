import type { Row as RowT } from "../lib/api";
import Row from "./Row";
import ContinueRow from "./ContinueRow";
import CollectionRow from "./CollectionRow";
import { SectionHead, RankRow } from "./HomeSections";

// Renders a row according to its `style` hint (the Apple-TV rhythm): cinematic Continue
// Watching, numbered Top 10, landscape Collections, big posters, or the standard rail.
export default function RowRenderer({ row }: { row: RowT }) {
  if (!row.items?.length) return null;
  const style = row.style || (row.kind === "continue" ? "cine" : row.kind === "collections" ? "land" : "poster");
  if (style === "cine" || row.kind === "continue") return <ContinueRow row={row} />;
  if (style === "land" || row.kind === "collections") return <CollectionRow row={row} />;
  if (style === "top10") return (
    <section className="mb-11"><SectionHead title={row.title} /><RankRow items={row.items} /></section>
  );
  return <Row row={row} big={style === "big"} />;
}
