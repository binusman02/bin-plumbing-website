import { connection } from "next/server";
import {
  getAllQuotations,
  getAllPayments,
  getAllServiceRequests,
  getMarketplaceSettings,
} from "@/lib/marketplace";
import FinancialsManagerClient from "@/components/admin/FinancialsManagerClient";

export const instant = false;

export const metadata = {
  title: "Financial Management & Reconciliation | Admin Portal",
};

export default async function AdminFinancialsPage() {
  await connection();
  const allQuotations = await getAllQuotations();
  const approvedQuotations = allQuotations.filter(
    (q) => q.customer_approval_status === "approved"
  );
  const payments = await getAllPayments();
  const requests = await getAllServiceRequests();
  const settings = await getMarketplaceSettings();

  return (
    <FinancialsManagerClient
      quotations={approvedQuotations}
      payments={payments}
      requests={requests}
      settings={settings}
    />
  );
}
