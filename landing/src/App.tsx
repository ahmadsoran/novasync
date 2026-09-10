import { Background } from './components/Background'
import { SkipLink } from './components/SkipLink'
import { Hero } from './components/Hero'
import { DatabasesSection } from './components/DatabasesSection'
import { FeaturesSection } from './components/FeaturesSection'
import { TaglineReveal } from './components/TaglineReveal'
import { AboutSection } from './components/AboutSection'
import { FaqSection } from './components/FaqSection'
import { FinalCta } from './components/FinalCta'
import { Footer } from './components/Footer'
import { usePlatform } from './hooks/usePlatform'
import { useLatestRelease } from './hooks/useLatestRelease'

/**
 * Root of the NovaSync landing page.
 *
 * Platform detection and the latest release are resolved once at the top level
 * so the hero and the final CTA share the same state. Sections are composed top
 * to bottom with no navbar (per user request); each animates in on scroll.
 *
 * @returns {JSX.Element} The full landing page.
 */
export default function App() {
  const platform = usePlatform()
  const release = useLatestRelease(platform)

  return (
    <>
      <SkipLink />
      <Background />
      <main id="main" className="relative z-10">
        <Hero platform={platform} release={release} />
        <DatabasesSection />
        <FeaturesSection />
        <TaglineReveal />
        <AboutSection />
        <FaqSection />
        <FinalCta platform={platform} release={release} />
      </main>
      <Footer />
    </>
  )
}
