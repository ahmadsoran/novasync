import { useEffect, useState } from 'react'
import {
  fetchLatestRelease,
  type ResolvedRelease,
  RELEASES_PAGE,
} from '../lib/releases'
import type { Platform } from '../lib/platform'

interface ReleaseState {
  loading: boolean
  error: boolean
  release: ResolvedRelease | null
}

/**
 * Loads the latest GitHub release for the visitor's platform.
 *
 * Exposes loading/error states so the download button can render a skeleton
 * while fetching and a fallback link if the API is unreachable (skill B9).
 *
 * @param {Platform} platform - The detected visitor platform.
 * @returns {ReleaseState} Loading, error, and resolved release state.
 */
export function useLatestRelease(platform: Platform): ReleaseState {
  const [state, setState] = useState<ReleaseState>({
    loading: true,
    error: false,
    release: null,
  })

  useEffect(() => {
    let cancelled = false
    setState({ loading: true, error: false, release: null })

    fetchLatestRelease(platform)
      .then((release) => {
        if (!cancelled) setState({ loading: false, error: false, release })
      })
      .catch(() => {
        if (!cancelled) setState({ loading: false, error: true, release: null })
      })

    return () => {
      cancelled = true
    }
  }, [platform])

  return state
}

export { RELEASES_PAGE }
