"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuthToken } from "@/lib/auth";
import { hasPermission, type UserRole } from "@/lib/rbac";
import {
  buildGlobalSearchResults,
  type GlobalSearchCategory,
  type GlobalSearchCustomer,
  type GlobalSearchInvoice,
  type GlobalSearchItem,
  type GlobalSearchPage,
  type GlobalSearchProduct,
  type GlobalSearchPurchase,
  type GlobalSearchSupplier,
} from "@/lib/globalSearch";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

type GlobalSearchModalProps = {
  onClose: () => void;
  userRole: UserRole;
  pages: GlobalSearchPage[];
};

const CATEGORY_ORDER: GlobalSearchCategory[] = [
  "Invoices",
  "Customers",
  "Products",
  "Suppliers",
  "Purchases",
  "Pages",
];

async function fetchCollection<T>(
  path: string,
  key: string,
  token: string,
  signal: AbortSignal
): Promise<T[]> {
  const response = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (!response.ok) return [];
  const data = await response.json().catch(() => null);
  return Array.isArray(data?.[key]) ? (data[key] as T[]) : [];
}

export default function GlobalSearchModal({
  onClose,
  userRole,
  pages,
}: GlobalSearchModalProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(() => Boolean(getAuthToken()));

  const [invoices, setInvoices] = useState<GlobalSearchInvoice[]>([]);
  const [customers, setCustomers] = useState<GlobalSearchCustomer[]>([]);
  const [products, setProducts] = useState<GlobalSearchProduct[]>([]);
  const [suppliers, setSuppliers] = useState<GlobalSearchSupplier[]>([]);
  const [purchases, setPurchases] = useState<GlobalSearchPurchase[]>([]);

  useEffect(() => {
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);

    const token = getAuthToken();
    if (!token) {
      return () => window.clearTimeout(focusTimer);
    }

    const controller = new AbortController();
    const tasks: Array<Promise<void>> = [];

    if (hasPermission(userRole, "sales:read")) {
      tasks.push(
        fetchCollection<GlobalSearchInvoice>("/invoices", "invoices", token, controller.signal).then(
          (rows) => {
            if (!controller.signal.aborted) setInvoices(rows);
          }
        )
      );
    }

    if (hasPermission(userRole, "customers:read")) {
      tasks.push(
        fetchCollection<GlobalSearchCustomer>("/customers", "customers", token, controller.signal).then(
          (rows) => {
            if (!controller.signal.aborted) setCustomers(rows);
          }
        )
      );
    }

    if (hasPermission(userRole, "inventory:read")) {
      tasks.push(
        fetchCollection<GlobalSearchProduct>("/products", "products", token, controller.signal).then(
          (rows) => {
            if (!controller.signal.aborted) setProducts(rows);
          }
        )
      );
    }

    if (hasPermission(userRole, "suppliers:read")) {
      tasks.push(
        fetchCollection<GlobalSearchSupplier>("/suppliers", "suppliers", token, controller.signal).then(
          (rows) => {
            if (!controller.signal.aborted) setSuppliers(rows);
          }
        )
      );
    }

    if (hasPermission(userRole, "purchases:read")) {
      tasks.push(
        fetchCollection<GlobalSearchPurchase>("/purchases", "purchases", token, controller.signal).then(
          (rows) => {
            if (!controller.signal.aborted) setPurchases(rows);
          }
        )
      );
    }

    Promise.allSettled(tasks).finally(() => {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    });

    return () => {
      window.clearTimeout(focusTimer);
      controller.abort();
    };
  }, [userRole]);

  const results = useMemo(
    () =>
      buildGlobalSearchResults({
        query,
        pages,
        invoices,
        customers,
        products,
        suppliers,
        purchases,
      }),
    [query, pages, invoices, customers, products, suppliers, purchases]
  );

  const grouped = useMemo(() => {
    const groups: Array<{ category: GlobalSearchCategory; items: Array<{ item: GlobalSearchItem; flatIndex: number }> }> = [];
    const byCategory = new Map<GlobalSearchCategory, GlobalSearchItem[]>();

    for (const item of results) {
      const list = byCategory.get(item.category);
      if (list) list.push(item);
      else byCategory.set(item.category, [item]);
    }

    let flatIndex = 0;
    for (const category of CATEGORY_ORDER) {
      const list = byCategory.get(category);
      if (!list?.length) continue;
      groups.push({
        category,
        items: list.map((item) => ({ item, flatIndex: flatIndex++ })),
      });
    }
    return groups;
  }, [results]);

  const flatItems = useMemo(
    () => grouped.flatMap((group) => group.items.map((entry) => entry.item)),
    [grouped]
  );

  const clampedIndex = flatItems.length
    ? Math.min(activeIndex, flatItems.length - 1)
    : 0;

  const selectItem = (item: GlobalSearchItem) => {
    onClose();
    if (item.searchTargetPath && item.searchTargetQuery !== undefined) {
      window.dispatchEvent(
        new CustomEvent("intellibill:search-query", {
          detail: {
            path: item.searchTargetPath,
            query: item.searchTargetQuery,
          },
        })
      );
    }
    router.push(item.href);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }

    if (!flatItems.length) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = flatItems[clampedIndex];
      if (chosen) selectItem(chosen);
    }
  };

  return (
    <div
      className="ib-search-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="ib-search-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Global search"
      >
        <div className="ib-search-input-row">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search invoices, customers, products, suppliers, or pages…"
            aria-label="Search invoices, customers, products, suppliers, or pages"
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              className="ib-search-clear"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              Clear
            </button>
          )}
          <kbd className="ib-search-esc">ESC</kbd>
        </div>

        <div className="ib-search-results" role="listbox" aria-label="Search results">
          {loading && !flatItems.length ? (
            <div className="ib-search-empty">Searching workspace records…</div>
          ) : flatItems.length === 0 ? (
            <div className="ib-search-empty">
              No matches found for &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.category} className="ib-search-group">
                <div className="ib-search-group-label">{group.category}</div>
                {group.items.map(({ item, flatIndex }) => {
                  const isActive = flatIndex === clampedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      className={`ib-search-option ${isActive ? "active" : ""}`}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => selectItem(item)}
                    >
                      <div className="ib-search-option-main">
                        <span className="ib-search-option-title">{item.title}</span>
                        <span className="ib-search-option-sub">{item.subtitle}</span>
                      </div>
                      {item.meta && (
                        <span className="ib-search-option-meta">{item.meta}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="ib-search-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> Navigate
          </span>
          <span>
            <kbd>↵</kbd> Open
          </span>
          <span>
            <kbd>ESC</kbd> Close
          </span>
          {loading && flatItems.length > 0 && (
            <span className="ib-search-sync">Updating records…</span>
          )}
        </div>
      </div>
    </div>
  );
}
