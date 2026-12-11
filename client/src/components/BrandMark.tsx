export function BrandMark({ compact = false }: { compact?: boolean }) {
  const size = compact ? 28 : 32;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="6" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M8.5 13h15M16 7v18m0-12c-1.8 4.1-4.6 7-8.2 8.8m8.2-8.8c1.8 4.1 4.6 7 8.2 8.8"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
