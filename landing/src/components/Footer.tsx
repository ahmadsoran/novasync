import { Lightning, GithubLogo } from '@phosphor-icons/react'

/** Footer navigation links (skill B10: privacy, terms, and a way back). */
const LINKS = [
  { label: 'Privacy', href: './privacy.html' },
  { label: 'Terms', href: './terms.html' },
  { label: 'GitHub', href: 'https://github.com/ahmadsoran/novasync' },
  { label: 'License (MIT)', href: 'https://github.com/ahmadsoran/novasync/blob/master/LICENSE' },
  { label: 'Releases', href: 'https://github.com/ahmadsoran/novasync/releases' },
] as const

/**
 * The site footer. With no navbar, the footer carries the legal and source
 * links plus the maker credit and a way back to the top.
 *
 * @returns {JSX.Element} The footer.
 */
export function Footer() {
  return (
    <footer className="border-border/60 border-t">
      <div className="mx-auto max-w-6xl px-6 py-12">
        <div className="flex flex-col items-start justify-between gap-8 sm:flex-row">
          {/* Brand */}
          <div className="max-w-sm">
            <div className="text-foreground flex items-center gap-2">
              <Lightning weight="fill" className="text-primary h-5 w-5" aria-hidden="true" />
              <span className="text-base font-semibold">NovaSync</span>
            </div>
            <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
              Sync cloud databases down to your local machine. Open source, MIT
              licensed, credentials encrypted on your device.
            </p>
          </div>

          {/* Links */}
          <nav aria-label="Footer" className="flex flex-wrap gap-x-8 gap-y-3">
            {LINKS.map((l) => (
              <a
                key={l.label}
                href={l.href}
                className="text-muted-foreground hover:text-foreground text-sm transition-colors duration-700 ease-fluid"
              >
                {l.label}
              </a>
            ))}
          </nav>
        </div>

        <div className="border-border/60 text-muted-foreground/70 mt-10 flex flex-col items-start justify-between gap-4 border-t pt-6 text-xs sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} NovaSync. MIT licensed.</p>
          <a
            href="https://github.com/ahmadsoran"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground inline-flex items-center gap-1.5 transition-colors duration-700 ease-fluid"
          >
            <GithubLogo weight="fill" className="h-3.5 w-3.5" aria-hidden="true" />
            Built by Ahmad Soran
          </a>
          <a href="#main" className="hover:text-foreground transition-colors duration-700 ease-fluid">
            Back to top
          </a>
        </div>
      </div>
    </footer>
  )
}
