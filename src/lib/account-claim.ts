import crypto from "crypto";
import { getServiceSupabase } from "@/lib/supabase/admin";
import { createDefaultEmailAdapter } from "@/lib/ai-workforce/specialists/sales";

/**
 * Proof of ownership for a guest customer record.
 *
 * A guest booking leaves a passwordless customer row. Someone who registers with the
 * same phone can only take it over (and its bookings) after entering a one-time code
 * that we email to the address stored on that booking.
 */

const CODE_TTL_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 3;

function claimSecret(): string {
  const secret = process.env.AUTH_SESSION_SECRET?.trim();
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("Missing dedicated AUTH_SESSION_SECRET (min 16 chars) in production.");
  }
  return "dev-claim-secret-not-for-production";
}

export function generateClaimCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashClaimCode(claimId: string, code: string, secret = claimSecret()): string {
  return crypto.createHmac("sha256", secret).update(`${claimId}:${code.trim()}`).digest("hex");
}

export function claimCodeMatches(expectedHash: string, claimId: string, code: string, secret?: string): boolean {
  if (!/^\d{6}$/.test(code.trim())) return false;
  const actual = Buffer.from(hashClaimCode(claimId, code, secret), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** a***@gmail.com : enough for the owner to recognise it, not enough to learn the address. */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.trim().split("@");
  if (!domain) return "your email";
  return `${local.slice(0, 1)}***@${domain}`;
}

export { phonesMatch } from "@/lib/phone-match";

export type StartClaimResult =
  | { ok: true; maskedEmail: string }
  | { ok: false; reason: "rate_limited" | "email_failed"; error: string };

export async function startGuestClaim(customerId: string, email: string): Promise<StartClaimResult> {
  const supabase = getServiceSupabase();
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from("account_claims")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", customerId)
    .gte("created_at", since);
  if ((count ?? 0) >= MAX_SENDS_PER_HOUR) {
    return {
      ok: false,
      reason: "rate_limited",
      error: "Too many codes requested. Please try again in an hour.",
    };
  }

  const code = generateClaimCode();
  const id = `clm-${crypto.randomUUID()}`;
  const { error } = await supabase.from("account_claims").insert({
    id,
    customer_id: customerId,
    email: email.trim().toLowerCase(),
    code_hash: hashClaimCode(id, code),
    expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
  });
  if (error) {
    return { ok: false, reason: "email_failed", error: "Could not start verification. Please try again." };
  }

  const sent = await createDefaultEmailAdapter().sendApprovedEmail({
    to: email.trim(),
    subject: "Your FlowGuard verification code",
    body: [
      `Your FlowGuard code is ${code}.`,
      "",
      "Enter it to link your earlier bookings to your new account. It expires in 15 minutes.",
      "If you did not ask for this, ignore this email. Nothing will be linked.",
    ].join("\n"),
  });
  if (!sent.ok) {
    return { ok: false, reason: "email_failed", error: "We could not send the code. Please try again shortly." };
  }
  return { ok: true, maskedEmail: maskEmail(email) };
}

export async function verifyGuestClaim(
  customerId: string,
  email: string,
  code: string
): Promise<boolean> {
  const supabase = getServiceSupabase();
  const { data: rows } = await supabase
    .from("account_claims")
    .select("id, code_hash, attempts, expires_at, consumed_at")
    .eq("customer_id", customerId)
    .eq("email", email.trim().toLowerCase())
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  const claim = rows?.[0];
  if (!claim || (claim.attempts ?? 0) >= MAX_ATTEMPTS) return false;

  // Count the attempt first, so guesses cannot be raced.
  await supabase
    .from("account_claims")
    .update({ attempts: (claim.attempts ?? 0) + 1 })
    .eq("id", claim.id);

  if (!claimCodeMatches(String(claim.code_hash), String(claim.id), code)) return false;

  await supabase
    .from("account_claims")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", claim.id);
  return true;
}
