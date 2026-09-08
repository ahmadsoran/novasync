import { AnchorIcon } from 'lucide-react'

export function TitleBar({ subtitle }: { subtitle?: string }) {
  return (
    <header className="flex h-10 shrink-0 items-center gap-4 border-b border-border bg-sidebar px-4 select-none">
      <div className="flex items-center gap-2" aria-hidden>
        <span className="size-3 rounded-full bg-[#ff5f57]" />
        <span className="size-3 rounded-full bg-[#febc2e]" />
        <span className="size-3 rounded-full bg-[#28c840]" />
      </div>
      <div className="flex flex-1 items-center justify-center gap-2">
        <AnchorIcon className="size-3.5 text-primary" />
        <span className="text-xs font-medium text-foreground">Harbor</span>
        {subtitle && (
          <>
            <span className="text-muted-foreground/50">—</span>
            <span className="font-mono text-xs text-muted-foreground">{subtitle}</span>
          </>
        )}
      </div>
      <div className="w-14" />
    </header>
  )
}
