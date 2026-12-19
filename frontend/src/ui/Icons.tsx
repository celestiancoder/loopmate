// Small decorative icons. Always hidden from screen readers: the visible label next to them is the name.
const common = {
  className: 'icon',
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  'aria-hidden': true,
  focusable: false,
} as const;

export function PlayIcon() {
  return (
    <svg {...common}>
      <path d="M4.5 2.6v10.8a.6.6 0 0 0 .9.5l8.4-5.4a.6.6 0 0 0 0-1L5.4 2.1a.6.6 0 0 0-.9.5z" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg {...common}>
      <rect x="3.5" y="2.5" width="3" height="11" rx="0.8" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="0.8" />
    </svg>
  );
}

export function StopIcon() {
  return (
    <svg {...common}>
      <rect x="3" y="3" width="10" height="10" rx="1.5" />
    </svg>
  );
}

export function UndoIcon() {
  return (
    <svg {...common} className="icon icon-line">
      <path d="M6 3.5 3 6.5l3 3M3.5 6.5H9a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  );
}

export function RedoIcon() {
  return (
    <svg {...common} className="icon icon-line">
      <path d="m10 3.5 3 3-3 3M12.5 6.5H7a3.5 3.5 0 0 0 0 7h3" />
    </svg>
  );
}

export function DownloadIcon() {
  return (
    <svg {...common} className="icon icon-line">
      <path d="M8 2.5v8M4.8 7.6 8 10.8l3.2-3.2M3 13.5h10" />
    </svg>
  );
}

export function UploadIcon() {
  return (
    <svg {...common} className="icon icon-line">
      <path d="M8 10.5v-8M4.8 5.4 8 2.2l3.2 3.2M3 13.5h10" />
    </svg>
  );
}

/** A page with a down arrow: "save a copy of the project as a file". */
export function FileDownIcon() {
  return (
    <svg {...common} className="icon icon-line">
      <path d="M9.5 2H4.5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5zM9.5 2v3h3M8 6.8v4.4M6.2 9.6 8 11.4l1.8-1.8" />
    </svg>
  );
}

// Outline icons for the app shell and the home page. Same rule: hidden from screen readers.
const line = { ...common, className: 'icon icon-line' } as const;

export function HomeIcon() {
  return (
    <svg {...line}>
      <path d="M2.5 7.2 8 2.5l5.5 4.7V13a.5.5 0 0 1-.5.5h-3V9.5h-4v4H3a.5.5 0 0 1-.5-.5z" />
    </svg>
  );
}

export function StudioIcon() {
  return (
    <svg {...line}>
      <path d="M3 5.5v5M6 3v10M9 5v6M12 6.5v3" />
    </svg>
  );
}

export function FolderIcon() {
  return (
    <svg {...line}>
      <path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V11.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />
    </svg>
  );
}

export function SparkIcon() {
  return (
    <svg {...line}>
      <path d="M8 2v3.2M8 10.8V14M2 8h3.2M10.8 8H14M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2" />
    </svg>
  );
}

export function UserIcon() {
  return (
    <svg {...line}>
      <circle cx="8" cy="5.5" r="2.6" />
      <path d="M2.8 13.5c.6-2.5 2.7-3.8 5.2-3.8s4.6 1.3 5.2 3.8" />
    </svg>
  );
}

/** [56.6] A compass: "Discover" (the public feed). */
export function CompassIcon() {
  return (
    <svg {...line}>
      <circle cx="8" cy="8" r="5.8" />
      <path d="m10.4 5.6-1.4 3.4-3.4 1.4 1.4-3.4z" />
    </svg>
  );
}

// [56.7] The fill is an inline style because `.icon-line` in theme.css sets `fill: none`, and a CSS rule
// beats an SVG fill attribute but not an inline style.

/** [56.7] A heart, filled when `filled` is true: the like button. */
export function HeartIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg {...line} style={filled ? { fill: 'currentColor' } : undefined}>
      <path d="M8 13.2S2.5 9.9 2.5 6.1A2.7 2.7 0 0 1 8 4.6a2.7 2.7 0 0 1 5.5 1.5c0 3.8-5.5 7.1-5.5 7.1z" />
    </svg>
  );
}

/** [56.7] A bookmark ribbon, filled when `filled` is true. */
export function BookmarkIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg {...line} style={filled ? { fill: 'currentColor' } : undefined}>
      <path d="M4.5 2.5h7v11L8 10.8l-3.5 2.7z" />
    </svg>
  );
}

export function SidebarIcon() {
  return (
    <svg {...line}>
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M6 3v10" />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg {...line}>
      <path d="M8 3.2v9.6M3.2 8h9.6" />
    </svg>
  );
}
