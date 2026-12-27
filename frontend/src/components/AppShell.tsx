"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  clearAuthState,
  getAuthToken,
  getStoredUserName,
  getStoredUserRole,
  notifyAuthChange,
} from "@/lib/auth";
import {
  canAccessRoute,
  getUserInitials,
  hasPermission,
  normalizeRole,
  ROLE_LABELS,
  type UserRole,
} from "@/lib/rbac";
import CompanyLogoMark from "@/components/CompanyLogoMark";
import IntelliBillLogo from "@/components/IntelliBillLogo";
import GlobalSearchModal from "@/components/GlobalSearchModal";
import type { GlobalSearchPage } from "@/lib/globalSearch";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

const publicPaths = new Set(["/login", "/signup"]);

const navigation = [
  { label: "Dashboard", path: "/", icon: "dashboard" },
  { label: "Sales", path: "/sales", icon: "sales" },
  { label: "Credit Bills", path: "/credit-bills", icon: "credit" },
  { label: "Purchases", path: "/purchases", icon: "purchases" },
  { label: "Inventory", path: "/inventory", icon: "inventory" },
  { label: "Procurement", path: "/procurement", icon: "procurement" },
  { label: "Customers", path: "/customers", icon: "customers" },
  { label: "Suppliers", path: "/suppliers", icon: "suppliers" },
  { label: "Expenses", path: "/expenses", icon: "expenses" },
  { label: "Accounting", path: "/accounting", icon: "accounting" },
  { label: "Sales Prediction", path: "/sales-prediction", icon: "trending" },
  { label: "Reports", path: "/reports", icon: "reports" },
  { label: "WhatsApp Agent", path: "/whatsapp-agent", icon: "whatsapp" },
  { label: "WhatsApp Diagnostic", path: "/whatsapp-diagnostic", icon: "diagnostic" },
  { label: "WhatsApp Reminders", path: "/whatsapp", icon: "bell" },
  { label: "Users & Roles", path: "/users", icon: "shield" },
  { label: "Company Profile", path: "/settings", icon: "company" },
];

function Icon({ name }: { name: string }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    "aria-hidden": true,
  } as const;

  switch (name) {
    case "dashboard":
      return (
        <svg {...common}>
          <rect x="3" y="3" width="7" height="9" rx="1.5" />
          <rect x="14" y="3" width="7" height="5" rx="1.5" />
          <rect x="14" y="12" width="7" height="9" rx="1.5" />
          <rect x="3" y="16" width="7" height="5" rx="1.5" />
        </svg>
      );

    case "sales":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
          <path d="M8 9h2M8 13h8M8 17h5" />
        </svg>
      );

    case "credit":
      return (
        <svg {...common}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M2 10h20M6 15h5" />
        </svg>
      );

    case "purchases":
      return (
        <svg {...common}>
          <path d="M6 6h15l-1.5 9h-12z" />
          <path d="M6 6L5 3H2" />
          <circle cx="9" cy="20" r="1.5" />
          <circle cx="17" cy="20" r="1.5" />
        </svg>
      );

    case "inventory":
      return (
        <svg {...common}>
          <path d="M21 8l-9-5-9 5 9 5 9-5z" />
          <path d="M3 8v8l9 5 9-5V8" />
          <path d="M12 13v8" />
        </svg>
      );

    case "procurement":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <rect x="8" y="2" width="8" height="4" rx="1" />
          <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
          <path d="M9 12l2 2 4-4" />
          <path d="M9 17h6" />
        </svg>
      );

    case "customers":
      return (
        <svg {...common}>
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20c1-4 3.5-6 6.5-6s5.5 2 6.5 6" />
          <circle cx="18" cy="9" r="2.7" />
          <path d="M15.5 14c2.3.3 4 2 4.7 4.6" />
        </svg>
      );

    case "suppliers":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 17V5a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h1.3" />
          <path d="M8.7 17h6.6" />
          <path d="M14 9h4.5L22 13v3a1 1 0 0 1-1 1h-1.3" />
          <circle cx="6.5" cy="17" r="2.2" />
          <circle cx="17.5" cy="17" r="2.2" />
        </svg>
      );

    case "expenses":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5" />
          <path d="M16 14h5v-3h-5a1.5 1.5 0 0 0 0 3z" />
        </svg>
      );

    case "accounting":
      return (
        <svg {...common}>
          <path d="M12 2v20M17 5.5c0-1.9-2.2-3.5-5-3.5s-5 1.4-5 3.2 2.2 2.7 5 3.3 5 1.6 5 3.3-2.2 3.2-5 3.2-5-1.6-5-3.5" />
        </svg>
      );

    case "reports":
      return (
        <svg {...common}>
          <path d="M4 19V9M11 19V4M18 19v-6" />
          <path d="M2 19h20" />
        </svg>
      );

    case "trending":
      return (
        <svg {...common}>
          <path d="M3 17l6-6 4 4 8-8" />
          <path d="M14 7h7v7" />
        </svg>
      );

    case "settings":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2 3.4-.2-.1a1.7 1.7 0 0 0-1.9.3l-.2.1a1.7 1.7 0 0 0-.8 1.6V22h-4v-.3a1.7 1.7 0 0 0-.8-1.6l-.2-.1a1.7 1.7 0 0 0-1.9-.3l-.2.1-2-3.4.1-.1A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.4-1.1H3v-4h.2a1.7 1.7 0 0 0 1.4-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 2-3.4.2.1a1.7 1.7 0 0 0 1.9-.3l.2-.1A1.7 1.7 0 0 0 9.3 2V2h4v.3a1.7 1.7 0 0 0 .8 1.6l.2.1a1.7 1.7 0 0 0 1.9.3l.2-.1 2 3.4-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.4 1.1h.2v4h-.2A1.7 1.7 0 0 0 19.4 15z" />
        </svg>
      );

    case "collapse":
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M9 4v16" />
        </svg>
      );

    case "menu":
      return (
        <svg {...common}>
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      );

    case "search":
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="M21 21l-4.3-4.3" />
        </svg>
      );

    case "theme":
      return (
        <svg {...common}>
          <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" />
        </svg>
      );

    case "bell":
      return (
        <svg {...common}>
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
      );

    case "whatsapp":
      return (
        <svg
          {...common}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21z" />
          <path
            d="M8.3 9.6Q8.3 8.4 9.5 8.4H10.2Q10.6 8.4 10.8 8.8L11.3 10.2Q11.4 10.6 11.1 10.9L10.4 11.5Q11.0 13.0 12.5 13.6L13.1 12.9Q13.4 12.6 13.8 12.7L15.2 13.2Q15.6 13.4 15.6 13.8V14.5Q15.6 15.7 14.4 15.7Q8.3 15.7 8.3 9.6Z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      );

    case "diagnostic":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M7 12h2.5l1.5-4 2 8 1.5-4H17" />
        </svg>
      );

    case "company":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 21h18" />
          <path d="M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16" />
          <path d="M9 7h2M13 7h2M9 11h2M13 11h2" />
          <path d="M10 21v-5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5" />
        </svg>
      );

    case "shield":
      return (
        <svg {...common}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      );

    case "signout":
      return (
        <svg {...common}>
          <path d="M10 17l5-5-5-5" />
          <path d="M15 12H3" />
          <path d="M21 19V5a2 2 0 0 0-2-2h-7" />
        </svg>
      );

    default:
      return null;
  }
}

export default function AppShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [userName, setUserName] = useState("");
  const [userRole, setUserRole] = useState<UserRole>("staff");
  const [companyBrand, setCompanyBrand] = useState<{
    companyName: string;
    logoUrl: string;
  }>({ companyName: "", logoUrl: "" });

  useEffect(() => {
    const savedTheme = localStorage.getItem("intellibill-theme");

    if (savedTheme === "dark") {
      setDarkMode(true);
    }

    const savedCollapse = localStorage.getItem(
      "intellibill-sidebar-collapsed"
    );

    if (savedCollapse === "true") {
      setCollapsed(true);
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";

    localStorage.setItem(
      "intellibill-theme",
      darkMode ? "dark" : "light"
    );
  }, [darkMode]);

  useEffect(() => {
    setMobileOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (!isAuthorized || publicPaths.has(pathname)) return;
        event.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setSearchOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isAuthorized, pathname]);

  useEffect(() => {
    if (publicPaths.has(pathname)) {
      setIsAuthorized(false);
      setAuthChecking(false);
      return;
    }

    const token = getAuthToken();

    if (!token) {
      clearAuthState();
      setIsAuthorized(false);
      router.replace("/login");
      setAuthChecking(true);
      return;
    }

    setAuthChecking(true);
    setIsAuthorized(false);
    setUserName(getStoredUserName());
    setUserRole(getStoredUserRole());

    let cancelled = false;

    fetch(`${API_URL}/auth/me`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })
      .then(async (response) => {
        const data = await response.json().catch(() => null);

        if (!response.ok || !data?.success) {
          throw new Error("Your session has expired. Please sign in again.");
        }

        if (!cancelled && data.user) {
          localStorage.setItem("user", JSON.stringify(data.user));
          notifyAuthChange();
          setUserName(data.user.name || "");
          setUserRole(normalizeRole(data.user.role));
          setIsAuthorized(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          clearAuthState();
          setIsAuthorized(false);
          router.replace("/login");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAuthChecking(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pathname, router]);

  useEffect(() => {
    if (!isAuthorized || publicPaths.has(pathname)) {
      return;
    }

    const token = getAuthToken();
    if (!token) {
      return;
    }

    let cancelled = false;

    const loadCompanyBrand = () => {
      fetch(`${API_URL}/settings`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      })
        .then(async (response) => {
          const data = await response.json().catch(() => null);
          if (!cancelled && response.ok && data?.settings) {
            setCompanyBrand({
              companyName: String(data.settings.companyName || "").trim(),
              logoUrl: String(data.settings.logoUrl || "").trim(),
            });
          }
        })
        .catch(() => {
          // Keep shell resilient if settings cannot be loaded.
        });
    };

    loadCompanyBrand();

    const handleSettingsUpdated = (event: Event) => {
      const detail = (
        event as CustomEvent<{ companyName?: string; logoUrl?: string }>
      ).detail;
      if (detail) {
        setCompanyBrand({
          companyName: String(detail.companyName || "").trim(),
          logoUrl: String(detail.logoUrl || "").trim(),
        });
      } else {
        loadCompanyBrand();
      }
    };

    window.addEventListener(
      "intellibill:company-settings-updated",
      handleSettingsUpdated
    );
    return () => {
      cancelled = true;
      window.removeEventListener(
        "intellibill:company-settings-updated",
        handleSettingsUpdated
      );
    };
  }, [isAuthorized, pathname]);

  if (publicPaths.has(pathname)) {
    return <>{children}</>;
  }

  if (authChecking) {
    return (
      <div className="ib-app">
        <main className="ib-auth-loading">Loading IntelliBill...</main>
      </div>
    );
  }

  if (!isAuthorized) {
    return null;
  }

  const visibleNavigation = navigation.filter((item) =>
    canAccessRoute(userRole, item.path)
  );
  const searchablePages: GlobalSearchPage[] = [
    ...visibleNavigation.map((item) => ({
      label: item.label,
      path: item.path,
    })),
    ...(hasPermission(userRole, "sales:create")
      ? [
          {
            label: "New Invoice",
            path: "/sales/new",
            keywords: ["create invoice", "bill", "pos", "sale"],
          },
        ]
      : []),
  ];
  const routeAllowed = canAccessRoute(userRole, pathname);

  const active = navigation.find(
    (item) =>
      item.path === pathname ||
      (item.path !== "/" && pathname.startsWith(item.path + "/"))
  );

  const navigate = (path: string) => {
    router.push(path);

    if (window.innerWidth <= 900) {
      setMobileOpen(false);
    }
  };

  const toggleCollapse = () => {
    const next = !collapsed;

    setCollapsed(next);

    localStorage.setItem(
      "intellibill-sidebar-collapsed",
      String(next)
    );
  };

  const signOut = () => {
    clearAuthState();
    setIsAuthorized(false);
    setAuthChecking(true);
    setUserName("");
    router.replace("/login");
  };

  return (
    <div
      className={`ib-app ${
        collapsed ? "ib-sidebar-collapsed" : ""
      } ${mobileOpen ? "ib-mobile-open" : ""}`}
    >
      <aside className="ib-sidebar">
        <div className="ib-brand">
          <div className="ib-brand-mark">
            <IntelliBillLogo
              size={22}
              primaryColor="#FFFFFF"
              accentColor="#1F3A46"
            />
          </div>

          <div className="ib-brand-text">
            <b>IntelliBill</b>
            <span>Business Management</span>
          </div>
        </div>

        <nav className="ib-nav">
          {visibleNavigation.map((item) => (
            <button
              key={item.path}
              type="button"
              data-label={item.label}
              className={`ib-nav-link ${
                active?.path === item.path ? "active" : ""
              }`}
              onClick={() => navigate(item.path)}
            >
              <span className="ib-nav-icon">
                <Icon name={item.icon} />
              </span>

              <span className="ib-nav-label">
                {item.label}
              </span>
            </button>
          ))}
        </nav>

        <div className="ib-sidebar-foot">
          <button
            type="button"
            className="ib-collapse-btn ib-collapse-action"
            onClick={toggleCollapse}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <Icon name="collapse" />

            <span>
              {collapsed
                ? "Expand sidebar"
                : "Collapse sidebar"}
              </span>
            </button>

            <button
              type="button"
              className="ib-collapse-btn ib-signout-action"
              onClick={signOut}
              title="Sign out"
            >
              <Icon name="signout" />

              <span>Sign Out</span>
            </button>
          </div>
      </aside>

      {mobileOpen && (
        <button
          className="ib-sidebar-overlay"
          aria-label="Close menu"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <main className="ib-main">
        <header className="ib-topbar">
          <div className="ib-mobile-menu">
            <button
              className="ib-icon-btn"
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
            >
              <Icon name="menu" />
            </button>
          </div>

          <div className="ib-heading">
            <div className="ib-crumb">
              Workspace / {active?.label || "Dashboard"}
            </div>

            <div className="ib-page-title">
              {active?.label || "Dashboard"}
            </div>
          </div>

          <button
            type="button"
            className="ib-search"
            onClick={() => setSearchOpen(true)}
            aria-label="Search invoices, customers, products, and pages"
          >
            <Icon name="search" />
            <span>Search invoices, customers…</span>
            <kbd>Ctrl K</kbd>
          </button>

          <div className="ib-top-actions">
            {companyBrand.companyName &&
              (hasPermission(userRole, "settings:write") ? (
                <button
                  type="button"
                  className="ib-company-pill ib-company-pill-btn"
                  onClick={() => navigate("/settings")}
                  title={`Active business: ${companyBrand.companyName} (Open Company Profile)`}
                >
                  <CompanyLogoMark
                    logoUrl={companyBrand.logoUrl}
                    companyName={companyBrand.companyName}
                    size={24}
                  />
                  <span className="ib-company-pill-text">
                    <b>{companyBrand.companyName}</b>
                    <small>Active Business</small>
                  </span>
                </button>
              ) : (
                <div
                  className="ib-company-pill"
                  title={`Active business: ${companyBrand.companyName}`}
                >
                  <CompanyLogoMark
                    logoUrl={companyBrand.logoUrl}
                    companyName={companyBrand.companyName}
                    size={24}
                  />
                  <span className="ib-company-pill-text">
                    <b>{companyBrand.companyName}</b>
                    <small>Active Business</small>
                  </span>
                </div>
              ))}

            <button
              className="ib-icon-btn"
              type="button"
              title="Toggle theme"
              onClick={() => setDarkMode((value) => !value)}
            >
              <Icon name="theme" />
            </button>

            <button
              className="ib-icon-btn"
              type="button"
              title="Notifications"
            >
              <Icon name="bell" />
              <span className="ib-dot" />
            </button>

            <div className="ib-avatar">
              <div className="ib-avatar-circle">{getUserInitials(userName)}</div>

              <div>
                <div className="ib-avatar-name">
                  {userName || "IntelliBill User"}
                </div>

                <div className="ib-avatar-role">
                  {ROLE_LABELS[userRole]}
                </div>
              </div>
            </div>
          </div>
        </header>

        <div className="ib-content">
          {routeAllowed ? (
            children
          ) : (
            <section
              style={{
                maxWidth: 560,
                margin: "48px auto",
                padding: 28,
                borderRadius: 16,
                border: "1px solid var(--ib-line)",
                background: "var(--ib-surface)",
              }}
              role="alert"
            >
              <p
                style={{
                  fontSize: 11,
                  letterSpacing: 1.6,
                  fontWeight: 700,
                  color: "var(--ib-bad)",
                  margin: "0 0 8px",
                }}
              >
                ACCESS RESTRICTED (403)
              </p>
              <h2 style={{ margin: "0 0 10px", fontSize: 22 }}>
                Your role ({ROLE_LABELS[userRole]}) cannot access this section
              </h2>
              <p style={{ color: "var(--ib-ink-soft)", lineHeight: 1.6, margin: "0 0 20px" }}>
                This area requires elevated permissions. Contact an Administrator if you need
                access to {active?.label || pathname}.
              </p>
              <button
                type="button"
                onClick={() => navigate("/")}
                style={{
                  padding: "10px 16px",
                  borderRadius: 9,
                  border: "1px solid var(--ib-line)",
                  background: "var(--ib-primary)",
                  color: "var(--ib-primary-ink)",
                  cursor: "pointer",
                  font: "inherit",
                  fontSize: 13,
                }}
              >
                Return to Dashboard
              </button>
            </section>
          )}
        </div>
      </main>

      {searchOpen && (
        <GlobalSearchModal
          onClose={() => setSearchOpen(false)}
          userRole={userRole}
          pages={searchablePages}
        />
      )}
    </div>
  );
}
