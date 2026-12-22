import {renderToStaticMarkup} from 'react-dom/server';
import {Theme} from '@astryxdesign/core/theme';
import {themes} from '../astryx-themes.js';
import Landing from './Landing';

export const render = () =>
  renderToStaticMarkup(
    <Theme theme={themes.fams}>
      <Landing />
    </Theme>,
  );
