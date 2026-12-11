import { PosSetupWizard } from "@/features/pos-setup/PosSetupWizard";

export default async function PartnerPosSetupPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PosSetupWizard organizationId={id} />;
}
