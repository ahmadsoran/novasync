import {
  AlertCircleIcon,
  CheckCircle2Icon,
  DownloadIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  RotateCwIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import type { UpdateState } from '@shared/types';

/**
 * Modal dialog displaying OTA update status, download progress, release notes,
 * and install / GitHub fallback actions.
 */
export function UpdateDialog({
  open,
  onOpenChange,
  state,
  onCheck,
  onDownload,
  onInstall,
  onOpenRelease,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: UpdateState | null;
  onCheck: () => void;
  onDownload: () => void;
  onInstall: () => void;
  onOpenRelease: () => void;
}) {
  const phase = state?.phase ?? 'idle';
  const currentVersion = state?.currentVersion ?? '0.1.0';
  const availableVersion = state?.availableVersion;
  const percent = state?.downloadPercent ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {phase === 'checking' ? (
              <Spinner className="size-4 text-primary" />
            ) : phase === 'downloaded' || phase === 'not-available' ? (
              <CheckCircle2Icon className="size-4 text-success" />
            ) : phase === 'error' ? (
              <AlertCircleIcon className="size-4 text-destructive" />
            ) : (
              <DownloadIcon className="size-4 text-primary" />
            )}
            <span>
              {phase === 'checking'
                ? 'Checking for updates…'
                : phase === 'available'
                  ? `Update available · v${availableVersion}`
                  : phase === 'downloading'
                    ? `Downloading v${availableVersion ?? ''}…`
                    : phase === 'downloaded'
                      ? `Ready to install · v${availableVersion ?? ''}`
                      : phase === 'error'
                        ? 'Update check failed'
                        : phase === 'not-available'
                          ? 'NovaSync is up to date'
                          : 'Software updates'}
            </span>
          </DialogTitle>
          <DialogDescription>
            {phase === 'checking' && 'Checking GitHub Releases for a newer version of NovaSync.'}
            {phase === 'available' &&
              (state?.canAutoInstall
                ? `You are on v${currentVersion}. Download v${availableVersion} now and restart when ready.`
                : `You are on v${currentVersion}. Download v${availableVersion} from GitHub Releases to update.`)}
            {phase === 'downloading' &&
              `Downloading update package from GitHub Releases (${percent}%).`}
            {phase === 'downloaded' &&
              `NovaSync v${availableVersion ?? ''} has been downloaded and verified. Restart to apply the update.`}
            {phase === 'not-available' &&
              `You are running the latest version (v${currentVersion}).`}
            {phase === 'idle' && `Current version: v${currentVersion}.`}
            {phase === 'error' && (state?.error ?? 'Unable to check GitHub Releases right now.')}
          </DialogDescription>
        </DialogHeader>

        {phase === 'available' && state?.error ? (
          <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            {state.error}
          </p>
        ) : null}

        {phase === 'downloading' ? (
          <div className="flex flex-col gap-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-[width] duration-200"
                style={{ width: `${percent}%` }}
              />
            </div>
            <div className="flex justify-between font-mono text-[11px] text-muted-foreground">
              <span>Downloading from GitHub</span>
              <span>{percent}%</span>
            </div>
          </div>
        ) : null}

        {state?.releaseNotes && (phase === 'available' || phase === 'downloaded') ? (
          <div className="flex flex-col gap-1.5">
            <span className="font-mono text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              Release notes
            </span>
            <div className="max-h-40 overflow-y-auto rounded-md border border-border bg-muted/40 p-2.5 text-xs leading-relaxed whitespace-pre-wrap text-foreground/90">
              {state.releaseNotes}
            </div>
          </div>
        ) : null}

        <DialogFooter>
          {phase === 'checking' ? (
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Hide
            </Button>
          ) : phase === 'downloading' ? (
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Download in background
            </Button>
          ) : phase === 'downloaded' ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Later
              </Button>
              <Button onClick={onInstall}>
                <RotateCwIcon data-icon="inline-start" />
                Restart & install
              </Button>
            </>
          ) : phase === 'available' ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Later
              </Button>
              {state?.canAutoInstall ? (
                <Button onClick={onDownload}>
                  <DownloadIcon data-icon="inline-start" />
                  Download update
                </Button>
              ) : (
                <Button onClick={onOpenRelease}>
                  <ExternalLinkIcon data-icon="inline-start" />
                  Download on GitHub
                </Button>
              )}
            </>
          ) : (
            <>
              {state?.releaseUrl ? (
                <Button variant="outline" onClick={onOpenRelease}>
                  <ExternalLinkIcon data-icon="inline-start" />
                  View on GitHub
                </Button>
              ) : (
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
              )}
              <Button onClick={onCheck}>
                <RefreshCwIcon data-icon="inline-start" />
                Check again
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
