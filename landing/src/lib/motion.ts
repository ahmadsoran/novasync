import type { Variants } from 'framer-motion'

/**
 * Shared fluid easing curve (skill B7). All transitions simulate real-world
 * mass and spring physics through this cubic-bezier.
 */
export const FLUID_EASE = [0.32, 0.72, 0, 1] as const

/** Default duration for fluid transitions. */
export const FLUID_DURATION = 0.7

/**
 * Scroll reveal variant: elements enter the viewport with a gentle heavy fade up
 * (translate-y-16 + blur-md + opacity-0 -> settled). Per skill B7.
 */
export const revealUp: Variants = {
  hidden: { y: 64, opacity: 0, filter: 'blur(8px)' },
  visible: {
    y: 0,
    opacity: 1,
    filter: 'blur(0px)',
    transition: { duration: 0.8, ease: FLUID_EASE },
  },
}

/**
 * Staggered container for child reveals. Children fade up one after another.
 *
 * @param {number} stagger - Delay between each child, in seconds.
 * @returns {Variants} Framer Motion container variants.
 */
export function staggerContainer(stagger = 0.12): Variants {
  return {
    hidden: {},
    visible: {
      transition: { staggerChildren: stagger, delayChildren: 0.05 },
    },
  }
}

/** Child item that fades up inside a stagger container. */
export const fadeUpItem: Variants = {
  hidden: { y: 24, opacity: 0 },
  visible: { y: 0, opacity: 1, transition: { duration: 0.7, ease: FLUID_EASE } },
}
