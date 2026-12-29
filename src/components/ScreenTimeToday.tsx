import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Dropdown from "./Dropdown";
import { screenTimeApi, clockLabel, minutesLabel, grantLabel } from "../lib/screentime";
import type { ScreenTimeChild } from "../lib/screentime";

// Studio: each child's screen time today — how much of the allowance is used, whether the
// screen is locked, and a way to hand out extra time without walking over with a PIN.
// Renders nothing until a child profile exists.

function state(c: ScreenTimeChild): { text: string; color: string } {
  const s = c.status;
  if (!s.limited) return { text: "No rules", color: "var(--color-fog-500)" };
  if (s.reason === "bedtime") return { text: `Bedtime until ${clockLabel(s.wake_at)}`, color: "#b6a4ff" };
  if (s.reason === "limit") return { text: "Time's up", color: "#f2c14e" };
  if (s.remaining_min != null && s.ends === "bedtime" && s.remaining_min <= 60) return { text: `Bedtime in ${minutesLabel(s.remaining_min)}`, color: "var(--color-fog-300)" };
  if (s.remaining_min != null && s.ends === "limit") return { text: `${minutesLabel(s.remaining_min)} left`, color: "var(--color-fog-300)" };
  return { text: s.bedtime_at ? `Bedtime ${clockLabel(s.bedtime_at)}${s.bedtime_waived ? " (off tonight)" : ""}` : "No limit today", color: "var(--color-fog-500)" };
}

export default function ScreenTimeToday({ className = "" }: { className?: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["studio-screentime"], queryFn: screenTimeApi.children, refetchInterval: 30_000, retry: false });
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(""), 3500);
    return () => window.clearTimeout(t);
  }, [note]);
  const kids = data?.children || [];
  if (!kids.length) return null;

  const anyRules = kids.some((c) => c.status.limited);

  const give = async (c: ScreenTimeChild, pick: string) => {
    const r = await screenTimeApi.grant(pick === "tonight" ? { id: c.id, tonight: true } : { id: c.id, minutes: Number(pick) }).catch(() => null);
    setNote(r?.ok ? (pick === "tonight" ? `No bedtime for ${c.name} tonight` : `Gave ${c.name} ${grantLabel(Number(pick))}`) : "Couldn't give extra time");
    qc.invalidateQueries({ queryKey: ["studio-screentime"] });
  };

  return (
    <section className={"relative min-w-0 overflow-hidden rounded-3xl p-4 ring-1 ring-white/[0.08] sm:p-5 " + className}
      style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.055), rgba(255,255,255,0.02))", boxShadow: "0 18px 48px -28px rgba(0,0,0,0.9)" }}>
      <div aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.2),transparent)" }} />
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display text-[15.5px] font-bold leading-tight tracking-tight">Screen time today</h3>
        <span className="text-[12px] font-semibold transition-opacity" aria-live="polite" style={{ opacity: note ? 1 : 0, color: "#38d39f" }}>{note || " "}</span>
      </div>
      {!anyRules ? (
        <div className="mt-3 flex items-center gap-3">
          <div className="flex shrink-0 -space-x-2">
            {kids.slice(0, 4).map((c) => (
              <span key={c.id} className="grid h-8 w-8 place-items-center rounded-full text-[12.5px] font-black text-white ring-2 ring-[#15151c]" style={{ background: c.color }}>{c.name.slice(0, 1).toUpperCase()}</span>
            ))}
          </div>
          <p className="min-w-0 text-[12.5px] leading-snug" style={{ color: "var(--color-fog-500)" }}>
            No limits set. Add a daily limit or a bedtime in a child's profile and today's time shows here.
          </p>
        </div>
      ) : null}
      <div className={anyRules ? "mt-3 flex flex-col gap-3.5" : "hidden"}>
        {kids.map((c) => {
          const s = c.status;
          const used = s.used_min || 0, limit = s.limit_min || 0;
          const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
          const over = s.limited && s.reason === "limit";
          const st = state(c);
          const options = [
            ...(data?.grants || [15, 30, 60]).map((m) => ({ id: String(m), label: grantLabel(m) })),
            ...(s.bedtime_at && !s.bedtime_waived ? [{ id: "tonight", label: "No bedtime tonight" }] : []),
          ];
          return (
            <div key={c.id} className="flex items-center gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[14px] font-black text-white" style={{ background: c.color }}>{c.name.slice(0, 1).toUpperCase()}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[13.5px] font-semibold">{c.name}</span>
                  <span className="shrink-0 text-[12px] tabular-nums" style={{ color: "var(--color-fog-500)" }}>
                    {s.limited ? (limit ? `${minutesLabel(used)} / ${minutesLabel(limit)}` : `${minutesLabel(used)} watched`) : "—"}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.09)" }}
                  role="progressbar" aria-valuemin={0} aria-valuemax={limit || undefined} aria-valuenow={limit ? used : undefined} aria-label={`${c.name}: ${minutesLabel(used)} watched today`}>
                  <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: over ? "#f2c14e" : "var(--color-brand)" }} />
                </div>
                <div className="mt-1 text-[11.5px] font-semibold" style={{ color: st.color }}>{st.text}</div>
              </div>
              {s.limited ? <Dropdown label="Extra time" value="" options={options} onSelect={(v) => void give(c, v)} /> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
