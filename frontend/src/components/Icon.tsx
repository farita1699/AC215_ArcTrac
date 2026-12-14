import type { ReactNode } from 'react'

// Line icons on a 24 x 24 grid, drawn with the current text colour.
const PATHS = {
  home: (
    <>
      <path d="M3.5 10.5 12 3.5l8.5 7" />
      <path d="M5.5 9.5v10.5h13V9.5" />
      <path d="M10 20v-5.5h4V20" />
    </>
  ),
  record: (
    <>
      <rect x="3" y="6.5" width="12" height="11" rx="2.5" />
      <path d="m15 10.5 6-3v9l-6-3" />
    </>
  ),
  sessions: (
    <>
      <path d="M9 6.5h11M9 12h11M9 17.5h11" />
      <path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />
    </>
  ),
  health: (
    <>
      <path d="M12 19.5s-7-4.3-8.6-9C2.3 7.4 4.3 4.5 7.2 4.5c1.9 0 3.5 1 4.8 2.8 1.3-1.8 2.9-2.8 4.8-2.8 2.9 0 4.9 2.9 3.8 6-1.6 4.7-8.6 9-8.6 9Z" />
      <path d="M7 12h2.5l1.5-2.5 2 4.5 1.5-2H17" />
    </>
  ),
  chat: (
    <>
      <path d="M5.5 4.5h13A2 2 0 0 1 20.5 6.5v8a2 2 0 0 1-2 2H11l-4.5 3.5v-3.5h-1a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z" />
      <path d="M8 9.5h8M8 12.5h5" />
    </>
  ),
  guide: (
    <>
      <path d="M12 6.5C10.5 5.2 8 4.7 4 4.7v12.8c4 0 6.5.5 8 1.8 1.5-1.3 4-1.8 8-1.8V4.7c-4 0-6.5.5-8 1.8Z" />
      <path d="M12 6.5v12.8" />
    </>
  ),
  news: (
    <>
      <path d="M4 5h12.5v12a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2V5Z" />
      <path d="M16.5 9.5H20V17a2 2 0 0 1-1.5 1.9" />
      <path d="M7.5 9h5.5M7.5 12.5h5.5M7.5 16h3" />
    </>
  ),
  handbook: (
    <>
      <path d="M7 3.5h7l4 4v13H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Z" />
      <path d="M14 3.5v4h4" />
      <path d="M9.5 12.5h5.5M9.5 16h5.5" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-3.5 3.6-5.5 7-5.5s6.2 2 7 5.5" />
    </>
  ),
  patients: (
    <>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
      <path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8" />
      <path d="M17.5 14.8c1.9.6 3.1 2.2 3.5 4.7" />
    </>
  ),
  signout: (
    <>
      <path d="M10 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H10" />
      <path d="m15 8 4 4-4 4" />
      <path d="M19 12H9.5" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  arrowLeft: <path d="M19 12H5M11 6l-6 6 6 6" />,
  external: (
    <>
      <path d="M14 5h5v5" />
      <path d="m19 5-8 8" />
      <path d="M17 14v4.5H5.5V7H10" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  pause: <path d="M8.5 5.5v13M15.5 5.5v13" />,
  camera: (
    <>
      <path d="M4 8.5h3l1.5-2.5h7L17 8.5h3v10.5H4V8.5Z" />
      <circle cx="12" cy="13.5" r="3.2" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V5" />
      <path d="M7.5 9.5 12 5l4.5 4.5" />
      <path d="M5 15v4h14v-4" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4.5 21 19.5H3L12 4.5Z" />
      <path d="M12 10.5v4M12 17h.01" />
    </>
  ),
  sort: <path d="m8 9.5 4-4 4 4M8 14.5l4 4 4-4" />,
  sortUp: <path d="m7 14.5 5-5 5 5" />,
  sortDown: <path d="m7 9.5 5 5 5-5" />,
  expand: <path d="M4.5 9.5v-5h5M19.5 9.5v-5h-5M4.5 14.5v5h5M19.5 14.5v5h-5" />,
  shrink: <path d="M9.5 4.5v5h-5M14.5 4.5v5h5M9.5 19.5v-5h-5M14.5 19.5v-5h5" />,
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="2.6" />,
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.5h5V7" />
      <path d="m6.5 7 1 12.5h9l1-12.5" />
      <path d="M10 11v5M14 11v5" />
    </>
  ),
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof PATHS

export default function Icon({ name, size = 18, className = '' }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {PATHS[name]}
    </svg>
  )
}
