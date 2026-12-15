import "../config/env";
import { prisma } from "@mgl/database";

export const NAMA_LOCAL_REGISTER = "local-nama-onboarding-retail";
export async function setupNamaLocalPos() {
  const url = new URL(process.env.DATABASE_URL || "");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    process.env.MGL_LOCAL_DEV !== "true"
  )
    throw new Error("Local database + MGL_LOCAL_DEV=true required");
  const org = await prisma.organization.findUnique({
    where: { slug: "nama" },
    include: {
      branches: {
        where: { deletedAt: null },
        orderBy: { createdAt: "asc" },
        take: 1,
      },
    },
  });
  if (!org || org.taxId !== "TEMP-1781261282787" || org.deletedAt)
    throw new Error("Expected local nama fixture organization not found");
  const branch = org.branches[0];
  if (!branch) throw new Error("Nama branch missing");
  const existing = await prisma.posRegister.findUnique({
    where: { id: NAMA_LOCAL_REGISTER },
  });
  if (existing && existing.organizationId !== org.id)
    throw new Error("Fixture id belongs to another organization");
  const register = await prisma.posRegister.upsert({
    where: { id: NAMA_LOCAL_REGISTER },
    create: {
      id: NAMA_LOCAL_REGISTER,
      organizationId: org.id,
      branchId: branch.id,
      name: "nama · LOCAL туршилтын касс",
      mode: "RETAIL",
      isActive: true,
      activationStatus: "APPROVED",
      qpayEnabled: true,
      cardEnabled: false,
      ebarimtEnabled: false,
    },
    update: {},
  });
  await prisma.siteSetting.upsert({
    where: { key: `pos-enabled-${org.id}` },
    create: { key: `pos-enabled-${org.id}`, value: "true" },
    update: { value: "true" },
  });
  return {
    organizationId: org.id,
    organizationName: org.name,
    registerId: register.id,
    branchId: branch.id,
    simulation: true,
  };
}
if (process.argv[1]?.endsWith("setup-nama-local-pos.ts")) {
  setupNamaLocalPos()
    .then((value) => console.log(JSON.stringify(value, null, 2)))
    .finally(() => prisma.$disconnect())
    .catch(() => {
      console.error("Local nama fixture setup failed");
      process.exitCode = 1;
    });
}
