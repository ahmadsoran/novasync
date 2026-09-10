import { type ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { useInView } from '../hooks/useInView'
import { revealUp, FLUID_EASE } from '../lib/motion'

interface RevealProps {
  children: ReactNode
  /** Extra delay before the reveal, in seconds. */
  delay?: number
  className?: string
  /** Render as a different element (default div). */
  as?: 'div' | 'section' | 'article' | 'li' | 'span'
}

/**
 * Generic scroll reveal wrapper. Children fade up and de-blur as they enter
 * the viewport (skill B7). Honors prefers-reduced-motion by skipping motion.
 *
 * @param {RevealProps} props - Children, delay, className, element tag.
 * @returns {JSX.Element} The animated wrapper.
 */
export function Reveal({ children, delay = 0, className, as = 'div' }: RevealProps) {
  const [ref, inView] = useInView<HTMLDivElement>()
  const reduceMotion = useReducedMotion()
  const MotionTag = motion[as] as typeof motion.div

  // Reduced motion: render settled with no transform.
  const variants = reduceMotion
    ? { hidden: { opacity: 1 }, visible: { opacity: 1 } }
    : revealUp

  return (
    <MotionTag
      ref={ref}
      className={className}
      variants={variants}
      initial="hidden"
      animate={inView ? 'visible' : 'hidden'}
      transition={{ duration: 0.8, ease: FLUID_EASE, delay }}
    >
      {children}
    </MotionTag>
  )
}
