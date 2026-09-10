import { type ReactNode, useState } from 'react'
import { Lightning } from '@phosphor-icons/react'

interface ScreenshotFrameProps {
  /** Real screenshot URL. When it loads, it replaces the mockup. */
  src?: string
  /** Accessible description of the screenshot. */
  alt: string
  /** CSS mockup rendered when no image is loaded (placeholder for now). */
  children?: ReactNode
  className?: string
}

/**
 * A macOS-style window chrome that frames an app screenshot or a CSS mockup.
 *
 * If `src` is provided and loads successfully, the real image is shown. If the
 * image is missing or fails (today there are no real screenshots), the `children`
 * mockup is shown instead. This lets us ship now and drop in real PNGs later
 * with no code change.
 *
 * @param {ScreenshotFrameProps} props - src, alt, mockup children, className.
 * @returns {JSX.Element} The framed screenshot/mockup.
 */
export function ScreenshotFrame({
  src,
  alt,
  children,
  className = '',
}: ScreenshotFrameProps) {
  const [imgOk, setImgOk] = useState(false)

  return (
    <div
      className={`border-border/60 bg-surface/80 overflow-hidden rounded-2xl border shadow-[0_24px_80px_-24px_rgba(0,0,0,0.9)] backdrop-blur-xl ${className}`}
    >
      {/* Title bar with traffic lights + app name. */}
      <div className="border-border/60 flex items-center gap-2 border-b px-4 py-3">
        <div className="flex gap-2" aria-hidden="true">
          <span className="h-3 w-3 rounded-full bg-[#ff5f57]" />
          <span className="h-3 w-3 rounded-full bg-[#febc2e]" />
          <span className="h-3 w-3 rounded-full bg-[#28c840]" />
        </div>
        <div className="text-muted-foreground flex flex-1 items-center justify-center gap-1.5 text-xs">
          <Lightning weight="fill" className="text-primary h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-mono">NovaSync</span>
        </div>
        <div className="h-3 w-12" aria-hidden="true" />
      </div>

      {/* Body: real image on top of mockup; mockup shows through if image missing. */}
      <div className="relative aspect-[16/10] w-full">
        {/* Mockup fallback (always rendered underneath). */}
        {children}
        {/* Real screenshot, revealed only once it loads. */}
        {src && (
          <img
            src={src}
            alt={imgOk ? alt : ''}
            aria-hidden={!imgOk}
            loading="lazy"
            decoding="async"
            onLoad={() => setImgOk(true)}
            onError={() => setImgOk(false)}
            className={`absolute inset-0 h-full w-full object-cover object-left-top transition-opacity duration-700 ease-fluid ${
              imgOk ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}
      </div>
    </div>
  )
}
