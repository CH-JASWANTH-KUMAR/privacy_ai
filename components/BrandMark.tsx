interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Original AgentKavach emblem: geometric security shield with a crisp
 * central intelligence spark and restrained blue-violet-cyan rim light.
 * Stays clear and recognizable down to 16px.
 */
export function BrandMark({ size = 24, className }: BrandMarkProps) {
  const gradId = `ak-rim-${size}`;
  const sparkId = `ak-spark-${size}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="3" x2="28" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6D8CFF" />
          <stop offset="52%" stopColor="#9673FF" />
          <stop offset="100%" stopColor="#58D8E8" />
        </linearGradient>
        <linearGradient id={sparkId} x1="11" y1="9" x2="21" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F4F5FA" />
          <stop offset="100%" stopColor="#58D8E8" />
        </linearGradient>
      </defs>
      <path
        d="M16 3.5L26 7.4V15.1C26 21.35 21.72 26.64 16 28.5C10.28 26.64 6 21.35 6 15.1V7.4L16 3.5Z"
        fill="#171922"
        stroke={`url(#${gradId})`}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M16 9.5L17.4 14.1L22 15.5L17.4 16.9L16 21.5L14.6 16.9L10 15.5L14.6 14.1L16 9.5Z"
        fill={`url(#${sparkId})`}
      />
    </svg>
  );
}
