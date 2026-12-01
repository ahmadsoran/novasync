import { ArrowRightIcon, CloudIcon, HardDriveIcon, PlusIcon, RefreshCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Empty-state landing view shown when no connection is selected.
 *
 * @param hasConnections - Whether at least one connection exists yet.
 * @param onAdd - Opens the add-connection form.
 * @param onSync - Opens the sync page.
 */
export function WelcomeView({
  hasConnections,
  onAdd,
  onSync,
}: {
  hasConnections?: boolean;
  onAdd: () => void;
  onSync: () => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center overflow-y-auto px-6 text-center">
      <div className="flex items-center gap-3">
        <span className="flex size-12 items-center justify-center rounded-xl border border-cloud/25 bg-cloud/10 text-cloud">
          <CloudIcon className="size-6" />
        </span>
        <ArrowRightIcon className="size-5 text-muted-foreground" />
        <span className="flex size-12 items-center justify-center rounded-xl border border-local/25 bg-local/10 text-local">
          <HardDriveIcon className="size-6" />
        </span>
      </div>

      <h1 className="mt-6 text-xl font-semibold text-balance">Pull your cloud data down to local</h1>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground text-pretty">
        Select a source and a target, choose the tables or collections you care about, and NovaSync
        streams them into your local database — no dump files to juggle.
      </p>

      <div className="mt-6 flex items-center gap-2">
        {hasConnections ? (
          <>
            <Button onClick={onSync}>
              <RefreshCwIcon data-icon="inline-start" />
              Start a sync
            </Button>
            <Button variant="outline" onClick={onAdd}>
              <PlusIcon data-icon="inline-start" />
              Add connection
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onAdd}>
              <PlusIcon data-icon="inline-start" />
              Add connection
            </Button>
            <Button variant="outline" onClick={onSync}>
              <RefreshCwIcon data-icon="inline-start" />
              Start a sync
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
