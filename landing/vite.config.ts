import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Vite config for the NovaSync marketing landing page.
 *
 * `base` is set to the GitHub Pages project path so built assets resolve
 * correctly when served from https://ahmadsoran.github.io/novasync/.
 *
 * @returns {import('vite').UserConfig} Resolved Vite configuration.
 */
export default defineConfig({
  base: '/novasync/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    sourcemap: false,
  // Inline small assets to keep the Pages deploy tidy and fast.
    assetsInlineLimit: 4096,
  cssCodeSplit: false,
  chunkSizeWarningLimit: 900,
  rollupOptions: {
      output: {
        manualChunks: {
          motion: ['framer-motion'],
          icons: ['@phosphor-icons/react'],
        },
      },
    },
  },
})
