import { redirect } from "next/navigation";

/** Email-based reset retired — use Forgot password on /login. */
export default function ResetPasswordRedirect() {
  redirect("/login?mode=forgot");
}
