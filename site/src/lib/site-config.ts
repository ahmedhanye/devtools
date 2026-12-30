const DEFAULT_SITE_URL = "https://ahmedhanye.github.io/devtools";
export const SITE_NAME = "DevTools";
export const SITE_TITLE = "DevTools Documentation";
export const SITE_LANDING_TITLE =
  "DevTools — Local Performance & Web Auditing for Humans and Agents";
export const SITE_DESCRIPTION =
  "End-user documentation for DevTools — local Lighthouse performance auditing, Performance Budgets, Agent Mode, and web dashboard.";
export const SITE_OG_IMAGE_ALT =
  "DevTools — Local Lighthouse performance auditing, Performance Budgets, Agent Mode, and web dashboard.";
export const SITE_THEME_LIGHT = "#faf8f4";
export const SITE_THEME_DARK = "#0c0b0a";

/**
 * Resolves the canonical site origin URL from `NEXT_PUBLIC_SITE_URL` or falls back to the GitHub Pages URL.
 *
 * @param env - Environment variable map used to look up `NEXT_PUBLIC_SITE_URL`.
 */
export function resolveSiteUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const raw = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (raw === undefined || raw.length === 0) {
    return DEFAULT_SITE_URL;
  }
  return raw.replace(/\/+$/, "");
}

/**
 * Resolves the configured URL base path (for example `"/devtools"` for GitHub Pages) or `""` for root hosting.
 *
 * @param env - Environment variable map used to look up `NEXT_PUBLIC_SITE_URL`.
 */
export function resolveSiteBasePath(
  env: Record<string, string | undefined> = process.env,
): string {
  const pathname = new URL(resolveSiteUrl(env)).pathname.replace(/\/+$/, "");
  return pathname === "/" ? "" : pathname;
}

/**
 * Builds a base-path-prefixed static asset path (such as `/devtools/videos/...`).
 *
 * @param pathname - Site-relative asset path.
 * @param env - Optional environment variable map forwarded to `resolveSiteBasePath`.
 */
export function buildAssetPath(
  pathname: string,
  env?: Record<string, string | undefined>,
): string {
  const basePath = resolveSiteBasePath(env);
  const trimmed = pathname.trim();
  const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${basePath}${normalized}`;
}

/**
 * Builds an absolute canonical URL for a site-relative path against the resolved site origin.
 *
 * @param pathname - Site-relative route path or filename.
 * @param env - Optional environment variable map forwarded to `resolveSiteUrl`.
 */
export function buildSiteUrl(
  pathname: string,
  env?: Record<string, string | undefined>,
): string {
  const base = resolveSiteUrl(env);
  const trimmed = pathname.trim();
  if (!trimmed || trimmed === "/") {
    return `${base}/`;
  }
  const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${base}${normalized}`;
}
