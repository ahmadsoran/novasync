import { CloudIcon, HardDriveIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ConnectionKind, ConnectionStatus } from '@shared/types'

export function KindGlyph({
  kind,
  className,
}: {
  kind: ConnectionKind
  className?: string
}) {
  const Icon = kind === 'cloud' ? CloudIcon : HardDriveIcon
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-md border',
        kind === 'cloud'
          ? 'border-cloud/25 bg-cloud/10 text-cloud'
          : 'border-local/25 bg-local/10 text-local',
        className,
      )}
    >
      <Icon className="size-4" />
    </span>
  )
}

const statusStyles: Record<ConnectionStatus, { dot: string; label: string }> = {
  connected: { dot: 'bg-success', label: 'Connected' },
  idle: { dot: 'bg-muted-foreground', label: 'Idle' },
  error: { dot: 'bg-destructive', label: 'Error' },
}

export function StatusDot({
  status,
  className,
}: {
  status: ConnectionStatus
  className?: string
}) {
  const s = statusStyles[status]
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <span className={cn('size-1.5 rounded-full', s.dot)}>
        {status === 'connected' && (
          <span className={cn('block size-1.5 animate-ping rounded-full', s.dot)} />
        )}
      </span>
    </span>
  )
}

export function statusLabel(status: ConnectionStatus): string {
  return statusStyles[status].label
}
