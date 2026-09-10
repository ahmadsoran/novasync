import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { Check } from '@phosphor-icons/react'
import { Reveal } from './Reveal'
import { ScreenshotFrame } from './ScreenshotFrame'
import {
  ConnectionsMockup,
  IntrospectMockup,
  SyncMockup,
  TerminalMockup,
  AdvancedMockup,
} from './AppMockups'
import { FEATURES, type FeatureMockupKey } from '../data/features'
import { useActiveFeature } from '../hooks/useActiveFeature'
import { FLUID_EASE } from '../lib/motion'
import type { ComponentType } from 'react'

/** Maps a feature mockup key to its CSS mockup component. */
const MOCKUPS: Record<FeatureMockupKey, ComponentType> = {
  connections: ConnectionsMockup,
  introspect: IntrospectMockup,
  sync: SyncMockup,
  terminal: TerminalMockup,
  advanced: AdvancedMockup,
}

/** Alt text for each mockup, for accessibility. */
const MOCKUP_ALT: Record<FeatureMockupKey, string> = {
  connections: 'NovaSync add connection view with engine picker and connection form',
  introspect: 'NovaSync schema introspection view listing tables with row counts',
  sync: 'NovaSync sync wizard with cloud source, local target, and table checklist',
  terminal: 'NovaSync live sync terminal with log lines and a progress bar',
  advanced: 'NovaSync advanced sync options including schema, drop tables, and clone mode',
}

/**
 * The features section. On large screens the left column stacks five feature
 * panels while the right column stays sticky and crossfades the matching app
 * mockup as each panel becomes the most visible. On mobile each feature shows
 * its mockup inline. Driven entirely by IntersectionObserver (skill B7).
 *
 * @returns {JSX.Element} The features section.
 */
export function FeaturesSection() {
  const reduceMotion = useReducedMotion()
  const [setRef, active] = useActiveFeature(FEATURES.length)
  const ActiveMockup = MOCKUPS[FEATURES[active].mockup]

  return (
    <section id="features" className="mx-auto max-w-6xl px-6 py-24">
      <Reveal className="mb-16 max-w-2xl">
        <p className="text-primary mb-3 font-mono text-xs uppercase tracking-widest">
          How it works
        </p>
        <h2 className="text-balance text-4xl font-semibold tracking-tight sm:text-5xl">
          From cloud to local in five moves
        </h2>
        <p className="text-muted-foreground mt-4 text-pretty text-lg">
          Scroll through the flow. The preview updates as each step takes the
          spotlight.
        </p>
      </Reveal>

      {/* Desktop: sticky preview + stacked panels. */}
      <div className="hidden gap-12 lg:grid lg:grid-cols-2">
        <div className="space-y-8">
          {FEATURES.map((feature, i) => {
            const isActive = i === active
            return (
              <div
                key={feature.id}
                ref={setRef(i)}
                className="flex min-h-[68vh] flex-col justify-center transition-all duration-700 ease-fluid"
                style={{ opacity: isActive ? 1 : 0.4 }}
              >
                <p
                  className="font-mono text-xs uppercase tracking-widest transition-colors duration-700 ease-fluid"
                  style={{ color: isActive ? 'var(--color-primary)' : 'var(--color-muted-foreground)' }}
                >
                  {feature.kicker}
                </p>
                <h3 className="text-foreground mt-3 text-2xl font-semibold tracking-tight">
                  {feature.title}
                </h3>
                <p className="text-muted-foreground mt-3 max-w-md text-pretty leading-relaxed">
                  {feature.description}
                </p>
                <ul className="mt-5 space-y-2">
                  {feature.bullets.map((b) => (
                    <li key={b} className="text-foreground/80 flex items-start gap-2 text-sm">
                      <Check
                        weight="bold"
                        className="text-primary mt-0.5 h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>

        {/* Sticky preview that crossfades per active feature. */}
        <div className="sticky top-24 flex h-[80vh] items-center">
          <div className="relative w-full">
            <AnimatePresence mode="wait">
              <motion.div
                key={active}
                initial={reduceMotion ? false : { opacity: 0, scale: 0.96, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: -12 }}
                transition={{ duration: 0.6, ease: FLUID_EASE }}
              >
                <ScreenshotFrame alt={MOCKUP_ALT[FEATURES[active].mockup]}>
                  <ActiveMockup />
                </ScreenshotFrame>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Mobile: each feature shows its own mockup inline. */}
      <div className="space-y-16 lg:hidden">
        {FEATURES.map((feature) => {
          const Mockup = MOCKUPS[feature.mockup]
          return (
            <Reveal key={feature.id}>
              <p className="text-primary mb-3 font-mono text-xs uppercase tracking-widest">
                {feature.kicker}
              </p>
              <h3 className="text-foreground text-2xl font-semibold tracking-tight">
                {feature.title}
              </h3>
              <p className="text-muted-foreground mt-3 text-pretty leading-relaxed">
                {feature.description}
              </p>
              <ScreenshotFrame alt={MOCKUP_ALT[feature.mockup]} className="mt-5">
                <Mockup />
              </ScreenshotFrame>
              <ul className="mt-5 space-y-2">
                {feature.bullets.map((b) => (
                  <li key={b} className="text-foreground/80 flex items-start gap-2 text-sm">
                    <Check weight="bold" className="text-primary mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </Reveal>
          )
        })}
      </div>
    </section>
  )
}
