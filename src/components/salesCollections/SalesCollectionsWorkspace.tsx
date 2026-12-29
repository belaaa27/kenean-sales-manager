import { useState } from "react";
import { CustomerPaymentsPanel } from "./CustomerPaymentsPanel";
import { PersonalContributionsPanel } from "./PersonalContributionsPanel";
import { RemittancesAndSettlementPanel } from "./RemittancesAndSettlementPanel";
import {
  SalesPanel,
  type SelectableCustomer,
  type SelectableProduct,
} from "./SalesPanel";

export type SalesCollectionsViewMode = "all" | "sales" | "collections";

export interface SalesCollectionsWorkspaceProps {
  mode?: SalesCollectionsViewMode;
  openWorkdayId: number | null;
  selectedWorkdayId: number | null;
  customers: SelectableCustomer[];
  products: SelectableProduct[];
  onCustomerCreated?: (customer: SelectableCustomer) => void;
}

export function SalesCollectionsWorkspace({
  mode = "all",
  openWorkdayId,
  selectedWorkdayId,
  customers,
  products,
  onCustomerCreated,
}: SalesCollectionsWorkspaceProps) {
  const [refreshToken, setRefreshToken] = useState(0);
  const activeWorkdayId = selectedWorkdayId ?? openWorkdayId;

  const bumpRefresh = () => {
    setRefreshToken((prev) => prev + 1);
  };

  const showSales = mode === "all" || mode === "sales";
  const showCollections = mode === "all" || mode === "collections";

  return (
    <div className="space-y-6">
      {showSales && (
        <SalesPanel
          openWorkdayId={openWorkdayId}
          selectedWorkdayId={selectedWorkdayId}
          customers={customers}
          products={products}
          onCustomerCreated={onCustomerCreated}
          onSaleCreated={bumpRefresh}
        />
      )}

      {showCollections && (
        <>
          <CustomerPaymentsPanel
            openWorkdayId={openWorkdayId}
            customers={customers}
            onPaymentRecorded={bumpRefresh}
          />

          <PersonalContributionsPanel
            openWorkdayId={openWorkdayId}
            selectedWorkdayId={selectedWorkdayId}
            customers={customers}
            refreshToken={refreshToken}
            onContributionChanged={bumpRefresh}
          />

          <RemittancesAndSettlementPanel
            workdayId={activeWorkdayId}
            refreshToken={refreshToken}
            onSettlementChanged={bumpRefresh}
          />
        </>
      )}
    </div>
  );
}
