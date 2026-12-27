interface IntelliBillLogoProps {
  size?: number;
  primaryColor?: string;
  accentColor?: string;
  paperColor?: string;
  curlShadowColor?: string;
  className?: string;
  decorative?: boolean;
}

export default function IntelliBillLogo({
  size = 28,
  primaryColor = "#213B48",
  accentColor = "#CE7A31",
  paperColor = "#FFFFFF",
  curlShadowColor = "#CBD2D6",
  className = "",
  decorative = true,
}: IntelliBillLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 160 160"
      fill="none"
      className={className}
      aria-hidden={decorative ? true : undefined}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "IntelliBill logo"}
    >
      {/* Copper dot of the 'i' */}
      <circle cx="38" cy="17" r="9.5" fill={accentColor} />

      {/* Outer 'B' frame (drawn before receipt so lower lobe tucks behind receipt edge) */}
      <path
        d="M60.5 26V11H90C114 11 126 22 126 36C126 50 114 61 90 61H80"
        stroke={primaryColor}
        strokeWidth="8.5"
        strokeLinecap="butt"
        strokeLinejoin="miter"
      />
      <path
        d="M90 61C116 61 131 73 131 91C131 108 116 117 98 117"
        stroke={primaryColor}
        strokeWidth="8.5"
        strokeLinecap="butt"
        strokeLinejoin="miter"
      />

      {/* Solid left stem & inner frame of 'i' */}
      <path
        d="M28 44C28 38.48 32.48 34 38 34H83V80H75V42H47V118H28V44Z"
        fill={primaryColor}
      />

      {/* Bottom curled roll loop */}
      <rect
        x="30"
        y="116"
        width="34"
        height="21"
        rx="10.5"
        fill={paperColor}
        stroke={primaryColor}
        strokeWidth="4.5"
      />

      {/* Inner curl shadow under the receipt arch */}
      <path
        d="M47 94C47 88 51.5 84 57 84H64V116H47V94Z"
        fill={curlShadowColor}
      />
      <path
        d="M47 116V94C47 88 51.5 84 57 84H64"
        stroke={primaryColor}
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1="47"
        y1="116"
        x2="63"
        y2="116"
        stroke={primaryColor}
        strokeWidth="3.5"
        strokeLinecap="round"
      />

      {/* Hanging receipt sheet with serrated bottom edge */}
      <path
        d="M57 84H100C105.5 84 110 88.5 110 94V150L104 144L98 150L92 144L86 150L80 144L74 150L68 144L62 150V94C62 88.5 59.8 84 57 84Z"
        fill={paperColor}
        stroke={primaryColor}
        strokeWidth="3.5"
        strokeLinejoin="round"
      />

      {/* Receipt text lines */}
      <rect x="72" y="100" width="27" height="3.6" rx="1.8" fill={primaryColor} />
      <rect x="72" y="109" width="27" height="3.6" rx="1.8" fill={primaryColor} />
      <rect x="72" y="118" width="15" height="3.6" rx="1.8" fill={primaryColor} />
      <rect x="88" y="129" width="11" height="3.6" rx="1.8" fill={primaryColor} />
    </svg>
  );
}
