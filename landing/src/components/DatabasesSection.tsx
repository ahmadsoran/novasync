import { motion, useReducedMotion } from 'framer-motion'
import { Reveal } from './Reveal'
import { ENGINES, FAMILY_LABEL } from '../data/databases'
import { staggerContainer, fadeUpItem, FLUID_EASE } from '../lib/motion'

/**
 * The databases section: a responsive grid of eight engine cards. Cards lift
 * and glow on hover and stagger in on scroll. Each card carries the engine
 * glyph, name, family tag, and a one-line capability blurb.
 *
 * @returns {JSX.Element} The databases section.
 */
export function DatabasesSection() {
  const reduceMotion = useReducedMotion()
  const container = staggerContainer(0.08)

  return (
    <section id="databases" className="mx-auto max-w-6xl px-6 py-24">
      <Reveal className="mb-12 max-w-2xl">
        <p className="text-primary mb-3 font-mono text-xs uppercase tracking-widest">
          Eight engines
        </p>
        <h2 className="text-balance text-4xl font-semibold tracking-tight sm:text-5xl">
          One app for every database you run
        </h2>
        <p className="text-muted-foreground mt-4 text-pretty text-lg">
          From PostgreSQL to Elasticsearch, NovaSync speaks each engine natively
          and maps types across them when you mix and match.
        </p>
      </Reveal>

      <motion.div
        variants={reduceMotion ? undefined : container}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, margin: '0px 0px -10% 0px' }}
        className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
      >
        {ENGINES.map((engine) => (
          <motion.article
            key={engine.id}
            variants={fadeUpItem}
            whileHover={reduceMotion ? undefined : { y: -6 }}
            transition={{ duration: 0.4, ease: FLUID_EASE }}
            className="border-border/60 bg-surface/60 group relative overflow-hidden rounded-2xl border p-5 backdrop-blur transition-colors duration-700 ease-fluid hover:bg-surface-elevated/70"
          >
            {/* Hover glow ring in the engine accent color. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full opacity-0 blur-2xl transition-opacity duration-700 ease-fluid group-hover:opacity-40"
              style={{ backgroundColor: engine.color }}
            />
            <div className="relative flex items-center gap-3">
              <span
                className="flex h-10 w-10 items-center justify-center rounded-xl border text-sm font-bold"
                style={{
                  color: engine.color,
                  borderColor: `color-mix(in oklch, ${engine.color} 40%, transparent)`,
                  backgroundColor: `color-mix(in oklch, ${engine.color} 12%, transparent)`,
                }}
              >
                {engine.glyph}
              </span>
              <span className="text-muted-foreground rounded-full border border-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wider">
                {FAMILY_LABEL[engine.family]}
              </span>
            </div>
            <h3 className="text-foreground mt-4 text-sm font-semibold">{engine.label}</h3>
            <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{engine.blurb}</p>
          </motion.article>
        ))}
      </motion.div>
    </section>
  )
}
