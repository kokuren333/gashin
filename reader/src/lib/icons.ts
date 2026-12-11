// Inline SVG icons (design-language-v4 §2): the one icon source. Single-colour stroke icons for tiles
// and navigation, one filled flame (milestone chip only). No colour lives here: icons take currentColor.
const s = (paths: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
export const ICON = {
  calendar: s('<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  timer: s('<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M9.5 2.5h5"/>'),
  shuffle: s('<path d="M3 7h3.5c2.5 0 3.8 1.3 5 3.2l1 1.6c1.2 1.9 2.5 3.2 5 3.2H21M3 17h3.5c1.6 0 2.7-.5 3.6-1.4M21 7h-3.5c-1.6 0-2.7.5-3.6 1.4"/><path d="M18 4l3 3-3 3M18 14l3 3-3 3"/>'),
  grid: s('<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>'),
  retry: s('<path d="M4.5 10a8 8 0 1 1 1.6 6"/><path d="M4 4.5V10h5.5"/>'),
  bookmark: s('<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>'),
  data: s('<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>'),
  info: s('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.1"/>'),
  flag: s('<path d="M5.5 21V4M5.5 4.5h11l-2 4 2 4h-11"/>'),
  list: s('<path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11M4.5 6.5v.1M4.5 12v.1M4.5 17.5v.1"/>'),
  arrow: s('<path d="M9 5.5l6.5 6.5L9 18.5"/>'),
  flame: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.4 1.5c.7 3.4 4.9 5.6 4.9 10.3 0 .9-.2 1.8-.5 2.5 1-.6 1.7-1.6 2-2.8 1.2 1.7 1.7 3.4 1.7 5A8.3 8.3 0 0 1 12 23a8.3 8.3 0 0 1-8.5-6.5c-.5-4.3 2.6-6.3 4-9.3.6 1.3.9 2.6.8 3.9 1.7-2.2 3.8-5.3 4.1-9.6z"/></svg>',
};
// Navigation (header / bottom nav): slightly lighter stroke, drawn at 22px.
const n = (paths: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
export const NAV_ICON = {
  home: n('<path d="M4 11.5 12 4l8 7.5"/><path d="M6.5 10v9h11v-9"/>'),
  practice: n('<path d="M4 20l4.2-1L20 7.2a2.1 2.1 0 0 0-3-3L5.2 16z"/><path d="M14.5 6.5l3 3"/>'),
  review: n('<path d="M4.5 10a8 8 0 1 1 1.6 6"/><path d="M4 4.5V10h5.5"/>'),
  search: n('<circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.5 15.5 20.5 20.5"/>'),
};
