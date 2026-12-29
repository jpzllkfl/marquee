import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Dropdown from "./Dropdown";
import { screenTimeApi, clockLabel, minutesLabel } from "../lib/screentime";
import type { ScreenTimeSettings as Rules } from "../lib/screentime";

// The "Screen time" part of editing a child's profile: how long on school days and at
// weekends, bedtime and wake time, and what today looks like so far. Each choice saves by
// itself (its own route), so it does not wait for the profile's Save button.

const LIMITS = [
  { id: "0", label: "No limit" }, { id: "30", label: "30 min" }, { id: "60", label: "1 hour" },
  { id: "90", label: "1½ hours" }, { id: "120", label: "2 hours" }, { id: "180", label: "3 hours" }, { id: "240", label: "4 hours" },
];
const times = (fromMin: number, toMin: number) => {
  const out: { id: string; label: string }[] = [];
  for (let m = fromMin; m <= toMin; m += 15) {
    const id = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    out.push({ id, label: clockLabel(id) });
  }
  return out;
};
const BEDTIMES = [{ id: "", label: "No bedtime" }, ...times(18 * 60, 23 * 60 + 45)];
const WAKES = times(5 * 60, 10 * 60);
const withValue = (opts: { id: string; label: string }[], v: string, label: (v: string) => string) =>
  opts.some((o) => o.id === v) ? opts : [...opts, { id: v, label: label(v) }];

type P = { id: string; name: string; screentime?: Partial<Rules> };

export default function ScreenTimeSettings({ profile }: { profile: P }) {
  const qc = useQueryClient();
  const [rules, setRules] = useState<Rules>({
    limit_weekday_min: profile.screentime?.limit_weekday_min || 0,
    limit_weekend_min: profile.screentime?.limit_weekend_min || 0,
    bedtime: profile.screentime?.bedtime || "",
    wake: profile.screentime?.wake || "",
  });
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const today = useQuery({ queryKey: ["studio-screentime"], queryFn: screenTimeApi.children, refetchInterval: 30_000, retry: false });
  const st = today.data?.children.find((c) => c.id === profile.id)?.status;

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 2500);
    return () => window.clearTimeout(t);
  }, [note]);

  const save = async (patch: Partial<Rules>) => {
    const next = { ...rules, ...patch };
    if (next.bedtime && !next.wake) next.wake = "07:00";
    setRules(next);
    const r = await screenTimeApi.set(profile.id, next).catch(() => null);
    if (r?.ok && r.settings) {
      setRules(r.settings);
      setNote({ text: "Saved" });
      qc.invalidateQueries({ queryKey: ["studio-screentime"] });
      qc.invalidateQueries({ queryKey: ["profiles"] });
    } else {
      setRules(rules);
      setNote({ text: r?.error || "Couldn't save that", bad: true });
    }
  };

  const used = st?.used_min || 0;
  const limit = st?.limit_min || 0;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const over = !!st && st.limited && st.reason === "limit";
  const line = !st ? ""
    : limit ? `${minutesLabel(used)} of ${minutesLabel(limit)}${st.extra_min ? ` (with ${minutesLabel(st.extra_min)} extra)` : ""}`
    : `${minutesLabel(used)} watched · no limit ${st.weekend ? "at weekends" : "on weekdays"}`;
  const any = rules.limit_weekday_min || rules.limit_weekend_min || rules.bedtime;

  return (
    <div className="rounded-2xl p-4" style={{ background: "rgba(255,255,255,0.035)", border: "1px solid rgba(255,255,255,0.07)" }}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[14px] font-semibold">Screen time</div>
          <div className="mt-0.5 text-[12.5px]" style={{ color: "var(--color-fog-500)" }}>How long {profile.name} can watch each day, and when the screen goes to sleep.</div>
        </div>
        <span className="text-[12px] font-bold transition-opacity" aria-live="polite" style={{ opacity: note ? 1 : 0, color: note?.bad ? "#ff8b96" : "#38d39f" }}>{note?.text || "Saved"}</span>
      </div>

      <div className="mt-3.5 flex flex-wrap gap-2">
        <Dropdown label="Weekdays" value={String(rules.limit_weekday_min)} onSelect={(v) => save({ limit_weekday_min: Number(v) })}
          options={withValue(LIMITS, String(rules.limit_weekday_min), (v) => minutesLabel(Number(v)))} />
        <Dropdown label="Weekends" value={String(rules.limit_weekend_min)} onSelect={(v) => save({ limit_weekend_min: Number(v) })}
          options={withValue(LIMITS, String(rules.limit_weekend_min), (v) => minutesLabel(Number(v)))} />
        <Dropdown label="Bedtime" value={rules.bedtime} onSelect={(v) => save({ bedtime: v })}
          options={withValue(BEDTIMES, rules.bedtime, (v) => clockLabel(v))} />
        {rules.bedtime ? (
          <Dropdown label="Wake" value={rules.wake || "07:00"} onSelect={(v) => save({ wake: v })}
            options={withValue(WAKES, rules.wake || "07:00", (v) => clockLabel(v))} />
        ) : null}
      </div>

      {st ? (
        <div className="mt-4">
          <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
            <span className="font-semibold" style={{ color: "var(--color-fog-300)" }}>Today</span>
            <span style={{ color: over ? "#f2c14e" : "var(--color-fog-500)" }}>{line}{over ? " · time's up" : ""}{st.limited && st.reason === "bedtime" ? " · bedtime now" : ""}</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.09)" }}
            role="progressbar" aria-valuemin={0} aria-valuemax={limit || undefined} aria-valuenow={limit ? used : undefined} aria-label={`Today: ${line}`}>
            <div className="h-full rounded-full transition-all" style={{ width: `${limit ? pct : 0}%`, background: over ? "#f2c14e" : "var(--color-brand)" }} />
          </div>
        </div>
      ) : null}
      {!any ? (
        <div className="mt-3 text-[11.5px]" style={{ color: "var(--color-fog-700,#6a6a80)" }}>No rules yet — {profile.name} can watch any time, for as long as they like.</div>
      ) : (
        <div className="mt-3 text-[11.5px]" style={{ color: "var(--color-fog-700,#6a6a80)" }}>A grown-up's profile PIN gives extra time from the child's screen. Lock your own profile with a PIN so it can't simply be switched to.</div>
      )}
    </div>
  );
}
