"use client";
import { useState } from "react";
import { useSohLoad } from "./hooks";
import { BuildingsWorkspace } from "./BuildingsWorkspace";
import { AssociationSettings } from "./AssociationSettings";
import { HouseholdsPanel, type EditingHousehold } from "./HouseholdsPanel";
import { BillingPanel } from "./BillingPanel";
import type { Association, Household } from "./types";
import { Status } from "./ui";

/*
 * СӨХ удирдлагын хэсгүүдийн чиглүүлэгч. Tab-ыг AdminShell sidebar удирдана.
 * Айл өрхийн жагсаалт ба засварлагчийн төлөв энд байна: «Байр & тоот» → «Засах»
 * дарахад «Айл өрх» хэсэгт ижил засварлагч нээгдэнэ.
 */

export type AssociationTab = "buildings" | "households" | "billing" | "settings";

export function AssociationWorkspace({
  association,
  refreshAssociation,
  tab,
  onTabChange,
}: {
  association: Association;
  refreshAssociation: () => void;
  tab: AssociationTab;
  onTabChange: (tab: AssociationTab) => void;
}) {
  const households = useSohLoad<{ households: Household[] }>(
    `/associations/${association.id}/households`,
  );
  const [editing, setEditing] = useState<EditingHousehold>(null);
  const [savedMonthlyFee, setSavedMonthlyFee] = useState<string>();
  const defaultMonthlyFee = savedMonthlyFee ?? association.defaultMonthlyFee;
  const list = households.data?.households;

  return (
    <div className="space-y-5">
      {tab === "buildings" && (
        <>
          <Status loading={households.loading} error={households.error} retry={households.refresh} />
          <BuildingsWorkspace
            associationId={association.id}
            defaultMonthlyFee={defaultMonthlyFee}
            households={list}
            refreshHouseholds={households.refresh}
            editHousehold={(household) => {
              setEditing(household);
              onTabChange("households");
            }}
          />
        </>
      )}

      {tab === "households" && (
        <HouseholdsPanel
          association={{ ...association, defaultMonthlyFee }}
          households={households}
          editing={editing}
          setEditing={setEditing}
        />
      )}
      {tab === "billing" && (
        <BillingPanel
          association={association}
          activeCount={list?.filter((item) => item.isActive).length}
          households={list ?? []}
        />
      )}
      {tab === "settings" && (
        <AssociationSettings
          association={{ ...association, defaultMonthlyFee }}
          onSaved={refreshAssociation}
          onMonthlyFeeSaved={(fee) => {
            setSavedMonthlyFee(fee);
            households.refresh();
          }}
        />
      )}
    </div>
  );
}
