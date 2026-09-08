import { MinusIcon, SquareIcon, XIcon, ZapIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Custom title bar with drag region. macOS uses native traffic lights;
 * Windows/Linux get explicit window buttons.
 *
 * @param subtitle - Status text shown next to the app name.
 */
export function TitleBar({ subtitle }: { subtitle?: string }) {
  const isMac = window.electronAPI.platform === 'darwin';

  return (
    <header className="titlebar flex h-10 shrink-0 items-center border-b border-border bg-sidebar px-3 select-none">
      <div className={cn('flex items-center gap-2', isMac ? 'pl-16' : 'pl-1')}>
        <ZapIcon className="size-3.5 text-primary" />
      </div>
      <div className="flex flex-1 items-center justify-center gap-2">
        <span className="text-xs font-medium text-foreground">NovaSync</span>
        {subtitle && (
          <>
            <span className="text-muted-foreground/50">—</span>
            <span className="font-mono text-xs text-muted-foreground">{subtitle}</span>
          </>
        )}
      </div>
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
    </header>
  );
}
