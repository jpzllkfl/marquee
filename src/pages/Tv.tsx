import TvLibrary from "./TvLibrary";

// MEGAPLEX · TV home. The 10-foot room now renders the exact same styled rows the
// phone/iPad do — Continue Watching, Trending Top-10, big seasonal posters,
// Collections, curated rails — via the shared shelf in home mode.
// (useDominantColor lives in ./tvkit; re-exported here for the other TV pages.)
export { useDominantColor } from "./tvkit";

export default function Tv() {
  return <TvLibrary home />;
}
