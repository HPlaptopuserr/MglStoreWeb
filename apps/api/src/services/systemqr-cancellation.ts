export interface SystemQrCancellationResponse {
  status?: string;
  message?: string;
}

export class SystemQrCancellationError extends Error {
  readonly code = "QR_PROVIDER_CANCELLATION_UNCONFIRMED";

  constructor(
    readonly dynamic: SystemQrCancellationResponse,
    readonly legacy: SystemQrCancellationResponse,
    readonly retryAfterSeconds = 60,
  ) {
    super(
      `Minu Dynamic QR cancel failed (${dynamic.status || "unknown"}): ${dynamic.message || "Cancellation unconfirmed"}; legacy cancel failed (${legacy.status || "unknown"}): ${legacy.message || "Cancellation unconfirmed"}`,
    );
    this.name = "SystemQrCancellationError";
  }

  get publicMessage(): string {
    return `Minu QR цуцлалтыг баталгаажуулсангүй (${this.dynamic.status || "unknown"}/${this.legacy.status || "unknown"}). QR төлөгдөх боломжтой хэвээр байна. ${this.retryAfterSeconds} секундийн дараа төлөвийг шалгаж дахин оролдоно уу.`;
  }
}

const inFlight = new Map<string, Promise<void>>();
const failures = new Map<
  string,
  { error: SystemQrCancellationError; retryAt: number }
>();
const RETRY_DELAY_MS = 60_000;
const MAX_FAILURES = 1_000;

/** Coalesce browser/background cancellation without treating a failure as proof. */
export function runSystemQrCancellation(
  key: string,
  cancel: () => Promise<void>,
): Promise<void> {
  const active = inFlight.get(key);
  if (active) return active;
  const now = Date.now();
  for (const [failedKey, failure] of failures) {
    if (failure.retryAt <= now) failures.delete(failedKey);
  }
  const failure = failures.get(key);
  if (failure) {
    return Promise.reject(
      new SystemQrCancellationError(
        failure.error.dynamic,
        failure.error.legacy,
        Math.max(1, Math.ceil((failure.retryAt - now) / 1_000)),
      ),
    );
  }

  // Defer execution until the promise is registered, including synchronous errors.
  const request = Promise.resolve()
    .then(cancel)
    .catch((error: unknown) => {
      // A transport timeout cannot prove cancellation. Back off just as for an
      // explicit provider refusal so browser/background retries cannot fan out.
      const transportFailure =
        error instanceof Error &&
        (["TimeoutError", "AbortError"].includes(error.name) ||
          (error instanceof TypeError &&
            /fetch failed|network|failed to fetch/i.test(error.message)));
      const failure =
        error instanceof SystemQrCancellationError
          ? error
          : transportFailure
            ? new SystemQrCancellationError(
                { status: "NETWORK_UNAVAILABLE" },
                { status: "NOT_CONFIRMED" },
              )
            : null;
      if (failure) {
        if (failures.size >= MAX_FAILURES) {
          const oldest = failures.keys().next().value;
          if (oldest !== undefined) failures.delete(oldest);
        }
        failures.set(key, {
          error: failure,
          retryAt: Date.now() + RETRY_DELAY_MS,
        });
        throw failure;
      }
      throw error;
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, request);
  return request;
}
