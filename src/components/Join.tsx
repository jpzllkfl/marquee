import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../lib/api";
import { LogoMark, Wordmark } from "./Logo";

// A guest arrives via /join?t=<token> — an invite link the owner shared. This runs
// OUTSIDE the PIN/profile gates (the guest has no household PIN): it redeems the token
// for a scoped guest session, then drops them into the app.
export function JoinGate({ children }: { children: ReactNode }) {
  if (typeof window !== "undefined" && window.location.pathname === "/join") return <JoinPage />;
  return <>{children}</>;
}

function JoinPage() {
  const [status, setStatus] = useState<"loading" | "ok" | "bad">("loading");
  const [name, setName] = useState("");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("t") || window.location.hash.replace(/^#/, "");
    if (!t) { setStatus("bad"); return; }
    api.join(t).then((r) => {
      if (r.ok) { setName(r.name || ""); setStatus("ok"); setTimeout(() => window.location.replace("/"), 1100); }
      else setStatus("bad");
    }).catch(() => setStatus("bad"));
  }, []);

  return (
    <div className="grid min-h-screen place-items-center px-6 text-center" style={{ background: "radial-gradient(1000px 500px at 50% -10%, rgba(139,108,255,0.12), transparent 60%), #07070c" }}>
      <div>
        <div className="mx-auto mb-5 flex flex-col items-center gap-3">
          <LogoMark size={64} />
          <Wordmark className="text-[24px] text-white" />
        </div>
        {status === "loading" ? (
          <div className="flex flex-col items-center gap-4">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-white/80" />
            <div className="text-[14px]" style={{ color: "var(--color-fog-500)" }}>Unlocking your invite…</div>
          </div>
        ) : status === "ok" ? (
          <div>
            <div className="font-display text-[24px] font-bold text-white">Welcome{name ? `, ${name}` : ""}! 🎬</div>
            <div className="mt-2 text-[14px]" style={{ color: "var(--color-fog-400,#9a9ab0)" }}>Taking you to the library…</div>
          </div>
        ) : (
          <div>
            <div className="font-display text-[22px] font-bold text-white">This invite isn't valid</div>
            <div className="mt-2 text-[14px]" style={{ color: "var(--color-fog-500)" }}>The link may be mistyped or the owner may have revoked it. Ask them for a fresh invite.</div>
          </div>
        )}
      </div>
    </div>
  );
}
