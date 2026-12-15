import Link from "next/link";
import { ArrowRight, Store, Warehouse } from "lucide-react";
import { BranchMapSection } from "@/components/organisms/home/BranchMapSection";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Дэлгүүрүүд | MGL Store" };

export default function StoresPage() {
  return (
    <div className="container mx-auto px-4 py-8 lg:px-8">
      <p className="text-sm font-bold text-orange-600">MGL Store</p>
      <h1 className="mt-2 text-3xl font-black text-slate-950">Дэлгүүрүүд</h1>
      <p className="mt-3 text-sm text-slate-500">
        Төв агуулах болон бусад дэлгүүрээс бараагаа сонгоорой.
      </p>
      <BranchMapSection variant="stores" />
      <div className="mt-8 grid gap-5 md:grid-cols-2">
        {[
          {
            href: "/stores/warehouse",
            title: "Төв агуулах",
            description:
              "Нийлүүлэгчдийн барааг нэг дороос үзэж, агуулахаас захиалаарай.",
            icon: Warehouse,
          },
          {
            href: "/organizations",
            title: "Бусад дэлгүүрүүд",
            description:
              "Хамтрагч дэлгүүр, байгууллагуудын бараа, үйлчилгээг үзээрэй.",
            icon: Store,
          },
        ].map(({ href, title, description, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="group rounded-3xl border border-slate-200 bg-white p-6 shadow-sm transition-colors hover:border-orange-300 focus-visible:outline-2 focus-visible:outline-orange-600 sm:p-8"
          >
            <Icon
              size={32}
              className="mb-6 text-orange-600"
              aria-hidden="true"
            />
            <h2 className="text-2xl font-black text-slate-950">{title}</h2>
            <p className="mt-3 text-sm leading-6 text-slate-500">
              {description}
            </p>
            <span className="mt-6 inline-flex items-center gap-2 text-sm font-bold text-orange-700">
              Үзэх <ArrowRight size={16} />
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
