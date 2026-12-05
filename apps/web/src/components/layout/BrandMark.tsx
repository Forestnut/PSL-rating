export const BrandMark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden>
    <circle cx="16" cy="16" r="12.5" fill="none" stroke="rgb(var(--accent))" strokeOpacity="0.5" strokeWidth="1" />
    <circle cx="16" cy="16" r="6" fill="none" stroke="rgb(var(--accent))" strokeWidth="1.2" />
    <path
      d="M16 1.5v6M16 24.5v6M1.5 16h6M24.5 16h6"
      stroke="rgb(var(--accent))"
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <circle cx="16" cy="16" r="1.6" fill="rgb(var(--accent))" />
  </svg>
);
