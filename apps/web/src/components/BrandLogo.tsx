interface BrandLogoProps {
  size?: number;
  className?: string;
  /** Inherit the surrounding text color without a tile. */
  mono?: boolean;
}

/** A folded flight path: a dedicated mark for Pull Pilot. */
export function BrandLogo({ size = 28, className = '', mono = false }: BrandLogoProps) {
  return (
    <span className={className} aria-hidden="true" style={{
      width: size, height: size, flexShrink: 0, display: 'inline-flex',
      alignItems: 'center', justifyContent: 'center', borderRadius: Math.round(size * 0.26),
      background: mono ? 'transparent' : '#ad482b', color: mono ? 'inherit' : '#fffefa',
    }}>
      <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 24 24" fill="none">
        <path d="m3 10 18-7-7 18-3-8-8-3Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="m11 13 10-10M3 20l3-3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </span>
  );
}
