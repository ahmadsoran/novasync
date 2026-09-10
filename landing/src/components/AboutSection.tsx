import { GithubLogo, XLogo, Globe } from '@phosphor-icons/react'
import { Reveal } from './Reveal'

/** Developer profile (pulled from the GitHub API, refine anytime). */
const DEVELOPER = {
  name: 'Ahmad Soran',
  role: 'Full-stack developer',
  location: 'Slemani, Kurdistan',
  company: 'netspot solutions',
  avatar: 'https://avatars.githubusercontent.com/u/69204257?v=4',
  bio: 'Full-stack developer from Kurdistan building developer tools that respect local data and stay out of the way.',
  links: [
    { label: 'GitHub', href: 'https://github.com/ahmadsoran', icon: GithubLogo },
    { label: 'X', href: 'https://twitter.com/Ahmadsorannn', icon: XLogo },
    { label: 'Website', href: 'https://www.ahmedsoran.dev', icon: Globe },
  ],
} as const

/**
 * The about section: who built NovaSync and why. The "why" copy below is a draft
 * (TODO: refine to your own voice and details).
 *
 * @returns {JSX.Element} The about section.
 */
export function AboutSection() {
  return (
    <section id="about" className="mx-auto max-w-6xl px-6 py-24">
      <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
        {/* Developer card */}
        <Reveal>
          <div className="border-border/60 bg-surface/60 rounded-3xl border p-8 backdrop-blur">
            <div className="flex items-center gap-4">
              <img
                src={DEVELOPER.avatar}
                alt={`${DEVELOPER.name} avatar`}
                width={72}
                height={72}
                loading="lazy"
                className="border-border/60 h-18 w-18 rounded-2xl border object-cover"
                style={{ height: '4.5rem', width: '4.5rem' }}
              />
              <div>
                <h3 className="text-foreground text-xl font-semibold">{DEVELOPER.name}</h3>
                <p className="text-muted-foreground text-sm">{DEVELOPER.role}</p>
                <p className="text-muted-foreground/70 font-mono text-xs">
                  {DEVELOPER.location} · {DEVELOPER.company}
                </p>
              </div>
            </div>
            <p className="text-muted-foreground mt-6 text-pretty leading-relaxed">
              {DEVELOPER.bio}
            </p>
            <div className="mt-6 flex gap-3">
              {DEVELOPER.links.map(({ label, href, icon: Icon }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${DEVELOPER.name} on ${label}`}
                  className="border-border/60 text-muted-foreground hover:text-foreground hover:bg-surface-hover inline-flex h-10 w-10 items-center justify-center rounded-xl border transition-all duration-700 ease-fluid active:translate-y-px"
                >
                  <Icon weight="fill" className="h-4 w-4" aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>
        </Reveal>

        {/* Why I built NovaSync */}
        <Reveal delay={0.1}>
          <p className="text-primary mb-3 font-mono text-xs uppercase tracking-widest">
            Why NovaSync
          </p>
          <h2 className="text-balance text-4xl font-semibold tracking-tight sm:text-5xl">
            Built because dump files were never the answer
          </h2>
          {/* TODO: refine this narrative in your own voice. */}
          <div className="text-muted-foreground mt-6 space-y-4 text-pretty text-lg leading-relaxed">
            <p>
              Every team I worked with had the same ritual. SSH into the cloud
              database, run a dump, copy the file down, restore it locally, and
              hope the schema matched. It was slow, it broke across engines, and
              it put credentials and data on whatever machine ran the dump.
            </p>
            <p>
              NovaSync is the tool I wanted instead. It streams rows straight from
              cloud to local, speaks eight engines natively, maps types when you
              mix them, and keeps every password encrypted on your own device with
              Electron safeStorage. No dump files, no scripts, no middle step.
            </p>
            <p>
              It is open source under MIT because developer tools like this should
              belong to the people who use them.
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  )
}
