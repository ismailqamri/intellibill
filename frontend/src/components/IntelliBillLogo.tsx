interface IntelliBillLogoProps {
  size?: number;
  primaryColor?: string;
  accentColor?: string;
  className?: string;
  decorative?: boolean;
}

export default function IntelliBillLogo({
  size = 24,
  primaryColor = "#1F3A46",
  accentColor = "#C77D33",
  className = "",
  decorative = true,
}: IntelliBillLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden={decorative ? true : undefined}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "IntelliBill logo"}
    >
      <rect x="12" y="23.5" width="9.5" height="30.5" rx="2.5" fill={primaryColor} />
      <rect x="12" y="10" width="9.5" height="9.5" rx="2.5" fill={accentColor} />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill={primaryColor}
        d="M25.5 12.5C25.5 11.12 26.62 10 28 10H40.5C46.3 10 50 13.9 50 20.25C50 26.6 46.3 30.5 40.5 30.5H28C26.62 30.5 25.5 29.38 25.5 28V12.5ZM33.5 17V23.5H39.5C41.7 23.5 43 22.2 43 20.25C43 18.3 41.7 17 39.5 17H33.5Z"
      />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill={primaryColor}
        d="M25.5 36C25.5 34.62 26.62 33.5 28 33.5H42C48.2 33.5 52 37.4 52 43.75C52 50.1 48.2 54 42 54H28C26.62 54 25.5 52.88 25.5 51.5V36ZM33.5 40.5V47H41C43.4 47 44.8 45.7 44.8 43.75C44.8 41.8 43.4 40.5 41 40.5H33.5Z"
      />
    </svg>
  );
}
