export function operationHealthLabel(health: string, source?: string): string | null {
  if (health === "MANUAL") return "Гараар бүртгэнэ";
  if (health === "HEALTHY" && source === "HTTP_OBSERVATION") return "Сервертэй холбогдсон";
  if (health === "UNKNOWN") return "Ажиллагаа шалгагдаагүй";
  if (health === "UNPAIRED" || health === "DISCONNECTED") return "Төхөөрөмж холбогдоогүй";
  if (health === "CONNECTED") return "Төхөөрөмж холбогдсон";
  return null;
}

export function operationIssueText(code: string, detail: string): { title: string; action: string } {
  const issues: Record<string, { title: string; action: string }> = {
    CARD_APPROVED_SALE_MISSING: {
      title: "Төлбөр орсон, борлуулалт дуусаагүй",
      action: "Касс дээр өмнөх төлбөрөөр борлуулалтаа дуусгана. Дахин карт уншуулахгүй.",
    },
    CARD_PAYMENT_UNRESOLVED: {
      title: "Картын төлбөрийн хариу тодорхойгүй",
      action: "Касс дээр төлбөрийн төлөвийг шалгана. Хариу иртэл дахин төлбөр авахгүй.",
    },
    QR_PENDING: {
      title: "QR төлбөр хүлээж байна",
      action: "Касс дээр QR хүсэлтийн төлөвийг шалгана.",
    },
    QR_PAID_SALE_MISSING: {
      title: "QR төлбөр орсон, борлуулалт дуусаагүй",
      action: "Касс дээр өмнөх QR төлбөрөөр борлуулалтаа дуусгана.",
    },
    PAYMENT_UNRESOLVED: {
      title: "Терминалын өмнөх үйлдэл дуусаагүй",
      action: "Карт уншигчийн дэлгэц болон кассын төлбөрийн төлөвийг шалгана.",
    },
  };
  return issues[code] ?? { title: detail || "Үйлчилгээний тохиргоог шалгах шаардлагатай", action: "Дэлгэрэнгүй мэдээллийг нээж шалгана." };
}
