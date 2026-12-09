export const ADMIN_PORTAL_HOST = "admin.probet-tips.site";
const LEGACY_ADMIN_PORTAL_HOST = "admin-probet-tips.vercel.app";
export const ADMIN_PORTAL_URL = `https://${ADMIN_PORTAL_HOST}`;
export const REFERRAL_PORTAL_HOST = "affiliate.probet-tips.site";
const LEGACY_REFERRAL_PORTAL_HOST = "referrals-probet-tips.vercel.app";
export const REFERRAL_PORTAL_URL = `https://${REFERRAL_PORTAL_HOST}`;
export const USER_APP_URL = "https://probet-tips.site";

export function isAdminPortalHost(): boolean {
  return window.location.hostname === ADMIN_PORTAL_HOST || window.location.hostname === LEGACY_ADMIN_PORTAL_HOST;
}

export function isReferralPortalHost(): boolean {
  return window.location.hostname === REFERRAL_PORTAL_HOST || window.location.hostname === LEGACY_REFERRAL_PORTAL_HOST;
}

export function shouldRedirectAdminPathToPortal(): boolean {
  if (isAdminPortalHost()) return false;

  const host = window.location.hostname;
  const isWorkspacePreview =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.endsWith(".replit.dev") ||
    host.endsWith(".replit.app");

  return !isWorkspacePreview;
}
