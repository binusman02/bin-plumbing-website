import { connection } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getVerifiedAppRole } from "@/lib/auth-role";
import { resolvePortalActor } from "@/lib/portal-auth";

export const instant = false;

export const metadata = {
  title: "FlowGuard",
  robots: { index: false, follow: false },
};

/**
 * Installed-app entry point (manifest start_url). Opens the right portal for
 * the signed-in role, or the customer sign-in screen, so the installed app
 * never lands on the marketing website.
 */
export default async function AppEntryPage() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const role = user ? getVerifiedAppRole(user) : null;
  if (role === "admin") redirect("/admin");
  if (role === "plumber") redirect("/plumber");
  if (role === "customer") redirect("/customer");

  const plumber = await resolvePortalActor("plumber").catch(() => null);
  if (plumber) redirect("/plumber");
  redirect("/customer");
}
