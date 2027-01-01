/**
 * Single definition of the sign-in switch `VITE_AUTH_ENABLED` (pure, no imports).
 *
 * Only the string "true" counts as ON, compared case-insensitively after
 * trimming whitespace ("true", "TRUE", " True\n"). Every other value, including
 * undefined, "", "false", "1" and "yes", is OFF (fail closed).
 *
 * Used by the `/api/auth/*` route and by `resolveAuthClient`. Keep it free of
 * side effects so bundlers can evaluate it at build time.
 */
export function isAuthEnabled(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "true";
}
