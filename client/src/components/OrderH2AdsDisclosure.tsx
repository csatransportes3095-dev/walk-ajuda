import React, { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

const EXPANDED_DURATION_MS = 120_000;

/** Presentation only: keep the panel mounted without invoking any of its actions. */
export default function OrderH2AdsDisclosure({ summary, children, label = "H2ADS" }: { summary: string; children: ReactNode; label?: string }) {
  const panelId = useId();
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const expanded = expiresAt !== null;

  useEffect(() => {
    if (expiresAt === null) return;
    const collapse = () => setExpiresAt(null);
    const checkDeadline = () => { if (Date.now() >= expiresAt) collapse(); };
    const timer = window.setTimeout(collapse, Math.max(0, expiresAt - Date.now()));
    // Background tabs may throttle timers. Recheck on return.
    document.addEventListener("visibilitychange", checkDeadline);
    window.addEventListener("focus", checkDeadline);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkDeadline);
      window.removeEventListener("focus", checkDeadline);
    };
  }, [expiresAt]);

  return (
    <span className="flex w-full min-w-0 max-w-full flex-col gap-1.5" onClick={event => event.stopPropagation()}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        title={expanded ? `Recolher controles ${label}` : `Expandir controles ${label} por dois minutos`}
        onClick={() => setExpiresAt(current => current === null ? Date.now() + EXPANDED_DURATION_MS : null)}
        className="flex min-h-9 w-full min-w-0 items-center gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 text-left text-[10px] font-bold text-cyan-100 transition hover:bg-cyan-500/20 sm:text-[11px] lg:text-xs"
      >
        <span className="shrink-0 font-black text-cyan-200">{label}</span>
        <span className="min-w-0 flex-1 truncate" title={summary}>{summary}</span>
        <span className="shrink-0 inline-flex items-center gap-1 font-black">
          {expanded ? "RECOLHER" : "EXPANDIR"}
          {expanded ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
        </span>
      </button>
      <span id={panelId} hidden={!expanded} className={expanded ? "block w-full min-w-0" : "hidden"}>
        {children}
      </span>
    </span>
  );
}
