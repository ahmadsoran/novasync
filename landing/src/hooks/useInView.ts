import { useEffect, useRef, useState } from 'react'

interface InViewOptions {
  /** Only fire once, then stop observing. Defaults to true. */
  once?: boolean
  /** IntersectionObserver root margin. */
  rootMargin?: string
  /** Visibility threshold (0..1). */
  threshold?: number
}

/**
 * Wraps IntersectionObserver to report whether an element is in view.
 *
 * Per skill B7 we never use raw `window.addEventListener('scroll')`; this hook
 * is the compliant way to drive scroll-triggered reveals.
 *
 * @param {InViewOptions} options - Observation options.
 * @returns {[React.RefObject<T>, boolean]} A ref to attach and the in-view flag.
 */
export function useInView<T extends Element = HTMLDivElement>({
  once = true,
  rootMargin = '0px 0px -10% 0px',
  threshold = 0.15,
}: InViewOptions = {}) {
  const ref = useRef<T>(null)
  const [inView, setInView] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (typeof IntersectionObserver === 'undefined') {
      // SSR / no support: assume visible so content is never stuck hidden.
      setInView(true)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true)
          if (once) observer.disconnect()
        } else if (!once) {
          setInView(false)
        }
      },
      { rootMargin, threshold },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [once, rootMargin, threshold])

  return [ref, inView] as const
}
