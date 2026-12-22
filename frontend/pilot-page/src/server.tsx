import {renderToStaticMarkup} from 'react-dom/server';
import {Page, Styled, VIEWS} from './Page';

/** The page, then one hidden template for each state of the form. */
export function render(): string {
  const views = Object.entries(VIEWS).map(([name, view]) => {
    const html = renderToStaticMarkup(<Styled>{view}</Styled>);
    const inner = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</'));
    return `<template id="view-${name}">${inner}</template>`;
  });
  return renderToStaticMarkup(<Page />) + views.join('');
}
