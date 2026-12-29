import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

// The libraries this viewer can open, with the names the owner gave them. The eight built-in
// libraries keep their own pages; one added in Settings opens at /library/<kind>.
// `empty` is only sent by a server that runs on its own library (no Plex): a built-in library
// with no folder yet, which the Libraries menu leaves out.
export type LibraryLink = { kind: string; name: string; type: "movie" | "show"; path: string; custom: boolean; empty?: boolean; videos?: boolean };

export function useLibraries(): LibraryLink[] {
  const q = useQuery({ queryKey: ["library-list"], queryFn: () => api.libraryList(), staleTime: 60_000 });
  return q.data?.items ?? [];
}

/** Which book libraries have a folder. Undefined on a Plex-backed server (both always listed). */
export function useBookLibraries(): { audiobooks: boolean; ebooks: boolean } | undefined {
  const q = useQuery({ queryKey: ["library-list"], queryFn: () => api.libraryList(), staleTime: 60_000 });
  return q.data?.books;
}
