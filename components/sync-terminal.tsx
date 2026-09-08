'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCircle2Icon } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

export type TermTone = 'cmd' | 'default' | 'muted' | 'success' | 'warn'
export type TermLine = { text: string; tone: TermTone }

const toneClass: Record<TermTone, string> = {
  cmd: 'text-terminal-foreground font-medium',
  default: 'text-terminal-foreground/90',
  muted: 'text-terminal-muted',
  success: 'text-success',
  warn: 'text-local',
}

export function SyncTerminal({
  lines,
  onDone,
}: {
  lines: TermLine[]
  onDone?: () => void
}) {
  const [shown, setShown] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    setShown(0)
    doneRef.current = false
  }, [lines])

  useEffect(() => {
    if (shown >= lines.length) {
      if (!doneRef.current && lines.length > 0) {
        doneRef.current = true
        onDone?.()
      }
      return
    }
    const line = lines[shown]
    const delay = line.tone === 'success' ? 340 : line.text === '' ? 80 : 150
    const t = setTimeout(() => setShown((s) => s + 1), delay)
    return () => clearTimeout(t)
  }, [shown, lines, onDone])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [shown])

  const running = shown < lines.length
  const progress = lines.length ? Math.round((shown / lines.length) * 100) : 0

  return (
    <div className="flex h-full flex-col bg-terminal">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-white/5 px-3">
        <div className="flex items-center gap-1.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-[#ff5f57]" />
          <span className="size-2.5 rounded-full bg-[#febc2e]" />
          <span className="size-2.5 rounded-full bg-[#28c840]" />
        </div>
        <span className="ml-1 flex-1 truncate font-mono text-xs text-terminal-muted">
          harbor-sync — zsh
        </span>
        {running ? (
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
        <div
          className="h-full bg-primary transition-all duration-200"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed">
        {lines.slice(0, shown).map((line, i) => (
          <div key={i} className={cn('whitespace-pre-wrap break-all', toneClass[line.tone])}>
            {line.text === '' ? '\u00A0' : line.text}
          </div>
        ))}
        {running && (
          <span className="inline-block h-3.5 w-2 translate-y-0.5 animate-pulse bg-terminal-foreground" />
        )}
      </div>
    </div>
  )
}
