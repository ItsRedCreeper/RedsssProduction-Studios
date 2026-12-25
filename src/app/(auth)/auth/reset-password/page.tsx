import { redirect } from "next/navigation";
import { loginPath, safeNextPath } from "@/lib/login-url";

/** Email-based reset retired — use Forgot password on /login. */
export default async function ResetPasswordRedirect({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next, "/");
  redirect(`${loginPath(next)}&mode=forgot`);
}
