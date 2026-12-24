// The kind of device or window each platform has: plain shapes, since their
// logos aren't ours to draw.
const SHAPES = {
  linux: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 3 3-3 3M13 15h4" /></>,
  macos: <><rect x="5" y="5" width="14" height="10" rx="1.5" /><path d="M2.5 19h19" /></>,
  windows: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M14 6.5h.01M17.5 6.5h.01" /></>,
  phone: <><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></>,
};

export default function PlatformIcon({ id }) {
  return (
    <svg className="download-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {SHAPES[id] ?? SHAPES.phone}
    </svg>
  );
}
