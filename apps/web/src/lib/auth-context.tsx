"use client";
import { requestWithSession } from "./auth-request";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { LogoutSuccessOverlay } from "@/components/molecules/LogoutSuccessOverlay";
import { API_BASE } from "./api";

export type AuthAddress = {
  id: string;
  label?: string;
  fullAddress: string;
  city?: string;
  district?: string;
  khoroo?: string;
  entrance?: string;
  apartment?: string;
  lat?: number | null;
  lng?: number | null;
  isDefault?: boolean;
};

export type AuthOrganization = {
  id: string;
  name: string;
  slug?: string | null;
  logoUrl?: string | null;
  role: string;
  isPrimary?: boolean;
  capabilities?: string[];
  type?: string | null;
  status?: string | null;
  isVerified?: boolean;
};

export type AuthUser = {
  id: string;
  email: string | null;
  role: string;
  isPrime?: boolean;
  membership?: {
    active: boolean;
    badge: "MEMBER" | "NONE";
    paidAt: string | null;
    startedAt: string | null;
    expiresAt: string | null;
    discountPhone: string | null;
    phoneDiscountEligible: boolean;
  };
  fullName?: string;
  phone?: string | null;
  avatarUrl?: string | null;
  termsAcceptedAt?: string | null;
  marketingConsent?: boolean;
  addresses?: AuthAddress[];
  defaultAddress?: AuthAddress | null;
  orgRole?: string | null;
  organizationId?: string | null;
  organizationName?: string | null;
  organizations?: AuthOrganization[];
};

type AuthResponsePayload = {
  message?: string;
  accessToken?: string;
  user?: AuthUser;
  requiresEmailOtp?: boolean;
  challengeToken?: string;
  emailMasked?: string;
  expiresIn?: number;
};

export type LoginResult = {
  requiresEmailOtp?: boolean;
  challengeToken?: string;
  emailMasked?: string;
  expiresIn?: number;
};

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (
    identifier: string,
    password: string,
    options?: { otpCode?: string; challengeToken?: string },
  ) => Promise<LoginResult | void>;
  register: (
    fullName: string,
    identifier: string,
    password: string,
    options?: { verifyMnSessionId?: string },
  ) => Promise<void>;
  logout: () => void;
  updateUser: (data: Partial<AuthUser>) => void;
  refreshUser: () => Promise<void>;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const AUTH_TOKEN_KEY = "mgl_web_access_token";
const AUTH_USER_KEY = "mgl_web_user";
const FRIENDLY_AUTH_ERROR = "Серверээс буруу хариу ирлээ. API тохиргоогоо шалгаад дахин оролдоно уу.";

async function readAuthPayload(res: Response): Promise<AuthResponsePayload> {
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return res.json().catch(() => ({}));
  }

  await res.text().catch(() => "");
  return { message: FRIENDLY_AUTH_ERROR };
}

function takeSohHandoff(): { code: string; account: string | null } | null {
  const { pathname, search, hash } = window.location;
  if (
    (pathname !== "/soh" && pathname !== "/soh/") ||
    !navigator.userAgent.includes("MGLStoreApp/") ||
    !hash.startsWith("#handoff=")
  ) {
    return null;
  }
  window.history.replaceState(window.history.state, "", pathname + search);
  const params = new URLSearchParams(hash.slice(1));
  return { code: params.get("handoff") ?? "", account: params.get("account") };
}

function readStoredUser(): AuthUser | null {
  const raw = localStorage.getItem(AUTH_USER_KEY);
  if (!raw || !getToken()) return null;
  try {
    const parsed = JSON.parse(raw) as AuthUser;
    return parsed?.id ? parsed : null;
  } catch {
    localStorage.removeItem(AUTH_USER_KEY);
    return null;
  }
}

async function exchangeSohHandoff(code: string): Promise<AuthResponsePayload | null> {
  if (!code) return null;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`${API_BASE}/auth/web/soh-handoff/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
      signal: controller.signal,
    });
    return response.ok ? await readAuthPayload(response) : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(AUTH_TOKEN_KEY);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [logoutNoticeVisible, setLogoutNoticeVisible] = useState(false);
  const logoutNoticeTimerRef = useRef<number | null>(null);
  const sohHandoff = useRef<{
    account: string | null;
    response: Promise<AuthResponsePayload | null>;
  } | null>(null);

  useEffect(() => {
    const handoff = takeSohHandoff();
    if (handoff) {
      sohHandoff.current = {
        account: handoff.account,
        response: exchangeSohHandoff(handoff.code),
      };
    }

    let active = true;
    const loadSession = async () => {
      const pending = sohHandoff.current;
      const session = pending ? await pending.response : null;
      if (!active) return;
      const storedUser = readStoredUser();
      if (session?.accessToken && session.user && session.user.id === pending?.account) {
        localStorage.setItem(AUTH_TOKEN_KEY, session.accessToken);
        setUser(session.user);
      } else if (!pending || storedUser?.id === pending.account) {
        setUser(storedUser);
      } else {
        // A stale session from a different resident must stay signed out.
        localStorage.removeItem(AUTH_TOKEN_KEY);
        localStorage.removeItem(AUTH_USER_KEY);
      }
      setLoading(false);
    };
    void Promise.resolve().then(loadSession);
    return () => { active = false; };
  }, []);

  // Preserve the stored session until hydration or handoff completes.
  useEffect(() => {
    if (loading) return;
    if (user) {
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(AUTH_USER_KEY);
    }
  }, [loading, user]);

  useEffect(
    () => () => {
      if (logoutNoticeTimerRef.current !== null) {
        window.clearTimeout(logoutNoticeTimerRef.current);
      }
    },
    [],
  );

  const authFetch = useCallback(async (url: string, init?: RequestInit): Promise<Response> => {
    return requestWithSession(url, init, {
      getToken,
      onUnauthorized: () => {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        localStorage.removeItem(AUTH_USER_KEY);
        setUser(null);
      },
    });
  }, []);

  const login = useCallback(async (
    identifier: string,
    password: string,
    options?: { otpCode?: string; challengeToken?: string },
  ) => {
    const isEmail = identifier.includes("@");
    const payload = isEmail
      ? { email: identifier.trim(), password: password.trim() }
      : { phone: identifier.trim(), password: password.trim() };

    const res = await fetch(`${API_BASE}/auth/web/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...payload,
        ...(options?.otpCode ? { otpCode: options.otpCode } : {}),
        ...(options?.challengeToken ? { challengeToken: options.challengeToken } : {}),
      }),
    });

    const data = await readAuthPayload(res);
    if (!res.ok) throw new Error(data?.message || "Нэвтрэхэд алдаа гарлаа.");

    if (data.requiresEmailOtp) {
      return {
        requiresEmailOtp: true,
        challengeToken: data.challengeToken,
        emailMasked: data.emailMasked,
        expiresIn: data.expiresIn,
      };
    }

    localStorage.setItem(AUTH_TOKEN_KEY, data.accessToken || "");
    setUser(data.user || null);
  }, []);

  const register = useCallback(async (
    fullName: string,
    identifier: string,
    password: string,
    options?: { verifyMnSessionId?: string },
  ) => {
    if (!options?.verifyMnSessionId) {
      throw new Error("Бүртгэл үүсгэхийн тулд утасны баталгаажуулалт шаардлагатай.");
    }

    const res = await fetch(`${API_BASE}/auth/web/verify-mn/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: identifier.trim(),
        password: password.trim(),
        fullName: fullName.trim(),
        mode: "register",
        sessionId: options.verifyMnSessionId,
      }),
    });

    const data = await readAuthPayload(res);
    if (!res.ok) throw new Error(data?.message || "Бүртгүүлэхэд алдаа гарлаа.");

    localStorage.setItem(AUTH_TOKEN_KEY, data.accessToken || "");
    setUser(data.user || null);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
    setUser(null);

    if (logoutNoticeTimerRef.current !== null) {
      window.clearTimeout(logoutNoticeTimerRef.current);
    }
    setLogoutNoticeVisible(true);
    logoutNoticeTimerRef.current = window.setTimeout(() => {
      setLogoutNoticeVisible(false);
      logoutNoticeTimerRef.current = null;
    }, 2600);
  }, []);

  const updateUser = useCallback((data: Partial<AuthUser>) => {
    setUser((prev) => (prev ? { ...prev, ...data } : null));
  }, []);

  const refreshUser = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setUser(null);
      return;
    }
    try {
      const res = await authFetch(`${API_BASE}/auth/me`);
      if (res.ok && getToken() === token && (res.headers.get("content-type") || "").includes("application/json")) {
        const data = await res.json();
        if (getToken() === token) setUser(data);
      }
    } catch {
      // Keep the current session during temporary connection failures.
    }
  }, [authFetch]);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, updateUser, refreshUser, authFetch }}>
      {children}
      <LogoutSuccessOverlay visible={logoutNoticeVisible} />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
