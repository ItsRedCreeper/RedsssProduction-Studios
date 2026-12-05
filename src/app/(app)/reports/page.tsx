import type { Metadata } from "next";
import { ReportsPage } from "@/components/reports/ReportsPage";

export const metadata: Metadata = {
  title: "Reports",
};

export const instant = false;

export default function Page() {
  return <ReportsPage />;
}
