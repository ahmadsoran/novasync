import { useInView } from '../hooks/useInView'
import { FLUID_EASE } from '../lib/motion'

/** The tagline copy, split into words for per-word reveal (skill B11). */
const TAGLINE = 'Your cloud data, locally. No dump files. No scripts. Just sync.'

/**
 * A single word that starts muted (~30% opacity) and lights up to full color
 * when it crosses the vertical center of the viewport. Each word owns its own
 * IntersectionObserver so words activate one at a time in reading order (B11).
 *
 * @param {{ word: string }} props - The word to render.
 * @returns {JSX.Element} The animated word span.
 */
function RevealWord({ word }: { word: string }) {
  // Trigger when the word crosses the vertical middle of the viewport.
  const [ref, inView] = useInView<HTMLSpanElement>({
    once: true,
    rootMargin: '0px 0px -50% 0px',
    threshold: 0,
  })

  return (
    <span
      ref={ref}
      className="inline-block transition-all duration-700 ease-fluid"
      style={{
        opacity: inView ? 1 : 0.3,
        transform: inView ? 'translateY(0)' : 'translateY(0.3em)',
        transitionTimingFunction: `cubic-bezier(${FLUID_EASE.join(',')})`,
      }}
    >
      {word}
    </span>
  )
}

/**
 * The mandatory tagline reveal section (skill B11). A large-type moment stating
 * the core benefit, separate from the hero. Words activate one at a time on
 * scroll using per-word IntersectionObservers and the shared fluid easing.
 *
 * @returns {JSX.Element} The tagline reveal section.
 */
export function TaglineReveal() {
  const words = TAGLINE.split(' ')

  return (
    <section className="mx-auto flex min-h-[70vh] max-w-4xl items-center justify-center px-6 py-24">
      <p className="text-foreground max-w-[680px] text-center text-4xl font-semibold leading-snug tracking-tight sm:text-5xl">
        {words.map((word, i) => (
          <span key={i} className="inline">
            <RevealWord word={word} />
            {/* Preserve spacing between words. */}
            {i < words.length - 1 ? ' ' : ''}
          </span>
        ))}
      </p>
    </section>
  )
}
