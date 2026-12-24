const paths = {
  play: <path d="M8 5.500v13l10.500-6.500z" fill="currentColor" />,
  pause: <path d="M7.500 6v12h2.500V6zM14 6v12h2.500V6z" fill="currentColor" />,
  previous: <path d="M18 6v12l-9-6zM6 6v12" fill="currentColor" />,
  next: <path d="M6 6v12l9-6zM18 6v12" fill="currentColor" />,
  shuffle: <path d="M3 7h4l9 10h5M3 17h4l2.500-2.800M13.500 9.800 16 7h5M18.500 4.500 21 7l-2.500 2.500M18.500 14.500 21 17l-2.500 2.500" />,
  repeat: <path d="M4 11V9q0-3 3-3h12M16.500 3.500 19 6l-2.500 2.500M20 13v2q0 3-3 3H5M7.500 20.500 5 18l2.500-2.500" />,
  repeatOne: <path d="M4 11V9q0-3 3-3h12M16.500 3.500 19 6l-2.500 2.500M20 13v2q0 3-3 3H5M7.500 20.500 5 18l2.500-2.500M11 10.500l1.500-1V15" />,
  volume: <path d="M4 10v4h3.500L12 18V6l-4.500 4zM15.500 9q2 3 0 6M18.500 6.500q4 5.500 0 11" />,
  muted: <path d="M4 10v4h3.500L12 18V6l-4.500 4zM16 10l4 4M20 10l-4 4" />,
  library: <path d="M5 5v14M9.500 5v14M14 5.500l4.500 13" />,
  settings: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5" />,
  playNext: <path d="M4 7h12M4 12h7M4 17h7M15 12v7l5.500-3.500z" />,
  queue: <path d="M4 5h16v5H4zM4 14.500h16M4 19h16" />,
  addToQueue: <path d="M4 7h16M4 12h9M4 17h7M17 13v7M13.500 16.500h7" />,
  remove: <path d="M7 7l10 10M17 7 7 17" />,
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth={2.75} />,
  addToPlaylist: <path d="M12 3.500a8.500 8.500 0 1 0 .1 0zM12 8v8M8 12h8" />,
  grip: <path d="M9 7h.01M15 7h.01M9 12h.01M15 12h.01M9 17h.01M15 17h.01" strokeWidth={2.5} />,
  check: <path d="M5 12.500l4.500 4.500L19 7.500" />,
  open: <path d="M6 9.500l6 6 6-6" />,
  back: <path d="M15 5l-7 7 7 7" />,
  inbox: <path d="M4 13l3-8h10l3 8v6H4zM4 13h5q0 3 3 3t3-3h5" />,
  sort: <path d="M7 5v14M3.500 15.500 7 19l3.500-3.500M13 7h7.500M13 12h5.500M13 17h3" />,
  search: <path d="M10.500 5a5.500 5.500 0 1 0 .1 0zM14.500 14.500l5 5" />,
  playlist: <path d="M4 7h16M4 12h9M4 17h7M19 18v-7l-3 1M17 19.500a2 1.500 0 1 0 0-.1" />,
  rename: <path d="M5 19l1-4L16 5l3 3L9 18zM14 7l3 3" />,
  theme: <path d="M12 3.500S5.500 10.500 5.500 15a6.500 5.500 0 0 0 13 0C18.500 10.500 12 3.500 12 3.500zM9 15.500q.5 2 3 2.300" />,
  mini: <path d="M4 5h16v14H4zM12 12.500h5v3.500h-5z" />,
  expand: <path d="M14 5h5v5M19 5l-6 6M10 19H5v-5M5 19l6-6" />,
  file: <path d="M9 18V6l9-2v12M9 18a2.500 2 0 1 1 0-.1M18 16a2.500 2 0 1 1 0-.1" />,
  delete: <path d="M5 7h14M10 7V4.500h4V7M7 7l1 12.500h8L17 7M10.500 11v5M13.500 11v5" />,
};

export type IconName = keyof typeof paths;

export function Icon({ name, className = "size-[22px]" }: { name: IconName; className?: string }) {
  return (
    <svg className={`block ${className} fill-none stroke-current stroke-[1.75]`} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}
