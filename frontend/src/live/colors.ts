// The colours of the live coaching view: the lines over the camera picture and
// the data panel beside it. On their own, so that a page that only shows a
// finished set in the same colours does not load the drawing code with them.

export const COLORS = {
  idle: '#e8eef6', // an arm that is in view but not measured
  arm: '#5aa9ff', // the measured arm: the app's blue, lightened for a camera picture
  target: '#34d3b4',
  near: '#f8b84a',
  limit: '#ff6b66',
  track: 'rgb(255 255 255 / 0.55)',
  outline: 'rgb(0 0 0 / 0.65)',
} as const
