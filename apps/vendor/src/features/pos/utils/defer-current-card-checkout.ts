/** Release the cashier only after the original checkout is durable on the server. */
export async function deferCurrentCardCheckout<T>(options: {
  persist: () => Promise<T>;
  isCurrentCheckout: () => boolean;
  stopBrowserWait: () => void;
  detachCheckout: (record: T) => void;
}): Promise<void> {
  const record = await options.persist();
  if (!options.isCurrentCheckout()) return;
  // This stops browser polling only; the original bank request remains guarded.
  options.stopBrowserWait();
  options.detachCheckout(record);
}
