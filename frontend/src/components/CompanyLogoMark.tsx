"use client";

import { useState } from "react";

function getCompanyInitials(name?: string) {
  const words = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return "CO";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export default function CompanyLogoMark({
  logoUrl,
  companyName,
  size = 26,
  className = "",
}: {
  logoUrl?: string;
  companyName?: string;
  size?: number;
  className?: string;
}) {
  const normalizedUrl = String(logoUrl || "").trim();
  const [failedUrl, setFailedUrl] = useState("");
  const showImage = Boolean(normalizedUrl) && failedUrl !== normalizedUrl;

  return (
    <span
      className={`ib-company-logo-mark ${className}`.trim()}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={normalizedUrl}
          alt={companyName ? `${companyName} logo` : "Business logo"}
          onError={() => setFailedUrl(normalizedUrl)}
        />
      ) : (
        <span>{getCompanyInitials(companyName)}</span>
      )}
    </span>
  );
}
