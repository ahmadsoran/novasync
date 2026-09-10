import { motion, useReducedMotion } from 'framer-motion'
import { ArrowDown, GithubLogo } from '@phosphor-icons/react'
import { DownloadButton } from './DownloadButton'
import { ScreenshotFrame } from './ScreenshotFrame'
import { HeroMockup } from './AppMockups'
import { useLatestRelease } from '../hooks/useLatestRelease'
import { RELEASES_PAGE } from '../lib/releases'
import { staggerContainer, fadeUpItem, FLUID_EASE } from '../lib/motion'
import type { Platform } from '../lib/platform'

interface HeroProps {
  platform: Platform
  release: ReturnType<typeof useLatestRelease>
}

/**
 * The hero section: gradient headline, subheadline, platform-aware download CTA,
 * proof line, and a framed app mockup. Everything animates in with a staggered
 * entrance on load. No navbar above it (per user request).
 *
 * @param {HeroProps} props - Detected platform and release state.
 * @returns {JSX.Element} The hero section.
 */
export function Hero({ platform, release }: HeroProps) {
  const reduceMotion = useReducedMotion()
  const container = staggerContainer(0.12)

  return (
    <section className="relative mx-auto flex min-h-screen max-w-6xl flex-col items-center px-6 pt-24 pb-16 text-center">
      <motion.div
        variants={reduceMotion ? undefined : container}
        initial="hidden"
        animate="visible"
        className="flex flex-col items-center"
      >
        {/* Badge */}
        <motion.div
          variants={fadeUpItem}
          className="border-border/60 bg-surface/60 text-muted-foreground mb-8 inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs backdrop-blur"
        >
          <span className="bg-success h-1.5 w-1.5 rounded-full" />
          v0.1.0 · open source · MIT licensed
        </motion.div>

        {/* Headline: gradient text per skill B5, max-w 680px, meaningful breaks. */}
        <motion.h1
          variants={fadeUpItem}
          className="max-w-[680px] text-balance text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl"
        >
          <span className="bg-gradient-to-r from-white to-[#9b9b9b] bg-clip-text text-transparent">
            Sync cloud databases
            <br />
            to your local machine,
            <br />
            no dump files.
          </span>
        </motion.h1>

        {/* Subheadline */}
        <motion.p
          variants={fadeUpItem}
          className="text-muted-foreground mt-6 max-w-[680px] text-pretty text-lg leading-relaxed"
        >
          NovaSync streams tables, collections, and indices from eight cloud
          engines straight into a local database. Pick what to sync, watch it
          flow, and keep your credentials on your device.
        </motion.p>

        {/* CTAs */}
        <motion.div
          variants={fadeUpItem}
          className="mt-10 flex flex-col items-center gap-4 sm:flex-row"
        >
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
            <GithubLogo weight="fill" className="h-4 w-4" />
            All downloads
          </a>
        </motion.div>

        {/* Proof line */}
        <motion.p
          variants={fadeUpItem}
          className="text-muted-foreground/70 mt-6 font-mono text-xs tracking-tight"
        >
          8 database engines · macOS, Windows, Linux · credentials encrypted on device
        </motion.p>
      </motion.div>

      {/* App mockup, rising into view after the copy. */}
      <motion.div
        initial={reduceMotion ? false : { y: 80, opacity: 0, filter: 'blur(10px)' }}
        animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
        transition={{ duration: 1, ease: FLUID_EASE, delay: 0.5 }}
        className="mt-16 w-full max-w-4xl"
      >
        <ScreenshotFrame alt="NovaSync welcome screen showing cloud and local connections">
          <HeroMockup />
        </ScreenshotFrame>
      </motion.div>

      {/* Scroll cue */}
      <motion.a
        href="#features"
        aria-label="Scroll to features"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1.4, duration: 0.8 }}
        className="text-muted-foreground hover:text-foreground mt-14 flex flex-col items-center gap-1 transition-colors"
      >
        <span className="text-[11px] uppercase tracking-widest">Explore</span>
        <motion.span
          animate={reduceMotion ? undefined : { y: [0, 6, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
        >
          <ArrowDown weight="bold" className="h-4 w-4" />
        </motion.span>
      </motion.a>
    </section>
  )
}
