import React from 'react';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@fontsource-variable/big-shoulders-display';
import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/500.css';
import '@fontsource/hanken-grotesk/600.css';
import '@fontsource/dm-mono/400.css';
import './styles/tokens.css';
import './styles/app.css';
import { MotionConfig } from 'motion/react';
import App from './App';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Theme theme={themes[defaultThemeSlug]}>
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    </Theme>
  </React.StrictMode>,
);
