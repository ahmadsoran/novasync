import { useEffect, useRef } from 'react';
import { CheckCircle2Icon } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import { compactRows } from '@/lib/format';
import type { TermLine, TermTone } from '@shared/types';

const toneClass: Record<TermTone, string> = {
  cmd: 'text-terminal-foreground font-medium',
  default: 'text-terminal-foreground/90',
  muted: 'text-terminal-muted',
  success: 'text-success',
  warn: 'text-local',
  error: 'text-destructive',
};

/**
 * Live sync log viewer. When `live` is true, every line is shown immediately
 * as the main process streams IPC events (no fake typewriter delay).
 * The bar tracks rows copied vs remaining, not success log lines.
 *
 * @param lines - Log lines received so far.
 * @param live - Skip the mock typewriter.
 * @param running - Whether the job is still in flight.
 * @param percent - Overall copy percent (0–99 while running).
 * @param rowsCopied - Rows written to the local target so far.
 * @param rowsTotal - Expected rows for the whole job.
 * @param remaining - Rows still left to copy.
 * @param resource - Table/collection currently transferring.
 */
export function SyncTerminal({
  lines,
  live = false,
  running = false,
  percent,
  rowsCopied,
  rowsTotal,
  remaining,
  resource,
}: {
  lines: TermLine[];
  live?: boolean;
  running?: boolean;
  percent?: number;
  rowsCopied?: number;
  rowsTotal?: number;
  remaining?: number;
  resource?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const isRunning = live ? running : false;
  // Cap at 99% until the job actually finishes so leftover tables cannot sit under a full bar.
  const barWidth = isRunning ? Math.min(99, Math.max(0, percent ?? 0)) : 100;
  const hasTotals = typeof rowsTotal === 'number' && rowsTotal > 0;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <div className="flex h-full flex-col bg-terminal">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-white/5 px-3">
        <div className="flex items-center gap-1.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-[#ff5f57]" />
          <span className="size-2.5 rounded-full bg-[#febc2e]" />
          <span className="size-2.5 rounded-full bg-[#28c840]" />
        </div>
        <span className="ml-1 min-w-0 flex-1 truncate font-mono text-xs text-terminal-muted">
          {isRunning && resource ? resource : 'novasync-sync — zsh'}
        </span>
        {isRunning ? (
          <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs text-terminal-muted">
            <Spinner className="size-3 text-primary" />
            {hasTotals
              ? `${compactRows(rowsCopied ?? 0)}/${compactRows(rowsTotal)} · ${compactRows(remaining ?? 0)} left`
              : 'running'}
          </span>
        ) : (
          <span className="flex items-center gap-1.5 font-mono text-xs text-success">
            <CheckCircle2Icon className="size-3.5" />
            done
          </span>
        )}
      </div>

      <div className="h-0.5 w-full shrink-0 bg-white/5">
        <div className="h-full bg-primary transition-all duration-200" style={{ width: `${barWidth}%` }} />
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed">
        {lines.map((line, i) => (
          <div key={i} className={cn('whitespace-pre-wrap break-all', toneClass[line.tone])}>
            {line.text === '' ? '\u00A0' : line.text}
          </div>
        ))}
        {isRunning && (
          <span className="inline-block h-3.5 w-2 translate-y-0.5 animate-pulse bg-terminal-foreground" />
        )}
      </div>
    </div>
  );
}
