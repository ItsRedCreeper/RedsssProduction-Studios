import { redirect } from "next/navigation";

/** Custom Payment Element checkout retired — use hosted Stripe Checkout from /funding. */
export default function FundingCheckoutRedirect() {
  redirect("/funding");
}
