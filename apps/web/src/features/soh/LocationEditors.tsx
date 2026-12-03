"use client";

import { useRef, useState, type FormEvent } from "react";
import { useSohRequest } from "./hooks";
import type { Building, BuildingUnit } from "./types";
import { Field, Status, input, primary, region, secondary } from "./ui";

type BuildingOption = Pick<Building, "id" | "name">;

export function BuildingDetailsEditor({ associationId, building, onSaved, onClose }: {
  associationId: string;
  building: Building;
  onSaved: () => void;
  onClose: () => void;
}) {
  const request = useSohRequest();
  const busy = useRef(false);
  const [form, setForm] = useState({
    name: building.name,
    address: building.address ?? "",
    floors: building.floors?.toString() ?? "",
    entranceCount: building.entranceCount?.toString() ?? "",
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await request(`/associations/${associationId}/buildings/${building.id}`, {
        method: "PATCH", body: JSON.stringify(form),
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Байрны мэдээллийг хадгалж чадсангүй.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <form onSubmit={save} aria-label="Байрны мэдээлэл засах" className={`${region} mt-4 space-y-3`}>
      <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
        <Field label="Байрны нэр" value={form.name} required maxLength={80}
          onChange={(event) => setForm({ ...form, name: event.target.value })} />
        <Field label="Хаяг" value={form.address} maxLength={500}
          onChange={(event) => setForm({ ...form, address: event.target.value })} />
        <Field label="Давхрын тоо" type="number" min={1} max={200} step={1} value={form.floors}
          onChange={(event) => setForm({ ...form, floors: event.target.value })} />
        <Field label="Орцны тоо" type="number" min={1} max={100} step={1} value={form.entranceCount}
          onChange={(event) => setForm({ ...form, entranceCount: event.target.value })} />
      </fieldset>
      <Status error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <button className={secondary} type="button" disabled={pending} onClick={onClose}>Болих</button>
        <button className={primary} type="submit" disabled={pending}>{pending ? "Хадгалж байна…" : "Байрны мэдээлэл хадгалах"}</button>
      </div>
    </form>
  );
}

export function UnitLocationEditor({ associationId, buildingId, buildings, unit, onSaved, onClose, onPendingChange }: {
  associationId: string;
  buildingId: string;
  buildings: readonly BuildingOption[];
  unit: BuildingUnit;
  onSaved: (buildingId: string) => void;
  onClose: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const request = useSohRequest();
  const busy = useRef(false);
  const [form, setForm] = useState({
    buildingId,
    entrance: unit.entrance,
    floor: unit.floor?.toString() ?? "",
    unitNumber: unit.unitNumber,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    onPendingChange(true);
    try {
      await request(`/associations/${associationId}/households/${unit.householdId}/location`, {
        method: "PATCH", body: JSON.stringify(form),
      });
      onSaved(form.buildingId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Тоотын байршлыг хадгалж чадсангүй.");
    } finally {
      busy.current = false;
      setPending(false);
      onPendingChange(false);
    }
  }

  return (
    <form onSubmit={save} aria-label="Тоотын байршил засах" className={`${region} space-y-3`}>
      <fieldset disabled={pending} className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-semibold text-slate-700">
          Байр
          <select className={input} value={form.buildingId} required
            onChange={(event) => setForm({ ...form, buildingId: event.target.value })}>
            {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
          </select>
        </label>
        <Field label="Орц" value={form.entrance} maxLength={30}
          onChange={(event) => setForm({ ...form, entrance: event.target.value })} />
        <Field label="Давхар" type="number" min={-200} max={200} step={1} value={form.floor} placeholder="Жишээ нь −1 эсвэл 4"
          onChange={(event) => setForm({ ...form, floor: event.target.value })} />
        <Field label="Тоот" required value={form.unitNumber} maxLength={30}
          onChange={(event) => setForm({ ...form, unitNumber: event.target.value })} />
      </fieldset>
      <Status error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <button className={secondary} type="button" disabled={pending} onClick={onClose}>Болих</button>
        <button className={primary} type="submit" disabled={pending}>{pending ? "Хадгалж байна…" : "Байршил хадгалах"}</button>
      </div>
    </form>
  );
}
