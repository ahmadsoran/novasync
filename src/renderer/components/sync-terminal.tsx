import { useEffect, useRef } from 'react';
import { CheckCircle2Icon } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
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
 *
 * @param lines - Log lines received so far.
 * @param live - Skip the mock typewriter.
 * @param running - Whether the job is still in flight.
 */
export function SyncTerminal({
  lines,
  live = false,
  running = false,
}: {
  lines: TermLine[];
  live?: boolean;
  running?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const isRunning = live ? running : false;
  const progress = lines.length ? Math.min(100, lines.filter((l) => l.tone === 'success').length * 8) : 0;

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
        <span className="ml-1 flex-1 truncate font-mono text-xs text-terminal-muted">novasync-sync — zsh</span>
        {isRunning ? (
          <span className="flex items-center gap-1.5 font-mono text-xs text-terminal-muted">
            <Spinner className="size-3 text-primary" />
            running
          </span>
        ) : (
          <span className="flex items-center gap-1.5 font-mono text-xs text-success">
            <CheckCircle2Icon className="size-3.5" />
            done
          </span>
        )}
      </div>

      <div className="h-0.5 w-full shrink-0 bg-white/5">
        <div className="h-full bg-primary transition-all duration-200" style={{ width: `${isRunning ? Math.max(progress, 8) : 100}%` }} />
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
