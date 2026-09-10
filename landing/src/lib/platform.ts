export type Platform = 'macos' | 'windows' | 'linux' | 'other'

/**
 * Detects the visitor's OS from the browser user agent. Prefers the modern
 * `navigator.userAgentData` API when available, falling back to string matching.
 *
 * Used to focus the hero download button on the user's platform.
 *
 * @returns {Platform} The detected platform, or 'other' if unknown.
 */
export function detectPlatform(): Platform {
  if (typeof navigator === 'undefined') return 'other'

  // Modern hint API (Chromium-based).
  const uaData = (navigator as Navigator & {
    userAgentData?: { platform?: string }
  }).userAgentData
  if (uaData?.platform) {
    const p = uaData.platform.toLowerCase()
    if (p.includes('mac')) return 'macos'
    if (p.includes('win')) return 'windows'
    if (p.includes('linux')) return 'linux'
  }

  const ua = navigator.userAgent.toLowerCase()
  // Android reports "linux" but is not a desktop target.
  if (ua.includes('android')) return 'other'
  if (ua.includes('mac')) return 'macos'
  if (ua.includes('win')) return 'windows'
  if (ua.includes('linux')) return 'linux'
  return 'other'
}

/** Human label for each platform, shown on the download button. */
export const PLATFORM_LABEL: Record<Platform, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  other: 'your platform',
}

/**
 * File-extension pattern used to match a release asset to a platform.
 * The first asset whose name ends with this suffix wins.
 */
export const PLATFORM_ASSET_SUFFIX: Record<Platform, string[]> = {
  // DMG preferred; zip is the universal macOS build.
  macos: ['.dmg', '.zip'],
  // NSIS setup exe preferred; fall back to Squirrel setup exe.
  windows: ['.exe'],
  // AppImage is the most portable; then deb; then rpm.
  linux: ['.AppImage', '.deb', '.rpm'],
  other: [],
}
