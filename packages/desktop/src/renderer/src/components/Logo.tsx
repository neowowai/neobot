/** Two overlapping rings: you and your agent. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="12" cy="16" r="7.5" fill="none" stroke="var(--accent)" strokeWidth="2.6" />
      <circle cx="20" cy="16" r="7.5" fill="none" stroke="var(--accent)" strokeWidth="2.6" opacity="0.55" />
    </svg>
  );
}
