import { prisma, type Prisma } from "@mgl/database";

/** Active organizations of every type share central procurement access.
 * This never grants warehouse management access or exposes internal stock.
 */
export async function procurementWarehouseWhere(
  organizationId: string,
): Promise<Prisma.WarehouseWhereInput> {
  const organization = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null, status: "ACTIVE" },
    select: { id: true },
  });
  if (!organization) return { id: { in: [] } };
  return {
    type: "CENTRAL",
    isActive: true,
    deletedAt: null,
  };
}

export async function canProcureFromWarehouse(
  organizationId: string,
  warehouseId: string,
): Promise<boolean> {
  const scope = await procurementWarehouseWhere(organizationId);
  return Boolean(
    await prisma.warehouse.findFirst({
      where: { AND: [scope, { id: warehouseId }] },
      select: { id: true },
    }),
  );
}
