import { Router, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import {
  normalizeCafeRegularCustomerDiscount,
  normalizeCafeRegularCustomerPhone,
  hasEmployeePricing,
} from "@mgl/types";
import {
  canAccessPosOrganization,
  requirePosUser,
  type AuthUser,
} from "./_shared";
import { getPosDiscountProfileType } from "./discount-profile";
import { createRetailEmployeeQuote, employeeUnitPrices } from "../../../services/pos-employee-pricing";

const router: ExpressRouter = Router();

const cleanName = (value: unknown) => String(value ?? "").trim();

const isDiscountProfileManager = (actor: AuthUser) =>
  actor.role === "ADMIN" ||
  actor.role === "SUPER_ADMIN" ||
  actor.orgRole === "OWNER" ||
  actor.orgRole === "ADMIN";

const resolveOrganizationId = (actor: AuthUser, value: unknown) => {
  const requested = String(value ?? "").trim();
  const organizationId = requested || actor.organizationId || "";
  return organizationId && canAccessPosOrganization(actor, organizationId)
    ? organizationId
    : null;
};

const serializeCustomer = <
  T extends {
    discountPercent: unknown;
    lastUsedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    _count?: { sales: number };
  },
>(
  customer: T,
) => ({
  ...customer,
  discountPercent: Number(customer.discountPercent),
  lastUsedAt: customer.lastUsedAt?.toISOString() ?? null,
  createdAt: customer.createdAt.toISOString(),
  updatedAt: customer.updatedAt.toISOString(),
  saleCount: customer._count?.sales ?? 0,
  _count: undefined,
});

router.post("/pos/employee-price-quotes", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    const organizationId = resolveOrganizationId(actor, req.body?.organizationId);
    if (!organizationId) return res.status(403).json({ message: "Байгууллагын эрх хүрэлцэхгүй." });
    const phone = normalizeCafeRegularCustomerPhone(req.body?.phone);
    const registerId: unknown = req.body?.registerId;
    const shiftId: unknown = req.body?.shiftId;
    if (!phone || typeof registerId !== "string" || typeof shiftId !== "string") {
      return res.status(400).json({ message: "Ажилтны утас, касс болон ээлж шаардлагатай." });
    }
    const quote = await prisma.$transaction((tx) => createRetailEmployeeQuote(tx,
      { organizationId, registerId, shiftId, cashierId: actor.id }, phone, req.body?.lines));
    return res.status(201).json(quote);
  } catch (error) {
    const known = error as { status?: number; message?: string };
    if (known.status) return res.status(known.status).json({ message: known.message });
    console.error("retail employee quote error", error);
    return res.status(500).json({ message: "Ажилтны үнийг баталгаажуулж чадсангүй." });
  }
});

router.post("/pos/cafe-regular-customers/lookup", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const organizationId = resolveOrganizationId(
      actor,
      req.body?.organizationId,
    );
    if (!organizationId) {
      return res.status(403).json({ message: "Байгууллагын эрх хүрэлцэхгүй" });
    }
    const profileType = await getPosDiscountProfileType(organizationId);
    if (!profileType) {
      return res
        .status(403)
        .json({ message: "Өөртөө үйлчлэх кассын горим идэвхгүй байна" });
    }

    const phone = normalizeCafeRegularCustomerPhone(req.body?.phone);
    if (!phone) {
      return res.status(400).json({ message: "Утасны дугаар 8 оронтой байна" });
    }

    const customer = await prisma.cafeRegularCustomer.findUnique({
      where: {
        organizationId_normalizedPhone_profileType: {
          organizationId,
          normalizedPhone: phone,
          profileType,
        },
      },
      select: {
        id: true,
        name: true,
        phone: true,
        normalizedPhone: true,
        profileType: true,
        discountPercent: true,
        employeeAtCost: true,
        isActive: true,
        lastUsedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!customer?.isActive) {
      return res.json({ found: false, phone });
    }

    const ids: unknown = req.body?.productIds;
    if (hasEmployeePricing(organizationId) && profileType === "EMPLOYEE" && ids !== undefined) {
      if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === "string" && id.length > 0)) {
        return res.status(400).json({ message: "Бүтээгдэхүүний жагсаалт буруу байна." });
      }
      const products = await prisma.product.findMany({
        where: { id: { in: ids }, organizationId, isActive: true, deletedAt: null },
        select: { id: true, name: true, price: true, costPrice: true },
      });
      if (products.length !== new Set(ids).size) {
        return res.status(409).json({ message: "Сагсны бүтээгдэхүүний бүртгэл өөрчлөгдсөн байна." });
      }
      return res.json({
        found: true, customer: { ...serializeCustomer(customer), employeePrices: employeeUnitPrices(products, customer.employeeAtCost) },
      });
    }
    return res.json({ found: true, customer: serializeCustomer(customer) });
  } catch (error) {
    const known = error as { status?: number; message?: string };
    if (known.status === 409) return res.status(409).json({ message: known.message });
    console.error("POST /pos/cafe-regular-customers/lookup error", error);
    return res
      .status(500)
      .json({ message: "Хөнгөлөлтийн бүртгэлийг шалгаж чадсангүй" });
  }
});

router.get("/pos/cafe-regular-customers", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    if (!isDiscountProfileManager(actor)) {
      return res
        .status(403)
        .json({ message: "Зөвхөн эзэмшигч эсвэл админ удирдана" });
    }

    const organizationId = resolveOrganizationId(
      actor,
      req.query.organizationId,
    );
    if (!organizationId) {
      return res.status(403).json({ message: "Байгууллагын эрх хүрэлцэхгүй" });
    }
    const profileType = await getPosDiscountProfileType(organizationId);
    if (!profileType) {
      return res
        .status(403)
        .json({ message: "Өөртөө үйлчлэх кассын горим идэвхгүй байна" });
    }

    const search = String(req.query.search ?? "")
      .trim()
      .slice(0, 80);
    const searchDigits = search.replace(/\D/g, "");
    const customers = await prisma.cafeRegularCustomer.findMany({
      where: {
        organizationId,
        profileType,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" as const } },
                ...(searchDigits
                  ? [{ normalizedPhone: { contains: searchDigits } }]
                  : []),
              ],
            }
          : {}),
      },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      take: 500,
      include: { _count: { select: { sales: true } } },
    });

    return res.json({
      customers: customers.map(serializeCustomer),
      total: customers.length,
    });
  } catch (error) {
    console.error("GET /pos/cafe-regular-customers error", error);
    return res
      .status(500)
      .json({ message: "Хөнгөлөлтийн бүртгэлүүдийг авахад алдаа гарлаа" });
  }
});

router.post("/pos/cafe-regular-customers", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    if (!isDiscountProfileManager(actor)) {
      return res
        .status(403)
        .json({ message: "Зөвхөн эзэмшигч эсвэл админ бүртгэнэ" });
    }

    const organizationId = resolveOrganizationId(
      actor,
      req.body?.organizationId,
    );
    if (!organizationId) {
      return res.status(403).json({ message: "Байгууллагын эрх хүрэлцэхгүй" });
    }
    const profileType = await getPosDiscountProfileType(organizationId);
    if (!profileType) {
      return res
        .status(403)
        .json({ message: "Өөртөө үйлчлэх кассын горим идэвхгүй байна" });
    }

    const name = cleanName(req.body?.name);
    const phone = normalizeCafeRegularCustomerPhone(req.body?.phone);
    const allowsCost = hasEmployeePricing(organizationId) && profileType === "EMPLOYEE";
    const requestedAtCost: unknown = req.body?.employeeAtCost;
    if (requestedAtCost !== undefined && (typeof requestedAtCost !== "boolean" || (requestedAtCost && !allowsCost))) {
      return res.status(400).json({ message: "Ажилтны үнийн төрөл буруу байна." });
    }
    const employeeAtCost = allowsCost && (requestedAtCost === true || (requestedAtCost === undefined && req.body?.discountPercent === undefined));
    const discountPercent = employeeAtCost ? 0 : normalizeCafeRegularCustomerDiscount(req.body?.discountPercent);
    if (name.length < 2 || name.length > 80) {
      return res
        .status(400)
        .json({ message: "Нэр 2-80 тэмдэгт байна" });
    }
    if (!phone) {
      return res.status(400).json({ message: "Утасны дугаар 8 оронтой байна" });
    }
    if (discountPercent === null) {
      return res.status(400).json({ message: "Хямдралын хувь 0-100 байна" });
    }

    const customer = await prisma.cafeRegularCustomer.create({
      data: {
        organizationId,
        profileType,
        name,
        phone,
        normalizedPhone: phone,
        employeeAtCost,
        discountPercent,
        createdById: actor.id,
      },
      include: { _count: { select: { sales: true } } },
    });
    return res.status(201).json(serializeCustomer(customer));
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") {
      return res
        .status(409)
        .json({ message: "Энэ утасны дугаар бүртгэлтэй байна" });
    }
    console.error("POST /pos/cafe-regular-customers error", error);
    return res
      .status(500)
      .json({ message: "Хөнгөлөлтийн бүртгэл хадгалж чадсангүй" });
  }
});

router.patch("/pos/cafe-regular-customers/:id", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    if (!isDiscountProfileManager(actor)) {
      return res
        .status(403)
        .json({ message: "Зөвхөн эзэмшигч эсвэл админ засна" });
    }

    const existing = await prisma.cafeRegularCustomer.findUnique({
      where: { id: String(req.params.id) },
    });
    if (
      !existing ||
      !canAccessPosOrganization(actor, existing.organizationId)
    ) {
      return res.status(404).json({ message: "Хөнгөлөлтийн бүртгэл олдсонгүй" });
    }
    const profileType = await getPosDiscountProfileType(
      existing.organizationId,
    );
    if (!profileType || existing.profileType !== profileType) {
      return res
        .status(403)
        .json({ message: "Энэ хөнгөлөлтийн бүртгэлийг засах эрхгүй байна" });
    }

    const data: {
      name?: string;
      phone?: string;
      normalizedPhone?: string;
      employeeAtCost?: boolean;
      discountPercent?: number;
      isActive?: boolean;
    } = {};
    if (req.body?.name !== undefined) {
      const name = cleanName(req.body.name);
      if (name.length < 2 || name.length > 80) {
        return res
          .status(400)
          .json({ message: "Нэр 2-80 тэмдэгт байна" });
      }
      data.name = name;
    }
    if (req.body?.phone !== undefined) {
      const phone = normalizeCafeRegularCustomerPhone(req.body.phone);
      if (!phone) {
        return res
          .status(400)
          .json({ message: "Утасны дугаар 8 оронтой байна" });
      }
      data.phone = phone;
      data.normalizedPhone = phone;
    }
    const requestedAtCost: unknown = req.body?.employeeAtCost;
    const allowsCost = hasEmployeePricing(existing.organizationId) && profileType === "EMPLOYEE";
    if (requestedAtCost !== undefined && (typeof requestedAtCost !== "boolean" || (requestedAtCost && !allowsCost))) {
      return res.status(400).json({ message: "Ажилтны үнийн төрөл буруу байна." });
    }
    if (requestedAtCost === true) {
      data.employeeAtCost = true;
      data.discountPercent = 0;
    } else if (req.body?.discountPercent !== undefined || (requestedAtCost === false && existing.employeeAtCost)) {
      const discountPercent = normalizeCafeRegularCustomerDiscount(
        req.body.discountPercent,
      );
      if (discountPercent === null) {
        return res.status(400).json({ message: "Хямдралын хувь 0-100 байна" });
      }
      data.discountPercent = discountPercent;
      if (allowsCost) data.employeeAtCost = false;
    }
    if (req.body?.isActive !== undefined) {
      if (typeof req.body.isActive !== "boolean") {
        return res
          .status(400)
          .json({ message: "isActive утга boolean байх ёстой" });
      }
      data.isActive = req.body.isActive;
    }

    const customer = await prisma.cafeRegularCustomer.update({
      where: { id: existing.id },
      data,
      include: { _count: { select: { sales: true } } },
    });
    return res.json(serializeCustomer(customer));
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") {
      return res
        .status(409)
        .json({ message: "Энэ утасны дугаар бүртгэлтэй байна" });
    }
    console.error("PATCH /pos/cafe-regular-customers/:id error", error);
    return res
      .status(500)
      .json({ message: "Хөнгөлөлтийн бүртгэлийг засаж чадсангүй" });
  }
});

export default router;
