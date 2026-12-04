import { cookies } from "next/headers";
import { getServiceSupabase } from "@/lib/supabase/admin";
import {
  CUSTOMER_SESSION_COOKIE,
  PLUMBER_SESSION_COOKIE,
  readSessionClaims,
  signCustomerSessionToken,
  signPlumberSessionToken,
  type SessionRole,
} from "@/lib/customer-session";

export interface RevocationRow {
  kind: "jti" | "subject";
  key: string;
  valid_after: string;
}

/**
 * Pure decision: is a token (jti, iat) revoked given the matching rows?
 * A subject row revokes every token issued strictly before valid_after.
 */
export function isRevokedByRows(
  rows: RevocationRow[],
  claims: { jti?: string; iat?: number }
): boolean {
  for (const row of rows) {
    if (row.kind === "jti" && claims.jti && row.key === claims.jti) return true;
    if (row.kind === "subject") {
      const cutoff = Date.parse(row.valid_after);
      if (Number.isFinite(cutoff) && (claims.iat ?? 0) < cutoff) return true;
    }
  }
  return false;
}

const cookieName = (role: SessionRole) =>
  role === "customer" ? CUSTOMER_SESSION_COOKIE : PLUMBER_SESSION_COOKIE;

/** True when the signed cookie session was revoked. Fails open on DB errors. */
export async function isCookieSessionRevoked(
  role: SessionRole,
  token: string | undefined
): Promise<boolean> {
  const claims = readSessionClaims(token, role);
  if (!claims) return true;
  try {
    const sb = getServiceSupabase();
    const keys = [claims.jti, `${role}:${claims.id}`].filter(Boolean) as string[];
    const { data, error } = await sb
      .from("session_revocations")
      .select("kind, key, valid_after")
      .in("key", keys);
    if (error) return false; // table not migrated yet
    return isRevokedByRows((data ?? []) as RevocationRow[], claims);
  } catch {
    return false;
  }
}

/** Revoke just the current browser's token (logout). */
export async function revokeCurrentSession(role: SessionRole): Promise<void> {
  try {
    const token = (await cookies()).get(cookieName(role))?.value;
    const claims = readSessionClaims(token, role);
    if (!claims?.jti) return;
    const sb = getServiceSupabase();
    await sb
      .from("session_revocations")
      .delete()
      .lt("expires_at", new Date().toISOString());
    await sb.from("session_revocations").upsert(
      {
        kind: "jti",
        key: claims.jti,
        valid_after: new Date().toISOString(),
        expires_at: new Date(claims.exp).toISOString(),
      },
      { onConflict: "kind,key" }
    );
  } catch {
    // Never block logout on revocation bookkeeping.
  }
}

/**
 * Revoke every existing session for an account (password change, forced
 * sign-out). With keepCurrent, a fresh cookie is issued so the person making
 * the change stays signed in on this device.
 */
export async function revokeAllSessionsForSubject(
  role: SessionRole,
  subjectId: string,
  options?: { keepCurrent?: boolean }
): Promise<void> {
  try {
    await getServiceSupabase().from("session_revocations").upsert(
      {
        kind: "subject",
        key: `${role}:${subjectId}`,
        valid_after: new Date().toISOString(),
        expires_at: null,
      },
      { onConflict: "kind,key" }
    );
    if (options?.keepCurrent) {
      // Make sure the fresh token's iat is strictly after valid_after.
      await new Promise((r) => setTimeout(r, 5));
      const token =
        role === "customer"
          ? signCustomerSessionToken(subjectId)
          : signPlumberSessionToken(subjectId);
      (await cookies()).set(cookieName(role), token, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
        maxAge: 60 * 60 * 24 * 7,
      });
    }
  } catch {
    // Best effort; the password change itself already succeeded.
  }
}
