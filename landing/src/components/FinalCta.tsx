import { motion, useReducedMotion } from 'framer-motion'
import { DownloadButton } from './DownloadButton'
import { useLatestRelease } from '../hooks/useLatestRelease'
import { RELEASES_PAGE } from '../lib/releases'
import { FLUID_EASE } from '../lib/motion'
import type { Platform } from '../lib/platform'

interface FinalCtaProps {
  platform: Platform
  release: ReturnType<typeof useLatestRelease>
}

/**
 * The final call to action, mirroring the hero download. A large glowing panel
 * restates the offer and surfaces the platform-aware download button one more
 * time (skill A2: final CTA identical to the top).
 *
 * @param {FinalCtaProps} props - Detected platform and release state.
 * @returns {JSX.Element} The final CTA section.
 */
export function FinalCta({ platform, release }: FinalCtaProps) {
  const reduceMotion = useReducedMotion()

  return (
    <section className="mx-auto max-w-5xl px-6 py-24">
      <motion.div
        initial={reduceMotion ? false : { y: 48, opacity: 0, filter: 'blur(8px)' }}
        whileInView={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
        viewport={{ once: true, margin: '0px 0px -15% 0px' }}
        transition={{ duration: 0.9, ease: FLUID_EASE }}
        className="border-border/60 bg-surface/50 relative overflow-hidden rounded-3xl border px-8 py-16 text-center backdrop-blur-xl sm:px-16"
      >
        {/* Soft primary glow behind the CTA (solid color, blurred, not a gradient). */}
        <div
          aria-hidden="true"
          className="bg-primary pointer-events-none absolute left-1/2 top-0 h-64 w-64 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-20 blur-3xl"
        />
        <div className="relative">
          <h2 className="text-balance text-4xl font-semibold tracking-tight sm:text-5xl">
            <span className="bg-gradient-to-r from-white to-[#9b9b9b] bg-clip-text text-transparent">
              Get your cloud data local today
            </span>
          </h2>
          <p className="text-muted-foreground mx-auto mt-4 max-w-xl text-pretty text-lg">
            Download NovaSync, connect a cloud source, and run your first sync in
            under a minute.
          </p>
          <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <DownloadButton
              platform={platform}
              loading={release.loading}
              error={release.error}
              release={release.release}
            />
            <a
              href={RELEASES_PAGE}
              className="text-muted-foreground hover:text-foreground border-border hover:bg-surface inline-flex items-center gap-2 rounded-xl border px-5 py-3 text-sm font-medium transition-all duration-700 ease-fluid active:translate-y-px"
            >
              View all downloads
            </a>
          </div>
        </div>
      </motion.div>
    </section>
  )
}
