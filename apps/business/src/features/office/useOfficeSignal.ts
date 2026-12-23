"use client";
import { useEffect, useRef } from "react";
/** Cancel pending saves when a dialog or company workspace unmounts. */
export function useOfficeSignal() {
  const scope = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => controller.abort();
  }, []);
  return () => scope.current?.signal;
}
