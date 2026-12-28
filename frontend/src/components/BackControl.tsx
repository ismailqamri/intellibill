"use client";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "./ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "./ui/hover-card";

export default function BackControl({ path }: { path: string }) {
  const router = useRouter();
  const fallback =
    path.startsWith("/invoices/") || path === "/sales/new" ? "/sales" : "/";
  return (
    <HoverCard openDelay={450}>
      <HoverCardTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="ib-back"
          aria-label="Back"
          onClick={() => {
            if (
              (window as Window & { navigation?: { canGoBack: boolean } })
                .navigation?.canGoBack ||
              (document.referrer.startsWith(location.origin + "/") &&
                history.length > 1)
            )
              router.back();
            else router.push(fallback);
          }}
        >
          <ArrowLeft />
          <span>Back</span>
        </Button>
      </HoverCardTrigger>
      <HoverCardContent className="w-auto text-sm" align="start">
        Return to the previous page
      </HoverCardContent>
    </HoverCard>
  );
}
