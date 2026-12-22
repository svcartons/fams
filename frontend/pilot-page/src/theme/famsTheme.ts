import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';

// FAMS website: the landing page's font, blue, ink and round shapes on Astryx parts.
const font = '"Anek Latin", system-ui, sans-serif';
export const famsTheme = defineTheme({
  name: 'fams-web',
  extends: neutralTheme,
  tokens: {
    '--font-family-body': font,
    '--font-family-heading': font,
    '--color-accent': '#1d4ed8',
    '--color-on-accent': '#ffffff',
    '--color-text-accent': '#1d4ed8',
    '--color-text-primary': '#1d1d1f',
    '--color-text-secondary': '#45454d',
    '--color-text-error': '#b42318',
    '--color-error': '#b42318',
    '--color-border-control': '#85858f',
    '--color-border-emphasized': '#85858f',
    '--font-size-base': '17px',
    '--font-size-sm': '15px',
    '--font-size-lg': '20px',
    '--color-error-muted': '#fdeaea',
    '--radius-element': '14px',
    '--radius-container': '28px',
    '--size-element-lg': '52px',
  },
  components: {
    'field-label': {base: {fontSize: '17px', fontWeight: '500'}},
    'field-status': {base: {fontSize: '15px'}},
    'text-input': {base: {fontSize: '17px'}},
    'text-area': {base: {fontSize: '17px'}},
    button: {
      base: {borderRadius: '99px', fontSize: '17px', fontWeight: '500'},
    },
  },
});
