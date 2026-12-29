import { useParams } from "react-router-dom";
import Library from "./Library";
import NotFound from "../components/NotFound";
import { useLibraries } from "../lib/libraries";

// A library the owner added in Settings → Libraries. Same page as the built-in ones.
export default function CustomLibrary() {
  const { kind = "" } = useParams();
  const libs = useLibraries();
  const lib = libs.find((l) => l.kind === kind);
  if (libs.length && !lib) return <NotFound label="That library does not exist." />;
  return <Library key={kind} kind={kind} title={lib?.name || ""} />;
}
