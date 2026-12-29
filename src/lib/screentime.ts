// Screen time for child profiles (server/screentime.py): the types, the calls, and how the
// numbers are worded. Kept out of api.ts so nothing shared had to change.

export type ScreenTimeSettings = {
  limit_weekday_min: number;   // 0 = no limit
  limit_weekend_min: number;
  bedtime: string;             // "HH:MM" local, "" = none
  wake: string;
};

export type ScreenTimeStatus = {
  limited: boolean;            // false = this profile has no rules; nothing else is set
  allowed: boolean;
  reason: "limit" | "bedtime" | null;
  used_min?: number;
  used_sec?: number;
  limit_min?: number;          // today's allowance including extra time; 0 = no limit
  base_limit_min?: number;
  extra_min?: number;
  remaining_sec?: number | null;
  remaining_min?: number | null;
  ends?: "limit" | "bedtime" | null;   // which rule runs out first
  bedtime_at?: string | null;
  wake_at?: string | null;
  bedtime_waived?: boolean;
  weekend?: boolean;
  hard_at?: number | null;     // the server stops serving a stream already playing here (epoch s)
  grants?: number[];
};

export type ScreenTimeChild = {
  id: string; name: string; color: string; kid: boolean;
  settings: ScreenTimeSettings; status: ScreenTimeStatus;
};

export type GrantAnswer = {
  ok: boolean;
  verified?: boolean;
  error?: "wrong_pin" | "locked" | string;
  retry_in?: number;
  screentime?: ScreenTimeStatus;
};

const post = <T,>(path: string, body: unknown, keepalive = false) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive })
    .then((r) => r.json() as Promise<T>);

export const screenTimeApi = {
  status: () =>
    fetch("/api/screentime", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? (r.json() as Promise<ScreenTimeStatus>) : { limited: false, allowed: true, reason: null } as ScreenTimeStatus)),
  beat: (id: string, state: "playing" | "paused" | "stopped", keepalive = false) =>
    post<{ ok: boolean; screentime: ScreenTimeStatus | null }>("/api/screentime/beat", { id, state }, keepalive),
  children: () =>
    fetch("/api/studio/screentime", { headers: { Accept: "application/json" } }).then((r) => {
      if (!r.ok) throw new Error(`/api/studio/screentime -> ${r.status}`);
      return r.json() as Promise<{ children: ScreenTimeChild[]; grants: number[] }>;
    }),
  set: (id: string, s: Partial<ScreenTimeSettings>) =>
    post<{ ok: boolean; error?: string; settings?: ScreenTimeSettings; status?: ScreenTimeStatus }>("/api/studio/screentime/set", { id, ...s }),
  // On a child's own screen `pin` is a grown-up's PIN (never kept anywhere but the open pad).
  // From an adult profile `id` names the child and no PIN is needed.
  grant: (g: { id?: string; pin?: string; minutes?: number; tonight?: boolean }) => post<GrantAnswer>("/api/screentime/grant", g),
};

// "20:30" -> "8:30 PM"; withHalf=false -> "8:30"
export function clockLabel(hhmm?: string | null, ampm = true): string {
  if (!hhmm || !/^\d\d:\d\d$/.test(hhmm)) return "";
  const h = Number(hhmm.slice(0, 2)), m = hhmm.slice(3);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m}${ampm ? (h < 12 ? " AM" : " PM") : ""}`;
}

// 90 -> "1 h 30 min", 60 -> "1 hour", 45 -> "45 min"
export function minutesLabel(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  if (!r) return h === 1 ? "1 hour" : `${h} hours`;
  return `${h} h ${r} min`;
}

export function grantLabel(min: number): string {
  return min === 60 ? "1 more hour" : `${min} more minutes`;
}
