import { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useThemeMusic } from "../lib/themeMusic";
import SetView from "../components/SetView";
import NotFound from "../components/NotFound";

export default function Universe() {
  const { id } = useParams();
  const [order, setOrder] = useState<"release" | "chrono">("release");
  const { data, isLoading, isError } = useQuery({ queryKey: ["universe", id, order], queryFn: () => api.universe(id!, order), placeholderData: keepPreviousData, retry: 1 });
  useThemeMusic("universe", id);                                // from the first moment, not once the page has loaded
  if (isError && !data) return <NotFound label="This universe couldn’t be loaded." />;
  if (isLoading || !data) {
    return <div className="late-in grid h-screen place-items-center"><div className="h-9 w-9 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
  }
  if (data.mode === "episodes") {
    const eps = data.episodes ?? [];
    const art = data.art || eps.find((e) => e.art)?.art || null;
    return <SetView data={{ ...data, items: eps, art }} eyebrow="Universe" ordered episodeMode order={order} onOrder={data.hasChrono ? setOrder : undefined} />;
  }
  const art = data.art || data.items.find((i) => i.art)?.art || null;
  return <SetView data={{ ...data, art }} eyebrow="Universe" ordered />;
}
