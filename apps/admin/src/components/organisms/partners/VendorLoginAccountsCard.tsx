"use client";

import { canBecomeVendorOwner } from "./vendor-owner-policy";
import { VendorOwnerDialog } from "./VendorOwnerDialog";

import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Check,
  ChevronDown,
  Search,
  Copy,
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  PencilLine,
  Phone,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  UserMinus,
  UserRound,
  X,
} from "lucide-react";
import { API, adminFetch } from "@/lib/api";
import { VendorLoginContextOverview } from "./VendorLoginContextOverview";
import { VendorLoginGrantDialog } from "./VendorLoginGrantDialog";
import {
  assignableVendorLoginRoles,
  type PartnerForLoginAccounts,
  type PersonalAccountOption,
  type VendorLoginMember,
  type VendorLoginRole,
  vendorLoginRoleLabel,
} from "./vendor-login-types";

type Props = {
  partner: PartnerForLoginAccounts;
  initialGrantOpen?: boolean;
  onMembersUpdated: (members: VendorLoginMember[]) => void;
};

const isValidEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

const normalizePhoneInput = (value: string) => {
  const digits = value.replace(/[^\d]/g, "");
  return digits.startsWith("976") && digits.length === 11
    ? digits.slice(3)
    : digits;
};

type MemberResponse = {
  message?: string;
  error?: string;
  userId?: string;
  memberId?: string;
  role?: VendorLoginRole;
  email?: string;
  fullName?: string;
  members?: VendorLoginMember[];
  tempPassword?: string;
  inviteLink?: string;
  grantedUserId?: string;
};
async function readJsonResponse(response: Response) {
  const responseText = await response.text().catch(() => "");
  let data: MemberResponse | null = null;
  try {
    data = responseText ? (JSON.parse(responseText) as MemberResponse) : null;
  } catch {}
  return { data, responseText };
}

function getInitials(member: VendorLoginMember) {
  const base = member.fullName || member.email || "?";
  return base
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function FieldLine({
  icon,
  label,
  value,
  muted,
}: {
  icon: ReactNode;
  label: string;
  value?: string | null;
  muted?: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <div className="mb-1 flex min-w-0 items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p
        className="truncate text-sm font-bold text-slate-900"
        title={value || undefined}
      >
        {value || (
          <span className="text-slate-400">{muted || "Оруулаагүй"}</span>
        )}
      </p>
    </div>
  );
}

function loginState(
  member: VendorLoginMember,
): "READY" | "WAITING" | "INACTIVE" {
  if (!member.isActive || member.memberActive === false) return "INACTIVE";
  return (member.canLogin ??
    Boolean(member.hasPassword && (member.email || member.phone)))
    ? "READY"
    : "WAITING";
}
function MemberStatusPill({ member }: { member: VendorLoginMember }) {
  const state = loginState(member);
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${state === "READY" ? "bg-emerald-50 text-emerald-700" : state === "WAITING" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-500"}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {state === "READY"
        ? "Нэвтрэхэд бэлэн"
        : state === "WAITING"
          ? "Тохируулга дутуу"
          : "Идэвхгүй"}
    </span>
  );
}

export function VendorLoginAccountsCard({
  partner,
  onMembersUpdated,
  initialGrantOpen = false,
}: Props) {
  const members = partner.members ?? [];
  const primaryOwner = useMemo(
    () => members.find((member) => member.role === "OWNER"),
    [members],
  );
  const memberUserIds = useMemo(
    () => members.map((member) => member.userId),
    [members],
  );
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [roleDrafts, setRoleDrafts] = useState<Record<string, string>>({});
  const [ownerCandidate, setOwnerCandidate] =
    useState<VendorLoginMember | null>(null);
  const [ownerError, setOwnerError] = useState("");
  const [ownerNotice, setOwnerNotice] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [tempPasswords, setTempPasswords] = useState<Record<string, string>>(
    {},
  );
  const [inviteLinks, setInviteLinks] = useState<Record<string, string>>({});
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, boolean>>(
    {},
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [grantOpen, setGrantOpen] = useState(initialGrantOpen);
  useEffect(() => {
    if (initialGrantOpen) setGrantOpen(true);
  }, [initialGrantOpen]);
  const [grantError, setGrantError] = useState("");
  const [grantNotice, setGrantNotice] = useState("");
  const [selectedAccount, setSelectedAccount] =
    useState<PersonalAccountOption | null>(null);
  const [editingPhoneUserId, setEditingPhoneUserId] = useState<string | null>(
    null,
  );
  const [phoneDrafts, setPhoneDrafts] = useState<Record<string, string>>({});
  const [phoneErrors, setPhoneErrors] = useState<Record<string, string>>({});
  const [phoneNotice, setPhoneNotice] = useState("");
  const [grantForm, setGrantForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    role: (members.length === 0 ? "OWNER" : "ADMIN") as VendorLoginRole,
  });

  const copyText = async (text: string, key: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const resetPassword = async (member: VendorLoginMember) => {
    if (
      !confirm(
        `${member.fullName || member.email} хэрэглэгчийн нууц үгийг шинэчлэх үү?`,
      )
    )
      return;
    const key = `reset:${member.userId}`;
    setBusyAction(key);
    try {
      const res = await adminFetch(
        `${API}/partners/${partner.id}/members/${member.userId}/reset-password`,
        {
          method: "POST",
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error(data?.message || "Нууц үг шинэчлэхэд алдаа гарлаа");
      setTempPasswords((prev) => ({
        ...prev,
        [member.userId]: data.tempPassword,
      }));
      setVisibleSecrets((prev) => ({
        ...prev,
        [`password:${member.userId}`]: false,
      }));
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Нууц үг шинэчлэхэд алдаа гарлаа",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const generateInviteLink = async (member: VendorLoginMember) => {
    if (
      busyAction ||
      !confirm(
        `${member.fullName || member.email} хэрэглэгчид нэвтрэх холбоос үүсгэх үү?`,
      )
    )
      return;
    const key = `invite:${member.userId}`;
    setBusyAction(key);
    try {
      const res = await adminFetch(
        `${API}/partners/${partner.id}/members/${member.userId}/invite-link`,
        {
          method: "POST",
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error(data?.message || "Invite link үүсгэхэд алдаа гарлаа");
      setInviteLinks((prev) => ({ ...prev, [member.userId]: data.inviteLink }));
      setVisibleSecrets((prev) => ({
        ...prev,
        [`invite:${member.userId}`]: false,
      }));
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Invite link үүсгэхэд алдаа гарлаа",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const makeOwner = async (member: VendorLoginMember) => {
    if (busyAction || !canBecomeVendorOwner(member)) return;
    setOwnerError("");
    const key = `owner:${member.userId}`;
    setBusyAction(key);
    try {
      const res = await adminFetch(
        `${API}/partners/${partner.id}/members/${member.userId}/owner`,
        {
          method: "PATCH",
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error(data?.message || "Owner солиход алдаа гарлаа");
      if (!Array.isArray(data?.members))
        throw new Error("Эрхийн мэдээлэл бүрэн ирсэнгүй. Дахин шалгана уу.");
      onMembersUpdated(data.members);
      setOwnerCandidate(null);
      setOwnerNotice("Дэлгүүрийн эзэмшигчийг амжилттай сольлоо.");
    } catch (error) {
      setOwnerError(
        error instanceof Error ? error.message : "Owner солиход алдаа гарлаа",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const changeRole = async (member: VendorLoginMember, role: string) => {
    if (role === member.role || busyAction) return;
    if (
      !confirm(
        `${member.fullName || member.email}: ${vendorLoginRoleLabel[member.role as VendorLoginRole] ?? member.role} → ${vendorLoginRoleLabel[role as VendorLoginRole] ?? role} болгон өөрчлөх үү?`,
      )
    )
      return;
    const key = `role:${member.userId}`;
    setBusyAction(key);
    try {
      const res = await adminFetch(
        `${API}/partners/${partner.id}/members/${member.userId}/role`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error(data?.message || "Role солиход алдаа гарлаа");
      onMembersUpdated(data.members ?? []);
    } catch (error) {
      alert(
        error instanceof Error ? error.message : "Role солиход алдаа гарлаа",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const revokeLoginAccess = async (member: VendorLoginMember) => {
    const displayName = member.fullName || member.email || "Энэ хэрэглэгч";
    if (
      !confirm(
        `${displayName}-ийн энэ байгууллагад нэвтрэх эрхийг хасах уу? Хувийн account нь устахгүй.`,
      )
    ) {
      return;
    }

    const key = `revoke:${member.userId}`;
    setBusyAction(key);
    try {
      const res = await adminFetch(
        `${API}/partners/${partner.id}/members/${member.userId}`,
        { method: "DELETE" },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.message || "Нэвтрэх эрх хасахад алдаа гарлаа");
      }

      onMembersUpdated(data?.members ?? []);
      setTempPasswords((prev) => {
        const next = { ...prev };
        delete next[member.userId];
        return next;
      });
      setInviteLinks((prev) => {
        const next = { ...prev };
        delete next[member.userId];
        return next;
      });
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Нэвтрэх эрх хасахад алдаа гарлаа",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const startPhoneEdit = (member: VendorLoginMember) => {
    setEditingPhoneUserId(member.userId);
    setPhoneNotice("");
    setPhoneErrors((prev) => ({ ...prev, [member.userId]: "" }));
    setPhoneDrafts((prev) => ({
      ...prev,
      [member.userId]: member.phone || "",
    }));
  };

  const cancelPhoneEdit = (member: VendorLoginMember) => {
    setEditingPhoneUserId(null);
    setPhoneErrors((prev) => ({ ...prev, [member.userId]: "" }));
    setPhoneDrafts((prev) => ({
      ...prev,
      [member.userId]: member.phone || "",
    }));
  };

  const savePhone = async (member: VendorLoginMember) => {
    const draft = phoneDrafts[member.userId] ?? "";
    const normalizedPhone = normalizePhoneInput(draft);

    if (
      draft.trim() &&
      (normalizedPhone.length < 6 || normalizedPhone.length > 12)
    ) {
      setPhoneErrors((prev) => ({
        ...prev,
        [member.userId]: "Login утас 6-12 оронтой дугаар байх ёстой.",
      }));
      return;
    }

    const key = `phone:${member.userId}`;
    setBusyAction(key);
    setPhoneErrors((prev) => ({ ...prev, [member.userId]: "" }));
    setPhoneNotice("");

    try {
      const res = await adminFetch(
        `${API}/partners/${partner.id}/members/${member.userId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone: normalizedPhone || null }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.message || "Login утас солиход алдаа гарлаа");
      }

      setEditingPhoneUserId(null);
      if (Array.isArray(data?.members)) {
        onMembersUpdated(data.members);
      }
      setPhoneNotice(
        data?.pendingConfirmation
          ? `${data.maskedEmail || member.email || "Login email"} рүү баталгаажуулах холбоос илгээгдлээ. Хэрэглэгч email дээрээс баталгаажуулсны дараа login утас солигдоно.`
          : `${member.fullName || member.email || "Хэрэглэгч"}-ийн login утас шинэчлэгдлээ.`,
      );
    } catch (error) {
      setPhoneErrors((prev) => ({
        ...prev,
        [member.userId]:
          error instanceof Error
            ? error.message
            : "Login утас солиход алдаа гарлаа",
      }));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectedAccountChange = (
    account: PersonalAccountOption | null,
  ) => {
    setSelectedAccount(account);
    setGrantError("");
    setGrantNotice("");

    setGrantForm((prev) => ({
      ...prev,
      fullName: account?.fullName || account?.email || "",
      email: account?.email || "",
      phone: account?.phone || "",
    }));
  };

  const grantLoginAccess = async () => {
    if (!selectedAccount) {
      setGrantError("Personal account-оос хэрэглэгч хайж сонгоно уу.");
      setGrantNotice("");
      return;
    }
    if (!isValidEmail(grantForm.email)) {
      setGrantError(
        "Login email бүрэн зөв байх ёстой. Жишээ: owner@company.mn",
      );
      setGrantNotice("");
      return;
    }

    const key = "grant-login";
    setBusyAction(key);
    setGrantError("");
    setGrantNotice("");
    const payload = {
      fullName: grantForm.fullName.trim(),
      email: grantForm.email.trim().toLowerCase(),
      phone: grantForm.phone.trim() || null,
      role: grantForm.role,
    };

    try {
      const res = await adminFetch(`${API}/partners/${partner.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const { data, responseText } = await readJsonResponse(res);

      const missingNewEndpoint =
        res.status === 404 && responseText.includes("Cannot POST");

      if (missingNewEndpoint) {
        const fallbackRes = await adminFetch(
          `${API}/admin/organizations/${partner.id}/staff`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
        );
        const fallback = await readJsonResponse(fallbackRes);

        if (!fallbackRes.ok || !fallback.data?.userId) {
          const message =
            fallback.data?.message ||
            fallback.data?.error ||
            fallback.responseText.slice(0, 220) ||
            `HTTP ${fallbackRes.status}`;
          throw new Error(`${message} (${fallbackRes.status})`);
        }

        const fallbackUserId = fallback.data.userId;
        const newMember: VendorLoginMember = {
          id: fallback.data.memberId || fallback.data.userId,
          userId: fallback.data.userId,
          role: fallback.data.role || payload.role,
          isPrimary: members.length === 0 || fallback.data.role === "OWNER",
          memberActive: true,
          email: fallback.data.email,
          phone: payload.phone,
          fullName: fallback.data.fullName,
          isActive: true,
          hasPassword: false,
          lastLoginAt: null,
        };

        onMembersUpdated(
          members.length === 0 && newMember.role !== "GENERAL_DIRECTOR"
            ? [{ ...newMember, role: "OWNER", isPrimary: true }]
            : [...members, newMember],
        );

        try {
          const resetRes = await adminFetch(
            `${API}/partners/${partner.id}/members/${fallback.data.userId}/reset-password`,
            { method: "POST" },
          );
          const reset = await resetRes.json().catch(() => null);
          if (resetRes.ok && reset?.tempPassword) {
            setTempPasswords((prev) => ({
              ...prev,
              [fallbackUserId]: reset.tempPassword,
            }));
            setVisibleSecrets((prev) => ({
              ...prev,
              [`password:${fallbackUserId}`]: false,
            }));
          }
        } catch {}

        setGrantForm({ fullName: "", email: "", phone: "", role: "ADMIN" });
        setSelectedAccount(null);
        setGrantOpen(false);
        return;
      }

      if (!res.ok) {
        if (res.status === 409 && Array.isArray(data?.members)) {
          onMembersUpdated(data.members);
          setGrantNotice(
            `${data?.message || "Энэ user аль хэдийн login эрхтэй байна"} — доорх жагсаалтыг серверээс шинэчиллээ.`,
          );
          return;
        }

        const message =
          data?.message ||
          data?.error ||
          responseText.slice(0, 220) ||
          `HTTP ${res.status}`;
        throw new Error(`${message} (${res.status})`);
      }
      if (!data) {
        throw new Error(
          "API response хоосон эсвэл JSON биш байна. Серверээ refresh/restart хийнэ үү.",
        );
      }

      onMembersUpdated(data.members ?? []);
      if (data.inviteLink && data.grantedUserId) {
        const grantedUserId = data.grantedUserId;
        const inviteLink = data.inviteLink;
        setExpandedUserId(grantedUserId);
        setInviteLinks((prev) => ({
          ...prev,
          [grantedUserId]: inviteLink,
        }));
        setVisibleSecrets((prev) => ({
          ...prev,
          [`invite:${grantedUserId}`]: false,
        }));
      }
      setGrantForm({ fullName: "", email: "", phone: "", role: "ADMIN" });
      setSelectedAccount(null);
      setGrantOpen(false);
    } catch (error) {
      setGrantError(
        error instanceof Error
          ? error.message
          : "Vendor login эрх олгоход алдаа гарлаа",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const normalizedSearch = search.trim().toLocaleLowerCase();
  const filteredMembers = members
    .filter((member) => {
      const state = loginState(member);
      return (
        (!roleFilter || member.role === roleFilter) &&
        (!statusFilter || state === statusFilter) &&
        (!normalizedSearch ||
          `${member.fullName ?? ""} ${member.email ?? ""} ${member.phone ?? ""}`
            .toLocaleLowerCase()
            .includes(normalizedSearch))
      );
    })
    .sort(
      (a, b) =>
        Number(b.role === "OWNER") - Number(a.role === "OWNER") ||
        (a.fullName || a.email || "").localeCompare(
          b.fullName || b.email || "",
          "mn",
        ),
    );
  const readyCount = members.filter(
    (member) => loginState(member) === "READY",
  ).length;
  function toggleMember(member: VendorLoginMember) {
    if (busyAction) return;
    if (editingPhoneUserId && editingPhoneUserId !== member.userId)
      setEditingPhoneUserId(null);
    setVisibleSecrets({});
    setExpandedUserId((current) =>
      current === member.userId ? null : member.userId,
    );
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {ownerNotice && (
        <p
          role="status"
          className="border-b border-emerald-100 bg-emerald-50 px-5 py-3 text-sm text-emerald-800"
        >
          {ownerNotice}
        </p>
      )}
      {ownerCandidate && (
        <VendorOwnerDialog
          member={ownerCandidate}
          currentOwner={primaryOwner}
          busy={Boolean(busyAction)}
          error={ownerError}
          onCancel={() => setOwnerCandidate(null)}
          onConfirm={() => void makeOwner(ownerCandidate)}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 p-5 sm:p-6">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">
            Байгууллагын хэрэглэгчид{" "}
            <span className="ml-1 text-sm font-normal text-slate-400">
              {members.length}
            </span>
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            {readyCount} нэвтрэхэд бэлэн · {members.length - readyCount}{" "}
            тохируулга шаардлагатай
          </p>
        </div>
        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={() => {
            setGrantOpen(true);
            setGrantError("");
            setGrantNotice("");
            setSelectedAccount(null);
            setGrantForm((prev) => ({
              ...prev,
              role: members.length === 0 ? "OWNER" : prev.role,
            }));
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          <Plus size={16} />
          Хэрэглэгч нэмэх
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50/60 px-5 py-4">
        <label className="relative min-w-[180px] flex-1">
          <span className="sr-only">Хэрэглэгч хайх</span>
          <Search
            size={16}
            className="pointer-events-none absolute left-3 top-3 text-slate-400"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Нэр, и-мэйл, утсаар хайх"
            className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
        </label>
        <label>
          <span className="sr-only">Эрхээр шүүх</span>
          <select
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value)}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="">Бүх эрх</option>
            {["OWNER", ...assignableVendorLoginRoles].map((role) => (
              <option key={role} value={role}>
                {vendorLoginRoleLabel[role as VendorLoginRole]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">Төлвөөр шүүх</span>
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
          >
            <option value="">Бүх төлөв</option>
            <option value="READY">Нэвтрэхэд бэлэн</option>
            <option value="WAITING">Тохируулга дутуу</option>
            <option value="INACTIVE">Идэвхгүй</option>
          </select>
        </label>
      </div>
      {phoneNotice && (
        <p
          role="status"
          className="border-b border-indigo-100 bg-indigo-50 px-5 py-3 text-sm text-indigo-800"
        >
          {phoneNotice}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[850px] border-collapse text-left text-sm">
          <caption className="sr-only">
            {partner.name} байгууллагын хэрэглэгч, нэвтрэх эрх
          </caption>
          <thead className="border-b border-slate-200 bg-slate-50/50 text-xs text-slate-500">
            <tr>
              {[
                "Хэрэглэгч",
                "Байгууллагын эрх",
                "Нэвтрэх нэр",
                "Төлөв",
                "Сүүлд нэвтэрсэн",
                "Үйлдэл",
              ].map((title) => (
                <th key={title} scope="col" className="px-5 py-3 font-medium">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredMembers.map((member) => {
              const expanded = expandedUserId === member.userId;
              const password = tempPasswords[member.userId];
              const inviteLink = inviteLinks[member.userId];
              const isPasswordVisible =
                visibleSecrets[`password:${member.userId}`];
              const isInviteVisible = visibleSecrets[`invite:${member.userId}`];
              return (
                <Fragment key={member.id}>
                  <tr
                    className={
                      expanded ? "bg-indigo-50/40" : "hover:bg-slate-50/70"
                    }
                  >
                    <th scope="row" className="px-5 py-4 font-normal">
                      <div className="flex items-center gap-3">
                        <div
                          aria-hidden="true"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600"
                        >
                          {getInitials(member)}
                        </div>
                        <div className="min-w-0">
                          <p className="max-w-[220px] truncate font-semibold text-slate-900">
                            {member.fullName || "Нэр оруулаагүй"}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {member.phone || "Утас оруулаагүй"}
                          </p>
                        </div>
                      </div>
                    </th>
                    <td className="px-5 py-4">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ${member.role === "OWNER" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-700"}`}
                      >
                        {member.role === "OWNER" && <Crown size={12} />}{" "}
                        {vendorLoginRoleLabel[member.role as VendorLoginRole] ??
                          member.role}
                      </span>
                      {member.isPrimary && (
                        <p className="mt-1 text-[11px] text-slate-400">
                          Үндсэн эзэмшигч
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <p
                        className="max-w-[240px] truncate text-slate-700"
                        title={
                          member.loginIdentifier ||
                          member.email ||
                          member.phone ||
                          undefined
                        }
                      >
                        {member.loginIdentifier ||
                          member.email ||
                          member.phone ||
                          "Оруулаагүй"}
                      </p>
                    </td>
                    <td className="px-5 py-4">
                      <MemberStatusPill member={member} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 text-xs text-slate-500">
                      {member.lastLoginAt
                        ? new Date(member.lastLoginAt).toLocaleString("mn-MN", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })
                        : "Хараахан нэвтрээгүй"}
                    </td>
                    <td className="px-5 py-4">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={`member-controls-${member.userId}`}
                        disabled={Boolean(busyAction)}
                        onClick={() => toggleMember(member)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:border-indigo-200 hover:text-indigo-700 disabled:opacity-50"
                      >
                        {expanded ? "Хаах" : "Удирдах"}
                        <ChevronDown
                          size={13}
                          className={expanded ? "rotate-180" : ""}
                        />
                      </button>
                    </td>
                  </tr>
                  {expanded && (
                    <tr>
                      <td colSpan={6} className="bg-slate-50/50 px-4 py-3">
                        <section
                          id={`member-controls-${member.userId}`}
                          aria-label={`${member.fullName || member.email} хэрэглэгчийг удирдах`}
                          className="rounded-xl border border-slate-200 bg-white"
                        >
                          <div className="border-b border-slate-100 px-4 py-3">
                            <h4 className="text-sm font-semibold text-slate-900">
                              {member.fullName || member.email} · Эрхийн
                              удирдлага
                            </h4>
                            <p className="mt-1 text-xs text-slate-500">
                              Эрх өөрчлөх, нууц үг шинэчлэх үйлдлүүд тусдаа
                              баталгаажуулалттай.
                            </p>
                          </div>
                          <div className="space-y-4 p-4">
                            <div className="grid min-w-0 gap-3 xl:grid-cols-2">
                              <FieldLine
                                icon={<Mail size={12} />}
                                label="Нэвтрэх и-мэйл"
                                value={member.email}
                              />
                              <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                                <div className="mb-2 flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
                                    <Phone size={12} />
                                    <span className="truncate">
                                      Нэвтрэх утас
                                    </span>
                                  </div>
                                  {editingPhoneUserId !== member.userId && (
                                    <button
                                      type="button"
                                      onClick={() => startPhoneEdit(member)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-black text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                                    >
                                      <PencilLine size={11} />
                                      Засах
                                    </button>
                                  )}
                                </div>
                                {editingPhoneUserId === member.userId ? (
                                  <div className="space-y-2">
                                    <input
                                      value={phoneDrafts[member.userId] ?? ""}
                                      onChange={(event) => {
                                        setPhoneDrafts((prev) => ({
                                          ...prev,
                                          [member.userId]: event.target.value,
                                        }));
                                        if (phoneErrors[member.userId]) {
                                          setPhoneErrors((prev) => ({
                                            ...prev,
                                            [member.userId]: "",
                                          }));
                                        }
                                        if (phoneNotice) setPhoneNotice("");
                                      }}
                                      aria-label={`${member.fullName || member.email} хэрэглэгчийн нэвтрэх утас`}
                                      inputMode="tel"
                                      placeholder="9911xxxx"
                                      className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-black text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                                    />
                                    {phoneErrors[member.userId] && (
                                      <p className="text-xs font-semibold leading-5 text-red-600">
                                        {phoneErrors[member.userId]}
                                      </p>
                                    )}
                                    <div className="flex flex-wrap gap-2">
                                      <button
                                        type="button"
                                        onClick={() => savePhone(member)}
                                        disabled={
                                          busyAction ===
                                          `phone:${member.userId}`
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-black text-white transition hover:bg-indigo-700 disabled:opacity-60"
                                      >
                                        {busyAction ===
                                        `phone:${member.userId}` ? (
                                          <Loader2
                                            size={13}
                                            className="animate-spin"
                                          />
                                        ) : (
                                          <Check size={13} />
                                        )}
                                        Хадгалах
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => cancelPhoneEdit(member)}
                                        disabled={
                                          busyAction ===
                                          `phone:${member.userId}`
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-black text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                                      >
                                        <X size={13} />
                                        Болих
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <p
                                    className="truncate text-sm font-bold text-slate-900"
                                    title={member.phone || undefined}
                                  >
                                    {member.phone || (
                                      <span className="text-slate-400">
                                        Login утас алга
                                      </span>
                                    )}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
                              <div className="grid min-w-0 gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                                <label
                                  htmlFor={`member-role-${member.userId}`}
                                  className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400"
                                >
                                  Байгууллагын эрх
                                </label>
                                <select
                                  id={`member-role-${member.userId}`}
                                  value={
                                    roleDrafts[member.userId] ?? member.role
                                  }
                                  disabled={
                                    member.role === "OWNER" ||
                                    busyAction === `role:${member.userId}`
                                  }
                                  onChange={(event) =>
                                    setRoleDrafts((prev) => ({
                                      ...prev,
                                      [member.userId]: event.target.value,
                                    }))
                                  }
                                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-black text-slate-900 outline-none transition focus:border-indigo-500 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
                                >
                                  {member.role === "OWNER" && (
                                    <option value="OWNER">{vendorLoginRoleLabel.OWNER}</option>
                                  )}
                                  {assignableVendorLoginRoles.map((role) => (
                                    <option key={role} value={role}>
                                      {vendorLoginRoleLabel[role]}
                                    </option>
                                  ))}
                                </select>
                                {member.role !== "OWNER" && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void changeRole(
                                        member,
                                        roleDrafts[member.userId] ??
                                          member.role,
                                      )
                                    }
                                    disabled={
                                      Boolean(busyAction) ||
                                      !roleDrafts[member.userId] ||
                                      roleDrafts[member.userId] === member.role
                                    }
                                    className="mt-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                                  >
                                    Эрх шинэчлэх
                                  </button>
                                )}
                              </div>
                              <button
                                onClick={() => resetPassword(member)}
                                disabled={Boolean(busyAction)}
                                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-950 px-3 py-2.5 text-xs font-black text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60"
                              >
                                {busyAction === `reset:${member.userId}` ? (
                                  <Loader2 size={14} className="animate-spin" />
                                ) : (
                                  <RefreshCw size={14} />
                                )}
                                Нууц үг шинэчлэх
                              </button>
                              <button
                                onClick={() => generateInviteLink(member)}
                                disabled={Boolean(busyAction)}
                                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-xs font-black text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-60"
                              >
                                {busyAction === `invite:${member.userId}` ? (
                                  <Loader2 size={14} className="animate-spin" />
                                ) : (
                                  <Send size={14} />
                                )}
                                Урих холбоос
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOwnerError("");
                                  setOwnerNotice("");
                                  setOwnerCandidate(member);
                                }}
                                disabled={
                                  !canBecomeVendorOwner(member) ||
                                  Boolean(busyAction)
                                }
                                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-black text-amber-700 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {busyAction === `owner:${member.userId}` ? (
                                  <Loader2 size={14} className="animate-spin" />
                                ) : (
                                  <Crown size={14} />
                                )}
                                Owner болгох
                              </button>
                              <button
                                type="button"
                                onClick={() => revokeLoginAccess(member)}
                                disabled={
                                  member.role === "OWNER" ||
                                  Boolean(member.isPrimary) ||
                                  busyAction === `revoke:${member.userId}`
                                }
                                title={
                                  member.role === "OWNER" || member.isPrimary
                                    ? "Owner-ийн эрхийг хасахын өмнө өөр хэрэглэгчийг Owner болгоно уу"
                                    : "Энэ байгууллагын login эрхийг хасах"
                                }
                                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-black text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {busyAction === `revoke:${member.userId}` ? (
                                  <Loader2 size={14} className="animate-spin" />
                                ) : (
                                  <UserMinus size={14} />
                                )}
                                Эрх хасах
                              </button>
                            </div>
                          </div>

                          {(password || inviteLink) && (
                            <div className="grid gap-3 px-4 pb-4 lg:grid-cols-2">
                              {password && (
                                <div className="min-w-0 rounded-2xl border border-amber-200 bg-amber-50 p-3">
                                  <p className="mb-2 flex items-center gap-1.5 text-xs font-black text-amber-800">
                                    <KeyRound size={13} />
                                    Түр нууц үг
                                  </p>
                                  <div className="flex items-center gap-2">
                                    <code className="min-w-0 flex-1 truncate rounded-xl bg-white px-3 py-2 font-mono text-sm font-black text-amber-950">
                                      {isPasswordVisible
                                        ? password
                                        : "••••••••"}
                                    </code>
                                    <button
                                      onClick={() =>
                                        setVisibleSecrets((prev) => ({
                                          ...prev,
                                          [`password:${member.userId}`]:
                                            !isPasswordVisible,
                                        }))
                                      }
                                      className="rounded-xl border border-amber-200 bg-white p-2 text-amber-700 hover:bg-amber-100"
                                    >
                                      {isPasswordVisible ? (
                                        <EyeOff size={15} />
                                      ) : (
                                        <Eye size={15} />
                                      )}
                                    </button>
                                    <button
                                      onClick={() =>
                                        copyText(
                                          password,
                                          `password:${member.userId}`,
                                        )
                                      }
                                      className="rounded-xl border border-amber-200 bg-white p-2 text-amber-700 hover:bg-amber-100"
                                    >
                                      {copiedKey ===
                                      `password:${member.userId}` ? (
                                        <Check size={15} />
                                      ) : (
                                        <Copy size={15} />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              )}

                              {inviteLink && (
                                <div className="min-w-0 rounded-2xl border border-indigo-200 bg-indigo-50 p-3">
                                  <p className="mb-2 flex items-center gap-1.5 text-xs font-black text-indigo-800">
                                    <Send size={13} />
                                    Нэвтрэх холбоос
                                  </p>
                                  <div className="flex items-center gap-2">
                                    <code className="min-w-0 flex-1 truncate rounded-xl bg-white px-3 py-2 text-xs font-bold text-indigo-950">
                                      {isInviteVisible
                                        ? inviteLink
                                        : "••••••••"}
                                    </code>
                                    <button
                                      onClick={() =>
                                        setVisibleSecrets((prev) => ({
                                          ...prev,
                                          [`invite:${member.userId}`]:
                                            !isInviteVisible,
                                        }))
                                      }
                                      className="rounded-xl border border-indigo-200 bg-white p-2 text-indigo-700 hover:bg-indigo-100"
                                    >
                                      {isInviteVisible ? (
                                        <EyeOff size={15} />
                                      ) : (
                                        <Eye size={15} />
                                      )}
                                    </button>
                                    <button
                                      onClick={() =>
                                        copyText(
                                          inviteLink,
                                          `invite:${member.userId}`,
                                        )
                                      }
                                      className="rounded-xl border border-indigo-200 bg-white p-2 text-indigo-700 hover:bg-indigo-100"
                                    >
                                      {copiedKey ===
                                      `invite:${member.userId}` ? (
                                        <Check size={15} />
                                      ) : (
                                        <Copy size={15} />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </section>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {filteredMembers.length === 0 && (
        <div className="px-5 py-12 text-center">
          <UserRound size={28} className="mx-auto mb-3 text-slate-300" />
          <p className="font-medium text-slate-700">
            {members.length
              ? "Хайлтад тохирох хэрэглэгч олдсонгүй"
              : "Хэрэглэгч бүртгэгдээгүй байна"}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {members.length
              ? "Хайлт болон шүүлтээ өөрчилж үзнэ үү."
              : "Хэрэглэгч нэмэх товчоор нэвтрэх эрх олгоно."}
          </p>
        </div>
      )}
      <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
        <span>
          {filteredMembers.length} / {members.length} хэрэглэгч
        </span>
        <span>Эрх өөрчлөхийн тулд “Удирдах” сонгоно.</span>
      </div>
      <details className="border-t border-slate-100 px-5 py-4">
        <summary className="cursor-pointer text-xs font-medium text-slate-500">
          Нэвтрэх бүртгэл ба байгууллагын холбоо барих мэдээллийн тайлбар
        </summary>
        <div className="mt-4">
          <VendorLoginContextOverview members={members} partner={partner} />
        </div>
      </details>
      {grantOpen ? (
        <VendorLoginGrantDialog
          memberCount={members.length}
          error={grantError}
          notice={grantNotice}
          selectedAccount={selectedAccount}
          role={grantForm.role}
          disabledUserIds={memberUserIds}
          submittedEmail={grantForm.email}
          isSubmitting={busyAction === "grant-login"}
          canSubmit={Boolean(selectedAccount && isValidEmail(grantForm.email))}
          onSelectedAccountChange={handleSelectedAccountChange}
          onRoleChange={(role) => setGrantForm((prev) => ({ ...prev, role }))}
          onSubmit={grantLoginAccess}
          onClose={() => {
            setGrantOpen(false);
            setGrantError("");
            setGrantNotice("");
          }}
        />
      ) : null}
    </section>
  );
}
