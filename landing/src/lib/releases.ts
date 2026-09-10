import type { Platform } from './platform'
import { PLATFORM_ASSET_SUFFIX } from './platform'

/** GitHub repo coordinates for the NovaSync desktop app. */
export const REPO = { owner: 'ahmadsoran', name: 'novasync' } as const

/** Fallback URL when no release/asset can be resolved. */
export const RELEASES_PAGE = `https://github.com/${REPO.owner}/${REPO.name}/releases/latest`

/** A single downloadable asset attached to a GitHub release. */
export interface ReleaseAsset {
  name: string
  url: string
  size: number
}

/** Resolved release info for the visitor's platform. */
export interface ResolvedRelease {
  tag: string
  asset: ReleaseAsset | null
  allAssets: ReleaseAsset[]
}

/**
 * Fetches the latest GitHub release and resolves the best asset for the
 * visitor's platform by matching file suffixes.
 *
 * @param {Platform} platform - The detected visitor platform.
 * @returns {Promise<ResolvedRelease>} The latest release with the matched asset (or null).
 * @throws {Error} When the GitHub API request fails.
 */
export async function fetchLatestRelease(
  platform: Platform,
): Promise<ResolvedRelease> {
  const res = await fetch(
    `https://api.github.com/repos/${REPO.owner}/${REPO.name}/releases/latest`,
    { headers: { Accept: 'application/vnd.github+json' } },
  )
  if (!res.ok) throw new Error(`GitHub API ${res.status}`)

  const data = (await res.json()) as {
    tag_name: string
    assets: { name: string; browser_download_url: string; size: number }[]
  }

  const allAssets: ReleaseAsset[] = (data.assets ?? []).map((a) => ({
    name: a.name,
    url: a.browser_download_url,
    size: a.size,
  }))

  // Match the preferred suffix for this platform, in priority order.
  const suffixes = PLATFORM_ASSET_SUFFIX[platform] ?? []
  let asset: ReleaseAsset | null = null
  for (const suffix of suffixes) {
    asset = allAssets.find((a) => a.name.toLowerCase().endsWith(suffix)) ?? null
    if (asset) break
  }

  return { tag: data.tag_name ?? 'latest', asset, allAssets }
}

/**
 * Formats a byte size as a human-readable string (e.g. "84.2 MB").
 *
 * @param {number} bytes - Size in bytes.
 * @returns {string} Human-readable size.
 */
export function formatSize(bytes: number): string {
  if (!bytes) return ''
  const mb = bytes / (1024 * 1024)
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`
  return `${mb.toFixed(1)} MB`
}
