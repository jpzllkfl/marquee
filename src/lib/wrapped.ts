// Marquee Wrapped — the data layer. Kept in its own file (not lib/api.ts) so the feature is
// self-contained. Every optional field is optional for a reason: the server leaves a card OUT
// when there is too little behind it, and the screens simply show one card fewer.

export type WTitle = {
  title: string;
  kind: "movie" | "show";
  id: string | null;        // opens /title/:id — null when the title has left the library
  year: number | null;
  poster: string | null;
  art: string | null;
  plays?: number;
  hours?: number;
  episodes?: number;
};

export type WTotals = {
  seconds: number;
  hours: number;
  measuredHours: number;
  measuredPct: number;      // how much of the time Marquee actually timed
  about: boolean;           // true when most of it is an estimate from runtimes
  plays: number;
  filmPlays: number;
  episodePlays: number;
  films: number;            // DIFFERENT films — not film plays
  shows: number;            // DIFFERENT shows
  days: number;
  overlapHours: number;
  sharedLogin: boolean;     // the login was often on two screens at once
};

export type WBar = { name: string; hours: number; plays: number };

export type Wrapped = {
  year: number;
  name: string;
  empty: boolean;
  enough: boolean;
  need: { plays: number; days: number };
  totals?: WTotals;
  coverage?: { from: string; to: string; fromLabel: string; toLabel: string; partial: boolean; recordStartLabel: string | null; inProgress: boolean };
  lead?: WTitle;
  topFilms?: WTitle[];
  topShows?: WTitle[];
  topGenres?: { name: string; hours: number; pct: number }[];
  binge?: WTitle & { episodes: number; hours: number; date: string; dateLabel: string; weekday: string };
  streak?: { days: number; from: string; to: string; fromLabel: string; toLabel: string };
  months?: WBar[];
  busiestMonth?: { month: number; name: string; hours: number; plays: number };
  weekdays?: WBar[];
  hours?: number[];
  busiestDay?: { name: string; hours: number; plays: number };
  busiestHour?: { hour: number; label: string; plays: number };
  first?: WTitle & { episode: string | null; date: string; dateLabel: string; onRecord: boolean };
  newFavourite?: WTitle & { since: string; sinceLabel: string; rule: string };
  rewatch?: WTitle & { times?: number; repeats: number; topEpisode?: string | null; topEpisodeTimes?: number | null };
  persona?: { id: string; name: string; value: number | null; threshold: number | null; rule: string; line: string };
};

export type WPerson = { name: string; hours: number; plays: number; days: number; pct: number; enough: boolean };

export type WHousehold = {
  year: number;
  people: WPerson[];
  totals?: { hours: number; plays: number; people: number; about: boolean };
  top?: WPerson;
  mostShared?: WTitle & { people: number; names: string[] };
  lead?: WTitle & { people: number };
};

export type WYears = { years: { year: number; plays: number; days: number; enough: boolean }[]; ready: number | null };

async function get<T>(path: string): Promise<T> {
  const r = await fetch(path, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json() as Promise<T>;
}

export const wrappedApi = {
  mine: (year?: number) => get<Wrapped>(`/api/wrapped${year ? `?year=${year}` : ""}`),
  years: () => get<WYears>("/api/wrapped/years"),
  /** Owner only: the household, and (with `user`) that person's Wrapped. */
  studio: (year?: number, user?: string) => {
    const p = new URLSearchParams();
    if (year) p.set("year", String(year));
    if (user) p.set("user", user);
    const s = p.toString();
    return get<{ household: WHousehold; person?: Wrapped }>(`/api/studio/wrapped${s ? `?${s}` : ""}`);
  },
};

/** Drops a trailing " (2012)" disambiguator; the year is shown on its own. */
export const wTitle = (t?: string | null) => (t || "").replace(/\s+\((19|20)\d{2}\)$/, "");

export const wNum = (n: number) => Math.round(n).toLocaleString();

/** "about 639 hours" / "12 hours" — the word "about" only when the time is mostly estimated. */
export function hoursPhrase(t: WTotals): string {
  const h = t.hours >= 10 ? wNum(t.hours) : String(t.hours);
  return `${t.about ? "about " : ""}${h} ${t.hours === 1 ? "hour" : "hours"}`;
}

/** The plain-text version of the summary card, for sharing where an image can't go. */
export function shareText(w: Wrapped): string {
  const t = w.totals;
  const lines = [`${w.name ? w.name + "'s" : "My"} ${w.year} Marquee Wrapped`];
  if (t) {
    lines.push(`${hoursPhrase(t)} watched: ${wNum(t.films)} ${t.films === 1 ? "film" : "films"}, ${wNum(t.shows)} ${t.shows === 1 ? "show" : "shows"}`);
  }
  if (w.topShows?.[0]) lines.push(`Top show: ${wTitle(w.topShows[0].title)}`);
  if (w.topFilms?.[0]) lines.push(`Top film: ${wTitle(w.topFilms[0].title)}`);
  if (w.topGenres?.[0]) lines.push(`Top genre: ${w.topGenres[0].name}`);
  if (w.streak) lines.push(`Longest streak: ${w.streak.days} days in a row`);
  if (w.persona) lines.push(`Watching style: ${w.persona.name}`);
  return lines.join("\n");
}
