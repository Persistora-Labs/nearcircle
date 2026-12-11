import { useId } from 'react';
import { cx } from './primitives';

/** NearCircle mark: your circle (ring) with you (marigold dot) just beside it. */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  // Unique per instance: a gradient defined inside a hidden (display:none) SVG doesn't render elsewhere.
  const gid = `nc-g-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} aria-hidden>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#14a68c" />
          <stop offset="1" stopColor="#0c6a5d" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${gid})`} />
      <circle cx="29" cy="35" r="15" fill="none" stroke="#fff" strokeWidth="6" />
      <circle cx="43.5" cy="20.5" r="7.5" fill="#f5a524" stroke="#0c6a5d" strokeWidth="3" />
    </svg>
  );
}

export function Logo({ className, size = 30 }: { className?: string; size?: number }) {
  return (
    <span className={cx('inline-flex items-center gap-2', className)}>
      <LogoMark size={size} />
      <span className="text-[19px] font-extrabold tracking-tight">
        Near<span className="text-brand">Circle</span>
      </span>
    </span>
  );
}
