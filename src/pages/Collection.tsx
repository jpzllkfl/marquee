import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useThemeMusic } from "../lib/themeMusic";
import SetView from "../components/SetView";
import NotFound from "../components/NotFound";

export default function Collection() {
  const { id } = useParams();
  const { data, isLoading, isError } = useQuery({ queryKey: ["collection", id], queryFn: () => api.collection(id!), retry: 1 });
  useThemeMusic("collection", id);                              // from the first moment, not once the page has loaded
  if (isError) return <NotFound label="This collection couldn’t be loaded." />;
  if (isLoading || !data) {
    return <div className="late-in grid h-screen place-items-center"><div className="h-9 w-9 animate-spin rounded-full border-2 border-white/15 border-t-white/80" /></div>;
  }
  // fall back to the first title's backdrop when the collection has no art
  const art = data.art || data.items.find((i) => i.art)?.art || null;
  // Default: the poster IS the hero (it already carries the title — no logo/text stacked on it).
  // If you've set a Logo or a Hero background, switch to the clean background+logo treatment.
  const posterHero = !data.logo && !data.artMobile;
  return <SetView data={{ ...data, art }} eyebrow="Collection" ordered posterHero={posterHero} />;
}
