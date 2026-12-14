// The colours of the live coaching view: the lines over the camera picture and
// the data panel beside it. On their own, so that a page that only shows a
// finished set in the same colours does not load the drawing code with them.

export const COLORS = {
  idle: '#ece7fa', // an arm that is in view but not measured
  arm: '#ffc24a', // the measured arm: a warm gold that reads on a camera picture and on the dark panel
  target: '#3dd6a8',
  near: '#ff8a4d', // close to the limit: between the gold and the rose
  limit: '#ff5c7a',
  track: 'rgb(255 255 255 / 0.55)',
  outline: 'rgb(0 0 0 / 0.65)',
} as const
