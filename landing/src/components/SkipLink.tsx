/**
 * Keyboard accessibility skip link (skill B10). Hidden until focused, jumps
 * focus past the background to the main content for keyboard users.
 *
 * @returns {JSX.Element} The skip link anchor.
 */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-4 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
    >
      Skip to content
    </a>
  )
}
