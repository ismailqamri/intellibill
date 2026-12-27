"use client";

import { useSyncExternalStore } from "react";
import { AUTH_CHANGE_EVENT, getStoredUserRole } from "@/lib/auth";
import { canAccessRoute, hasPermission, type UserRole } from "@/lib/rbac";

function subscribe(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(AUTH_CHANGE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTH_CHANGE_EVENT, onStoreChange);
  };
}

function getClientSnapshot(): UserRole {
  return getStoredUserRole();
}

function getServerSnapshot(): UserRole {
  return "staff";
}

export function useCurrentRole(): UserRole {
  return useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
}

export function useHasPermission(permission: string): boolean {
  const role = useCurrentRole();
  return hasPermission(role, permission);
}

export function useCanAccessRoute(pathname: string): boolean {
  const role = useCurrentRole();
  return canAccessRoute(role, pathname);
}
