/**
 * Same phone number? Compares the last 10 digits exactly. (Substring matching let a short
 * or empty number match any customer.)
 */
export function phonesMatch(a: string, b: string): boolean {
  const da = String(a || "").replace(/\D/g, "");
  const db = String(b || "").replace(/\D/g, "");
  if (da.length < 10 || db.length < 10) return false;
  return da.slice(-10) === db.slice(-10);
}
