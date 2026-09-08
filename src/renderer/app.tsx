import { createRoot } from 'react-dom/client';
import { App } from './app-shell';
import { TooltipProvider } from '@/components/ui/tooltip';
import '@fontsource/geist-sans/400.css';
import '@fontsource/geist-sans/500.css';
import '@fontsource/geist-sans/600.css';
import '@fontsource/geist-mono/400.css';
import '@fontsource/geist-mono/500.css';
import './styles/globals.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Missing #root');
}

createRoot(rootEl).render(
  <TooltipProvider>
    <App />
  </TooltipProvider>,
);
