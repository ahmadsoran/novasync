import { motion } from 'framer-motion'

/**
 * Fixed full-page backdrop: flat black base, a faint futuristic grid, and two
 * blurred solid-color glow orbs (cyan = cloud, amber = local, matching the app).
 *
 * Per skill B4 backgrounds stay flat — the orbs are solid colors blurred with a
 * filter, not gradients. The orbs drift slowly to give the page a living feel.
 *
 * @returns {JSX.Element} The fixed background layer.
 */
export function Background() {
  return (
    <div
      aria-hidden="true"
      className="bg-grid fixed inset-0 -z-10 overflow-hidden bg-[#000000]"
    >
      {/* Cloud orb — cyan, top left. */}
      <motion.div
        className="glow-orb h-[40rem] w-[40rem] bg-cloud"
        style={{ top: '-12rem', left: '-10rem' }}
        animate={{ x: [0, 40, 0], y: [0, 30, 0] }}
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
      />
      {/* Local orb — amber, bottom right. */}
      <motion.div
        className="glow-orb h-[36rem] w-[36rem] bg-local"
        style={{ bottom: '-10rem', right: '-8rem' }}
        animate={{ x: [0, -36, 0], y: [0, -24, 0] }}
        transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
      />
      {/* Primary blue accent, center, very soft. */}
      <motion.div
        className="glow-orb h-[28rem] w-[28rem] bg-primary"
        style={{ top: '40%', left: '50%', x: '-50%', opacity: 0.18 }}
        animate={{ scale: [1, 1.12, 1] }}
        transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
      />
      {/* Vignette to keep text legible — a radial solid fade via box-shadow. */}
      <div
        className="absolute inset-0"
        style={{ boxShadow: 'inset 0 0 24rem 6rem #000000' }}
      />
    </div>
  )
}
