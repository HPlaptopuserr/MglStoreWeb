"use client";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { API } from "@/lib/api";
import type { SohRequest } from "./types";
export function useSohRequest(): SohRequest {
  const { authFetch } = useAuth();
  return useCallback(
    async <T>(path: string, init?: RequestInit): Promise<T> => {
      const response = await authFetch(`${API}/soh${path}`, {
        ...init,
        cache: "no-store",
      });
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          data &&
          typeof data === "object" &&
          "message" in data &&
          typeof data.message === "string"
            ? data.message
            : "Мэдээлэл авч чадсангүй. Дахин оролдоно уу.";
        throw new Error(message);
      }
      return data as T;
    },
    [authFetch],
  );
}
export function useSohLoad<T>(path: string) {
  const request = useSohRequest();
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    data: T | null;
    error: string;
  }>({ key: "", data: null, error: "" });
  const key = `${path}:${version}`;
  useEffect(() => {
    const controller = new AbortController();
    void request<T>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key, data, error: "" });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            key,
            data: null,
            error:
              cause instanceof Error
                ? cause.message
                : "Сүлжээний алдаа гарлаа.",
          });
      });
    return () => controller.abort();
  }, [path, key, request]);
  const refresh = useCallback(() => setVersion((current) => current + 1), []);
  return {
    data: result.key === key ? result.data : null,
    loading: result.key !== key,
    error: result.key === key ? result.error : "",
    refresh,
  };
}
