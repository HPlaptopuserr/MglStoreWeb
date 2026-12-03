"use client";
import { useRef, useState, type FormEvent } from "react";
import { Building2, LayoutDashboard, ReceiptText, Settings, Users } from "lucide-react";
import { useSohLoad, useSohRequest } from "./hooks";
import { AssociationWorkspace, type AssociationTab } from "./AssociationWorkspace";
import { AdminShell, type AdminSection } from "./AdminShell";
import { AdminDashboard } from "./AdminDashboard";
import type { Association } from "./types";
import { Field, SectionHeader, Status, panel, primary, region, secondary } from "./ui";

/** Sidebar: Хяналт + AssociationWorkspace-ийн tab бүр тусдаа хэсэг. */
type Section = "overview" | AssociationTab;
const sections: AdminSection<Section>[] = [
  { id: "overview", label: "Хяналт", icon: LayoutDashboard },
  { id: "buildings", label: "Байр & тоот", icon: Building2 },
  { id: "households", label: "Айл өрх", icon: Users },
  { id: "billing", label: "Нэхэмжлэл, тайлан", icon: ReceiptText },
  { id: "settings", label: "Тохиргоо", icon: Settings },
];
export function AdminWorkspace() {
  const request = useSohRequest();
  const state = useSohLoad<{ associations: Association[] }>("/associations");
  const [selected, setSelected] = useState("");
  const [registering, setRegistering] = useState(false);
  const [section, setSection] = useState<Section>("overview");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const [form, setForm] = useState({
    name: "",
    taxId: "",
    phone: "",
    address: "",
  });
  async function register(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const result = await request<{ id: string }>("/associations", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setSelected(result.id);
      setRegistering(false);
      state.refresh();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Бүртгүүлэхэд алдаа гарлаа.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const associations = state.data?.associations;
  const association =
    associations?.find((item) => item.id === selected) || associations?.[0];
  const showForm = Boolean(associations && (registering || associations.length === 0));
  return (
    <div className="space-y-6">
      <Status
        loading={state.loading}
        error={state.error}
        retry={state.refresh}
      />
      {associations && (
        <>
          {showForm && (
            <form onSubmit={register} className={panel}>
              <SectionHeader
                icon={Building2}
                title={
                  associations.length === 0
                    ? "СӨХ-өө бүртгүүлээрэй"
                    : "Шинэ байгууллагын бүртгэл"
                }
                description="Байгууллагаа нэмээд айл, төлбөрийн бүртгэлээ эхлүүлнэ."
              />
              <fieldset disabled={pending} className="mt-6 grid gap-4 lg:grid-cols-2">
                {/* Proximity: байгууллагын болон холбоо барих мэдээллийг 2 бүлэгт */}
                <div className={region}>
                  <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                    Байгууллага
                  </p>
                  <div className="space-y-4">
                    <Field
                      label="СӨХ-ийн нэр *"
                      required
                      maxLength={180}
                      value={form.name}
                      onChange={(event) =>
                        setForm({ ...form, name: event.target.value })
                      }
                    />
                    <Field
                      label="Байгууллагын регистр *"
                      required
                      minLength={6}
                      maxLength={20}
                      inputMode="numeric"
                      value={form.taxId}
                      onChange={(event) =>
                        setForm({ ...form, taxId: event.target.value })
                      }
                    />
                  </div>
                </div>
                <div className={region}>
                  <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                    Холбоо барих
                  </p>
                  <div className="space-y-4">
                    <Field
                      label="Холбоо барих утас *"
                      required
                      type="tel"
                      maxLength={20}
                      value={form.phone}
                      onChange={(event) =>
                        setForm({ ...form, phone: event.target.value })
                      }
                    />
                    <Field
                      label="Байршил, хаяг *"
                      required
                      maxLength={500}
                      value={form.address}
                      onChange={(event) =>
                        setForm({ ...form, address: event.target.value })
                      }
                    />
                  </div>
                </div>
              </fieldset>
              <p className="mt-4 text-xs leading-5 text-slate-500">
                Одоо нэвтэрсэн хэрэглэгч байгууллагын эзэмшигчээр бүртгэгдэнэ.
                Бүртгэлтэй байгууллагын регистрээр өөр хэрэглэгч эрх авах
                боломжгүй.
              </p>
              {error && (
                <div className="mt-4">
                  <Status error={error} />
                </div>
              )}
              <div className="mt-5 flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-5">
                {associations.length > 0 && (
                  <button
                    type="button"
                    disabled={pending}
                    className={secondary}
                    onClick={() => setRegistering(false)}
                  >
                    Болих
                  </button>
                )}
                <button disabled={pending} className={primary}>
                  {pending ? "Бүртгэж байна..." : "СӨХ бүртгүүлэх"}
                </button>
              </div>
            </form>
          )}
          {association && (
            <AdminShell
              associations={associations}
              association={association}
              onSelectAssociation={(id) => {
                setSelected(id);
                setSection("overview");
              }}
              onRegister={() => setRegistering(true)}
              sections={sections}
              active={section}
              onSelect={setSection}
            >
              {section === "overview" ? (
                <AdminDashboard
                  key={association.id}
                  association={association}
                  onNavigate={setSection}
                />
              ) : (
                <AssociationWorkspace
                  key={association.id}
                  association={association}
                  refreshAssociation={state.refresh}
                  tab={section}
                  onTabChange={setSection}
                />
              )}
            </AdminShell>
          )}
        </>
      )}
    </div>
  );
}
