import { useEffect, useState } from 'react'
import { detectPlatform, type Platform } from '../lib/platform'

/**
 * Returns the detected visitor platform, computed once on the client.
 *
 * SSR-safe: returns 'other' until mounted to avoid hydration mismatch.
 *
 * @returns {Platform} The detected platform.
 */
export function usePlatform(): Platform {
  const [platform, setPlatform] = useState<Platform>('other')
  useEffect(() => {
    setPlatform(detectPlatform())
  }, [])
  return platform
}
