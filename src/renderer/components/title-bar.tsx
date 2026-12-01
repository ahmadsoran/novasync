import { DownloadIcon, MinusIcon, RotateCwIcon, SquareIcon, XIcon, ZapIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { compactRows } from '@/lib/format';
import { Spinner } from '@/components/ui/spinner';
import type { SyncJobSnapshot } from '@/components/sync-view';
import type { UpdateState } from '@shared/types';

/**
 * Compact label for the title-bar sync chip.
 *
 * @param job - Running or finished job snapshot.
 * @returns Short status text that fits the 40px bar.
 */
function syncChipLabel(job: SyncJobSnapshot): string {
  if (job.phase === 'running') {
    const percent = Math.min(99, Math.max(0, job.progress?.percent ?? 0));
    const resource = job.progress?.resource;
    if (resource) return `${Math.round(percent)}% · ${resource}`;
    return job.progress ? `${Math.round(percent)}%` : 'Syncing';
  }
  if (job.result?.cancelled) return 'Cancelled';
  if (job.result?.ok) return 'Synced';
  return 'Failed';
}

/**
 * Width of the thin title-bar progress track.
 *
 * @param job - Running or finished job snapshot.
 * @returns Percent 0–100 for the bar.
 */
function syncBarPercent(job: SyncJobSnapshot): number {
  if (job.phase === 'running') {
    return Math.min(99, Math.max(0, job.progress?.percent ?? 0));
  }
  return 100;
}

/**
 * Custom title bar with drag region. macOS uses native traffic lights;
 * Windows/Linux get explicit window buttons. A running sync shows a
 * clickable chip so the user can jump back to the terminal from any page.
 *
 * @param subtitle - Status text shown next to the app name.
 * @param job - Live sync snapshot, or null when idle.
 * @param syncActive - True when the sync page is already visible.
 * @param onOpenSync - Opens the sync progress screen.
 */
export function TitleBar({
  subtitle,
  job,
  syncActive,
  onOpenSync,
  updateState,
  onOpenUpdate,
}: {
  subtitle?: string;
  job?: SyncJobSnapshot | null;
  syncActive?: boolean;
  onOpenSync?: () => void;
  updateState?: UpdateState | null;
  onOpenUpdate?: () => void;
}) {
  const isMac = window.electronAPI.platform === 'darwin';
  const showChip = Boolean(job && !syncActive);
  const showUpdateChip =
    updateState?.phase === 'available' ||
    updateState?.phase === 'downloading' ||
    updateState?.phase === 'downloaded';
  const failed = job?.phase === 'done' && !job.result?.ok && !job.result?.cancelled;
  const succeeded = job?.phase === 'done' && Boolean(job.result?.ok);
  const rowsHint =
    job?.phase === 'running' && job.progress && job.progress.jobRowsTotal > 0
      ? `${compactRows(job.progress.jobRowsCopied)}/${compactRows(job.progress.jobRowsTotal)}`
      : null;

  return (
    <header className="titlebar relative flex h-10 shrink-0 items-center border-b border-border bg-sidebar px-3 select-none">
      <div className={cn('flex items-center gap-2', isMac ? 'pl-16' : 'pl-1')}>
        <ZapIcon className="size-3.5 text-primary" />
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        <span className="text-xs font-medium text-foreground">NovaSync</span>
        {subtitle && (
          <>
            <span className="text-muted-foreground/50">—</span>
            <span className="font-mono text-xs text-muted-foreground">{subtitle}</span>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {showUpdateChip && updateState ? (
          <button
            type="button"
            className={cn(
              'no-drag flex min-w-0 max-w-48 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors',
              updateState.phase === 'downloaded'
                ? 'border-success/40 bg-success/10 text-success hover:bg-success/15'
                : 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15',
            )}
            onClick={onOpenUpdate}
            aria-label="Open software update details"
          >
            {updateState.phase === 'downloading' ? (
              <Spinner className="size-3" />
            ) : updateState.phase === 'downloaded' ? (
              <RotateCwIcon className="size-3 shrink-0" />
            ) : (
              <DownloadIcon className="size-3 shrink-0" />
            )}
            <span className="truncate">
              {updateState.phase === 'downloaded'
                ? 'Restart to update'
                : updateState.phase === 'downloading'
                  ? `Updating ${updateState.downloadPercent ?? 0}%`
                  : `v${updateState.availableVersion}`}
            </span>
          </button>
        ) : null}
        {showChip && job ? (
          <button
            type="button"
            className={cn(
              'no-drag flex min-w-0 max-w-64 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors',
              failed
                ? 'border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15'
                : succeeded
                  ? 'border-success/40 bg-success/10 text-success hover:bg-success/15'
                  : 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15',
            )}
            onClick={onOpenSync}
            aria-label="Return to sync progress"
          >
            {job.phase === 'running' ? <Spinner className="size-3" /> : null}
            <span className="truncate">{syncChipLabel(job)}</span>
            {rowsHint ? (
              <span className="truncate text-muted-foreground">{rowsHint}</span>
            ) : null}
          </button>
        ) : null}
        {isMac ? (
          <div className="w-14" />
        ) : (
          <div className="no-drag flex items-center">
            <button
              type="button"
              className="inline-flex size-8 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => window.electronAPI.windowControls.minimize()}
              aria-label="Minimize"
            >
              <MinusIcon className="size-3.5" />
            </button>
            <button
              type="button"
              className="inline-flex size-8 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => window.electronAPI.windowControls.maximize()}
              aria-label="Maximize"
            >
              <SquareIcon className="size-3" />
            </button>
            <button
              type="button"
              className="inline-flex size-8 items-center justify-center text-muted-foreground hover:bg-destructive/80 hover:text-white"
              onClick={() => window.electronAPI.windowControls.close()}
              aria-label="Close"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        )}
      </div>
      {job ? (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-border"
          aria-hidden
        >
          <div
            className={cn(
              'h-full transition-[width] duration-200',
              failed ? 'bg-destructive' : succeeded ? 'bg-success' : 'bg-primary',
            )}
            style={{ width: `${syncBarPercent(job)}%` }}
          />
        </div>
      ) : null}
    </header>
  );
}
