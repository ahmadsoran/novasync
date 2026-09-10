import { useEffect, useRef, useState } from 'react'

/**
 * Tracks which of N stacked panels is currently the most visible in the
 * viewport and returns its index. Used by the features section to drive the
 * scroll-linked screenshot crossfade without any scroll event listener (skill B7).
 *
 * @param {number} count - Number of panels to observe.
 * @returns {[setRef, activeIndex]} A ref callback and the active panel index.
 */
export function useActiveFeature(count: number) {
  const panels = useRef<(Element | null)[]>([])
  const [active, setActive] = useState(0)

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const ratios = new Array(count).fill(0)

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idx = panels.current.indexOf(entry.target)
          if (idx >= 0) ratios[idx] = entry.intersectionRatio
        }
        // The panel with the largest visible area wins.
        let maxIdx = 0
        let maxRatio = -1
        for (let i = 0; i < count; i++) {
          if (ratios[i] > maxRatio) {
            maxRatio = ratios[i]
            maxIdx = i
          }
        }
        setActive(maxIdx)
      },
      // Trigger updates across the whole scroll so ratios stay fresh.
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
    )

    panels.current.forEach((el) => el && observer.observe(el))
    return () => observer.disconnect()
  }, [count])

  /** Ref callback for panel index `i`. */
  const setRef = (i: number) => (el: Element | null) => {
    panels.current[i] = el
  }

  return [setRef, active] as const
}
