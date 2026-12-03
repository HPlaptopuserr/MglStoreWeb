import { Badge, placeLabel, secondary } from "./ui";

export type AgreementRole = "OWNER" | "TENANT" | "RESIDENT";

export interface AgreementTemplate {
  role: AgreementRole;
  title: string;
  version: string;
  content: string;
}

export interface Agreement extends AgreementTemplate {
  id: string;
  householdId: string;
  buildingId: string;
  status: "PENDING" | "ACCEPTED" | "REVOKED";
  contentHash: string;
  associationName: string;
  building: string;
  entrance: string;
  unitNumber: string;
  residentName: string;
  issuedAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  acceptanceText: string;
}

export const agreementRoleLabels: Record<AgreementRole, string> = {
  OWNER: "Сууц өмчлөгч",
  TENANT: "Түрээслэгч",
  RESIDENT: "Бусад оршин суугч",
};

const agreementStatuses = {
  PENDING: { label: "Хүлээгдэж байна", tone: "warning" },
  ACCEPTED: { label: "Зөвшөөрсөн", tone: "success" },
  REVOKED: { label: "Цуцалсан", tone: "neutral" },
} as const;

export function AgreementStatus({ status }: Pick<Agreement, "status">) {
  const { tone, label } = agreementStatuses[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const agreementDate = new Intl.DateTimeFormat("mn-MN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Ulaanbaatar",
});

export function AgreementDocument({ agreement }: { agreement: Agreement }) {
  const acceptedAt = agreement.acceptedAt && agreementDate.format(new Date(agreement.acceptedAt));

  function download() {
    const copy = [
      agreement.title,
      `${agreement.associationName} · ${placeLabel(agreement)}`,
      `Оролцогч · ${agreement.residentName} (${agreementRoleLabels[agreement.role]})`,
      `Хувилбар · ${agreement.version}`,
      `Дугаар · ${agreement.id}`,
      "",
      agreement.content,
      "",
      `Зөвшөөрсөн огноо (Улаанбаатар) · ${acceptedAt}`,
      agreement.acceptanceText,
    ].join("\n");
    const url = URL.createObjectURL(new Blob([copy], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `soh-agreement-${agreement.id}.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold text-soh-muted">
        {agreement.associationName} · {placeLabel(agreement)} · Хувилбар {agreement.version}
      </p>
      <div className="whitespace-pre-wrap break-words rounded-xl bg-soh-canvas p-4 text-sm leading-6 text-soh-ink">
        {agreement.content}
      </div>
      {acceptedAt && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-emerald-700">Зөвшөөрсөн · {acceptedAt}</p>
          <button className={secondary} type="button" onClick={download}>
            Гэрээний хувь татах
          </button>
        </div>
      )}
    </div>
  );
}
