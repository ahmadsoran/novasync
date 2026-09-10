import { motion, useReducedMotion } from 'framer-motion'
import {
  AppleLogo,
  WindowsLogo,
  LinuxLogo,
  DownloadSimple,
  CaretDown,
  Spinner,
} from '@phosphor-icons/react'
import type { Platform } from '../lib/platform'
import { PLATFORM_LABEL } from '../lib/platform'
import type { ResolvedRelease } from '../lib/releases'
import { RELEASES_PAGE, formatSize } from '../lib/releases'
import { FLUID_EASE } from '../lib/motion'

interface DownloadButtonProps {
  platform: Platform
  loading: boolean
  error: boolean
  release: ResolvedRelease | null
  /** Visual size variant. */
  size?: 'lg' | 'md'
}

/** Maps each platform to its Phosphor logo icon. */
const PLATFORM_ICON: Record<Platform, typeof AppleLogo> = {
  macos: AppleLogo,
  windows: WindowsLogo,
  linux: LinuxLogo,
  other: DownloadSimple,
}

/**
 * Platform-aware download button for the hero and final CTA.
 *
 * Behavior:
 * - While the release loads, shows a skeleton spinner and stays clickable to
 *   the releases page.
 * - On error or when no asset matches the platform, links to the GitHub
 *   releases page as a safe fallback (skill B9).
 * - On success, links directly to the matched installer asset.
 *
 * @param {DownloadButtonProps} props - Platform, release state, size.
 * @returns {JSX.Element} The animated download button.
 */
export function DownloadButton({
  platform,
  loading,
  error,
  release,
  size = 'lg',
}: DownloadButtonProps) {
  const reduceMotion = useReducedMotion()
  const Icon = PLATFORM_ICON[platform]

  const hasAsset = !error && !loading && !!release?.asset
  const href = hasAsset ? release!.asset!.url : RELEASES_PAGE
  const label = PLATFORM_LABEL[platform]

  const sizeClasses =
    size === 'lg'
      ? 'px-6 py-3 text-base'
      : 'px-4 py-2 text-sm'

  // Subtitle under the main label.
  let subtitle = 'Open downloads'
  if (hasAsset) {
    subtitle = release!.asset!.name
  } else if (loading) {
    subtitle = 'Finding your installer'
  } else if (error) {
    subtitle = 'See all downloads'
  }

  return (
    <motion.a
      href={href}
      aria-label={`Download NovaSync for ${label}`}
      className={`group bg-primary text-primary-foreground inline-flex items-center gap-3 rounded-xl font-semibold shadow-[0_0_40px_-8px_oklch(0.646_0.158_253_/_0.6)] transition-all duration-700 ease-fluid hover:shadow-[0_0_60px_-6px_oklch(0.646_0.158_253_/_0.85)] active:translate-y-px ${sizeClasses}`}
      whileHover={reduceMotion ? undefined : { scale: 1.03 }}
      whileTap={reduceMotion ? undefined : { scale: 0.98 }}
      transition={{ duration: 0.4, ease: FLUID_EASE }}
    >
      <span className="flex h-9 w-9 items-center justify-center">
        {loading ? (
          <Spinner
            weight="bold"
            className="h-5 w-5 animate-spin"
            aria-hidden="true"
          />
        ) : (
          <Icon weight="fill" className="h-5 w-5" aria-hidden="true" />
        )}
      </span>
      <span className="flex flex-col items-start leading-tight">
        <span className="flex items-center gap-1.5">
          Download for {label}
        </span>
        <span className="text-primary-foreground/70 font-mono text-xs font-normal lowercase tracking-tight">
          {subtitle}
          {hasAsset && release!.asset!.size > 0
            ? ` · ${formatSize(release!.asset!.size)}`
            : ''}
        </span>
      </span>
      <CaretDown
        weight="bold"
        className="ml-1 h-4 w-4 opacity-60 transition-transform duration-700 ease-fluid group-hover:translate-y-0.5"
        aria-hidden="true"
      />
    </motion.a>
  )
}
