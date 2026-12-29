import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

/* Does this server use Plex? true or false once the server has said, undefined until then.
   Owner screens use it to leave Plex wording and Plex-only controls off a server that runs
   on its own library. */
export function usePlex(): boolean | undefined {
  const { data } = useQuery({ queryKey: ["status"], queryFn: () => api.status(), staleTime: 60_000 });
  return data ? data.plex_set !== false : undefined;
}
