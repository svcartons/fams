import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {themes} from '../astryx-themes.js';
import Landing from './Landing';
import './page.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Theme theme={themes.fams}>
      <Landing />
    </Theme>
  </StrictMode>,
);
