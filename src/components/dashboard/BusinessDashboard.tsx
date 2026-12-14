import { useCallback, useEffect, useState } from "react";
import {
  getDashboardOverview,
  type DashboardOverviewPayload,
} from "../../api/salesCollections";

export interface BusinessDashboardProps {
  operatorName: string;
  selectedWorkdayId: number | null;
  onNavigatePage?: (
    page:
      | "dashboard"
      | "sales"
      | "collections"
      | "customers"
      | "products"
      | "stock"
      | "workdays",
  ) => void;
}

function formatEtb(amount: string | null | undefined): string {
  const numeric = Number(amount ?? "0");
  const safe = Number.isFinite(numeric) ? numeric : 0;
  return `${safe.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ETB`;
}

function formatAddisDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Addis_Ababa",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(parsed);
}

function formatAddisBusinessDate(workDate: string | null | undefined): string {
  if (!workDate) return "No workday selected";
  return workDate;
}

export function BusinessDashboard({
  operatorName,
  selectedWorkdayId,
  onNavigatePage,
}: BusinessDashboardProps) {
  const [overview, setOverview] = useState<DashboardOverviewPayload | null>(
    null,
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getDashboardOverview(selectedWorkdayId ?? undefined);
      setOverview(res.overview);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load business dashboard",
      );
    } finally {
      setLoading(false);
    }
  }, [selectedWorkdayId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await getDashboardOverview(selectedWorkdayId ?? undefined);
        if (!cancelled) {
          setOverview(res.overview);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load business dashboard",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedWorkdayId]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="ks-surface-card rounded-2xl p-6">
          <p className="text-sm font-medium ks-text-muted">
            Loading business operations data (Africa/Addis_Ababa)...
          </p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="ks-surface-card rounded-2xl border border-rose-200 dark:border-rose-500/30 p-6 space-y-3">
        <h2 className="text-base font-semibold text-rose-700 dark:text-rose-300">
          Unable to Load Dashboard Data
        </h2>
        <p className="text-sm ks-text-muted">{error}</p>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="ks-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="ks-surface-card rounded-2xl p-6">
        <p className="text-sm ks-text-muted">
          No business operations records are available yet.
        </p>
      </div>
    );
  }

  const wd = overview.workday;

  return (
    <div className="space-y-6">
      {/* A. Welcome and Workday Overview */}
      <section className="ks-surface-card rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider ks-text-muted">
              Operations Control · Africa/Addis_Ababa
            </p>
            <h2 className="text-xl font-bold">Welcome, {operatorName}</h2>
            <p className="text-sm ks-text-muted">
              Business Date:{" "}
              <strong className="font-semibold">
                {formatAddisBusinessDate(wd?.work_date)}
              </strong>
              {wd?.opened_at
                ? ` · Opened at ${formatAddisDateTime(wd.opened_at)}`
                : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
                wd?.status === "OPEN"
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                  : wd?.status === "CLOSED"
                    ? "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200"
                    : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
              }`}
            >
              {wd ? `Workday ${wd.status}` : "No Workday"}
            </span>
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="ks-btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              Refresh
            </button>
          </div>
        </div>
      </section>

      {/* B. Sales Overview & C. Customer Collections */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="ks-surface-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold">Sales Overview</h3>
            {onNavigatePage && (
              <button
                type="button"
                onClick={() => onNavigatePage("sales")}
                className="text-xs font-semibold underline"
              >
                Open Sales
              </button>
            )}
          </div>
          <p className="text-xs ks-text-muted">
            Includes RECORDED sales only; voided sales are excluded.
          </p>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Workday Recorded Sales</dt>
              <dd className="mt-1 text-lg font-bold">
                {formatEtb(overview.sales.today_recorded_total)}
              </dd>
              <dd className="text-xs ks-text-muted">
                {overview.sales.today_recorded_count} recorded sales
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">
                Recorded Sales (All Loaded)
              </dt>
              <dd className="mt-1 text-lg font-bold">
                {formatEtb(overview.sales.selected_period_recorded_total)}
              </dd>
              <dd className="text-xs ks-text-muted">
                {overview.sales.previous_period_comparison_available
                  ? `Prior period: ${formatEtb(overview.sales.previous_period_recorded_total)}`
                  : "Prior-period comparison unavailable"}
              </dd>
            </div>
          </dl>
        </section>

        <section className="ks-surface-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold">Customer Collections</h3>
            {onNavigatePage && (
              <button
                type="button"
                onClick={() => onNavigatePage("collections")}
                className="text-xs font-semibold underline"
              >
                Open Collections
              </button>
            )}
          </div>
          <p className="text-xs ks-text-muted">
            Sale allocations and personal contribution recovery remain strictly
            separate.
          </p>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Received on Workday</dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.collections.received_today_total)}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Total Received (Loaded)</dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.collections.selected_period_received_total)}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">
                Allocated to Uncovered Sales
              </dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.collections.allocated_to_sales_uncovered)}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">
                Allocated to Personal Recovery
              </dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.collections.allocated_to_personal_recovery)}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {/* D. Outstanding Customer Balances & E. Personal Contributions and Recovery */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="ks-surface-card rounded-2xl p-5 space-y-4">
          <h3 className="text-base font-semibold">
            Outstanding Customer Balances
          </h3>
          <p className="text-xs ks-text-muted">
            Customer sale balances owed to business operations; separate from
            company shortage and personal contribution recovery.
          </p>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">
                Unpaid Customer Sale Balances
              </dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.receivables.total_unpaid_sale_balances)}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">
                Customers with Unpaid Sales
              </dt>
              <dd className="mt-1 text-base font-bold">
                {overview.receivables.customers_with_unpaid_sales_count}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Customers Owing Kenean</dt>
              <dd className="mt-1 text-base font-bold">
                {overview.receivables.customers_owing_kenean_count}
              </dd>
            </div>
          </dl>
        </section>

        <section className="ks-surface-card rounded-2xl p-5 space-y-4">
          <h3 className="text-base font-semibold">
            Personal Contributions &amp; Recovery
          </h3>
          <p className="text-xs ks-text-muted">
            Kenean&apos;s personal contributions and customer repayments owed
            back to Kenean.
          </p>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Active Contributions</dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(
                  overview.personal_contributions.total_active_contributions,
                )}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Recovered</dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(
                  overview.personal_contributions
                    .total_recovered_from_customers,
                )}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Owed to Kenean</dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(
                  overview.personal_contributions
                    .remaining_customer_debt_owed_to_kenean,
                )}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {/* F. Company Settlement */}
      <section className="ks-surface-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold">Company Settlement</h3>
            <p className="text-xs ks-text-muted">
              Only admin remittances reduce company shortage. Penalty is
              computed by the backend settlement service.
            </p>
          </div>
          {overview.settlement?.settlement_status && (
            <span className="rounded-full bg-slate-200 px-3 py-1 text-xs font-semibold text-slate-900 dark:bg-slate-700 dark:text-slate-100">
              {overview.settlement.settlement_status}
            </span>
          )}
        </div>

        {!overview.settlement ? (
          <p className="text-sm ks-text-muted">
            Select or open a workday to inspect daily settlement totals.
          </p>
        ) : (
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Daily Sales Obligation</dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.settlement.daily_sales_obligation)}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Admin Remittances</dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.settlement.admin_remittances_total)}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">Company Shortage</dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.settlement.company_shortage_amount)}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3.5">
              <dt className="text-xs ks-text-muted">
                Penalty (
                {(Number(overview.settlement.penalty_rate) * 100).toFixed(0)}%)
              </dt>
              <dd className="mt-1 text-base font-bold">
                {formatEtb(overview.settlement.penalty_amount)}
              </dd>
            </div>
          </dl>
        )}
      </section>

      {/* G. Stock Overview */}
      <section className="ks-surface-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold">Stock Overview</h3>
            <p className="text-xs ks-text-muted">
              Per-product quantities preserve each product&apos;s base unit
              without mixing incompatible units.
            </p>
          </div>
          <span className="text-xs ks-text-muted">
            Reconciled: {overview.stock.reconciled_product_count} ·
            Discrepancies: {overview.stock.discrepancy_product_count}
          </span>
        </div>

        {overview.stock.single_unit_totals && (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3">
              <dt className="text-xs ks-text-muted">Loaded</dt>
              <dd className="mt-1 text-sm font-bold">
                {overview.stock.single_unit_totals.loaded_base_qty}{" "}
                {overview.stock.single_unit_totals.base_unit_name}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3">
              <dt className="text-xs ks-text-muted">Sold</dt>
              <dd className="mt-1 text-sm font-bold">
                {overview.stock.single_unit_totals.sold_base_qty}{" "}
                {overview.stock.single_unit_totals.base_unit_name}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3">
              <dt className="text-xs ks-text-muted">Expected Return</dt>
              <dd className="mt-1 text-sm font-bold">
                {overview.stock.single_unit_totals.expected_return_base_qty}{" "}
                {overview.stock.single_unit_totals.base_unit_name}
              </dd>
            </div>
            <div className="rounded-xl border border-black/5 dark:border-white/10 p-3">
              <dt className="text-xs ks-text-muted">Recorded Return</dt>
              <dd className="mt-1 text-sm font-bold">
                {overview.stock.single_unit_totals.recorded_return_base_qty}{" "}
                {overview.stock.single_unit_totals.base_unit_name}
              </dd>
            </div>
          </dl>
        )}

        {overview.stock.per_product.length === 0 ? (
          <p className="text-sm ks-text-muted">
            No stock movements or reconciliations recorded for this workday.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-black/10 dark:border-white/10 ks-text-muted">
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 px-3">Loaded</th>
                  <th className="py-2 px-3">Sold</th>
                  <th className="py-2 px-3">Expected Return</th>
                  <th className="py-2 px-3">Recorded Return</th>
                  <th className="py-2 pl-3">Discrepancy</th>
                </tr>
              </thead>
              <tbody>
                {overview.stock.per_product.map((row) => (
                  <tr
                    key={row.product_id}
                    className="border-b border-black/5 dark:border-white/5"
                  >
                    <td className="py-2.5 pr-3 font-medium">
                      {row.product_name}{" "}
                      <span className="text-xs ks-text-muted">
                        ({row.base_unit_name})
                      </span>
                    </td>
                    <td className="py-2.5 px-3">{row.loaded_base_qty}</td>
                    <td className="py-2.5 px-3">{row.sold_base_qty}</td>
                    <td className="py-2.5 px-3">
                      {row.expected_return_base_qty}
                    </td>
                    <td className="py-2.5 px-3">
                      {row.reconciliation
                        ? row.reconciliation.physical_return_base_qty
                        : "Pending"}
                    </td>
                    <td className="py-2.5 pl-3">
                      {row.reconciliation
                        ? row.reconciliation.discrepancy_base_qty
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* H. Recent Business Activity */}
      <section className="ks-surface-card rounded-2xl p-5 space-y-4">
        <h3 className="text-base font-semibold">Recent Business Activity</h3>
        {overview.recent_activities.length === 0 ? (
          <p className="text-sm ks-text-muted">
            No recent business activity recorded yet.
          </p>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/10">
            {overview.recent_activities.map((act) => (
              <li
                key={act.id}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
              >
                <div>
                  <p className="font-medium">{act.title}</p>
                  {act.detail && (
                    <p className="text-xs ks-text-muted">{act.detail}</p>
                  )}
                  <p className="text-xs ks-text-muted">
                    {formatAddisDateTime(act.occurred_at)}
                  </p>
                </div>
                <div className="text-right font-semibold">
                  {act.amount_etb
                    ? formatEtb(act.amount_etb)
                    : (act.quantity_label ?? "")}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
