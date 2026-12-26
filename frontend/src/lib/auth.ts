"use client";

import { normalizeRole, type UserRole } from "./rbac";

export const AUTH_TOKEN_KEY = "token";
export const AUTH_USER_KEY = "user";
export const AUTH_CHANGE_EVENT = "intellibill:auth-changed";

export type StoredUser = {
  _id?: string;
  id?: string;
  name?: string;
  email?: string;
  role?: UserRole;
  isActive?: boolean;
  permissions?: string[];
};

export function notifyAuthChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
  }
}

export function getAuthToken() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(AUTH_TOKEN_KEY);
}

export function clearAuthState() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
  notifyAuthChange();
}

export function getStoredUser(): StoredUser | null {
  if (typeof window === "undefined") return null;
  const storedUser = localStorage.getItem(AUTH_USER_KEY);

  if (!storedUser) {
    return null;
  }

  try {
    const parsed = JSON.parse(storedUser);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function getStoredUserName() {
  const user = getStoredUser();
  return typeof user?.name === "string" ? user.name : "";
}

export function getStoredUserRole(): UserRole {
  const user = getStoredUser();
  return normalizeRole(user?.role);
}
