import { useState } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { Plus } from '@phosphor-icons/react'
import { Reveal } from './Reveal'
import { FAQ } from '../data/faq'
import { FLUID_EASE } from '../lib/motion'

/**
 * The FAQ section: an accessible accordion of eight questions. Each item
 * expands and collapses with a smooth height animation using the fluid easing.
 * Only one item is open at a time for a focused reading experience.
 *
 * @returns {JSX.Element} The FAQ section.
 */
export function FaqSection() {
  const reduceMotion = useReducedMotion()
  const [open, setOpen] = useState<number | null>(0)

  return (
    <section id="faq" className="mx-auto max-w-3xl px-6 py-24">
      <Reveal className="mb-12 text-center">
        <p className="text-primary mb-3 font-mono text-xs uppercase tracking-widest">
          Questions
        </p>
        <h2 className="text-balance text-4xl font-semibold tracking-tight sm:text-5xl">
          Everything you might ask first
        </h2>
      </Reveal>

      <div className="space-y-3">
        {FAQ.map((item, i) => {
          const isOpen = open === i
          return (
            <Reveal key={item.q} delay={i * 0.04}>
              <div className="border-border/60 bg-surface/40 overflow-hidden rounded-2xl border backdrop-blur">
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : i)}
                  aria-expanded={isOpen}
                  className="text-foreground hover:bg-surface-hover flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors duration-700 ease-fluid"
                >
                  <span className="text-sm font-semibold sm:text-base">{item.q}</span>
                  <motion.span
                    animate={{ rotate: isOpen ? 45 : 0 }}
                    transition={{ duration: 0.4, ease: FLUID_EASE }}
                    className="text-muted-foreground shrink-0"
                  >
                    <Plus weight="bold" className="h-4 w-4" aria-hidden="true" />
                  </motion.span>
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      transition={{ duration: 0.5, ease: FLUID_EASE }}
                      className="overflow-hidden"
                    >
                      <p className="text-muted-foreground px-5 pb-5 text-pretty leading-relaxed">
                        {item.a}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </Reveal>
          )
        })}
      </div>
    </section>
  )
}
