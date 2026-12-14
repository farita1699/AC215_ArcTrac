// The colours of the live coaching view: the lines over the camera picture and
// the data panel beside it. On their own, so that a page that only shows a
// finished set in the same colours does not load the drawing code with them.

export const COLORS = {
  idle: '#e8eef6', // an arm that is in view but not measured
  arm: '#f6cf6b', // the measured arm: a warm gold that reads on a camera picture and on the dark panel
  target: '#34d3b4',
  near: '#ff9d45', // close to the limit: between the gold and the red
  limit: '#ff6b66',
  track: 'rgb(255 255 255 / 0.55)',
  outline: 'rgb(0 0 0 / 0.65)',
} as const
