"use client";

import { useEffect } from "react";

/**
 * Syncs a page's local search input with `?q=` on mount and with live
 * global-search selection events when the user is already on that route.
 */
export function useGlobalSearchSync(
  targetPath: string,
  setSearch: (query: string) => void
) {
  useEffect(() => {
    const initialQuery = new URLSearchParams(window.location.search).get("q");
    if (initialQuery) {
      setSearch(initialQuery);
    }

    const handleGlobalSearch = (event: Event) => {
      const detail = (
        event as CustomEvent<{ path?: string; query?: string }>
      ).detail;
      if (detail?.path === targetPath && typeof detail.query === "string") {
        setSearch(detail.query);
      }
    };

    window.addEventListener("intellibill:search-query", handleGlobalSearch);
    return () => {
      window.removeEventListener(
        "intellibill:search-query",
        handleGlobalSearch
      );
    };
  }, [targetPath, setSearch]);
}
