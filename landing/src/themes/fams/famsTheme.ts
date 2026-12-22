import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';

// FAMS: the neutral theme with the FAMS blue as the accent, so primary buttons and links match the logo.
export const famsTheme = defineTheme({
  name: 'fams',
  extends: neutralTheme,
  tokens: {
    '--color-accent': ['#1d4ed8', '#3b82f6'],
    '--color-text-accent': ['#1d4ed8', '#60a5fa'],
  },
});
