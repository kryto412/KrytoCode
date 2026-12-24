/** A K made of a typing cursor and a code bracket. The app icon in assets/ is the same drawing. */
export default function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="shrink-0">
      <path fill="currentColor" d="M10 9h10v46H10z" />
      <path fill="var(--logo)" d="M41 9h13L36.5 32 54 55H41L23.5 32z" />
    </svg>
  );
}
