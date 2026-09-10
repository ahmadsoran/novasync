import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Geist typefaces — match the NovaSync desktop app for visual continuity.
import '@fontsource/geist-sans/400.css'
import '@fontsource/geist-sans/500.css'
import '@fontsource/geist-sans/600.css'
import '@fontsource/geist-mono/400.css'
import '@fontsource/geist-mono/500.css'

import App from './App'
import './styles/globals.css'

/**
 * Mounts the NovaSync landing page into the #root element.
 * StrictMode surfaces side-effect bugs during development.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
