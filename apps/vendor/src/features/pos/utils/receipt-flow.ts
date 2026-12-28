export function receiptAction({
  enabled,
  creditSale,
  alreadyIssued,
  recoveryPending,
}: {
  enabled: boolean;
  creditSale: boolean;
  alreadyIssued: boolean;
  recoveryPending: boolean;
}): "NONE" | "RECOVER" | "ASK_BUYER" {
  if (alreadyIssued) return "NONE";
  if (recoveryPending) return "RECOVER";
  return enabled && !creditSale ? "ASK_BUYER" : "NONE";
}
