/**
 * Which role an account has at login.
 *
 * Owner decision (Nov 2026): the Retailer / Seller choice on the login screen can
 * be changed until the person has completed their details (KYC). After that
 * the role is final: a different pick is ignored and they are taken to their own
 * home page, with no message. A number with no profile yet simply gets its pick.
 *
 * "Details complete" has ONE definition per side, used both here and by the
 * screen that sends people to their home page (app/(auth)/otp.tsx). Before, the
 * login check asked for 3 seller fields while the home-page check asked for 6.
 */

const SELLER_ROLES = ['seller', 'wholesaler', 'manufacturer'];

export function isSellerRole(role: string | null | undefined): boolean {
  return SELLER_ROLES.includes(String(role ?? '').trim().toLowerCase());
}

/** seller_details row with every field the seller details form requires. */
export function isSellerDetailsComplete(sd: Record<string, unknown> | null | undefined): boolean {
  return !!(
    sd &&
    sd.business_name &&
    sd.owner_name &&
    sd.seller_type &&
    sd.registration_number &&
    sd.gst_number &&
    sd.address
  );
}

/** profiles.business_details with the shop details the retailer form requires. */
export function isRetailerDetailsComplete(bd: unknown): boolean {
  if (!bd || typeof bd !== 'object') return false;
  const d = bd as Record<string, unknown>;
  return !!(
    Object.keys(d).length > 0 &&
    d.shopName &&
    d.shopName !== 'My Shop' &&
    d.ownerName &&
    d.address &&
    d.address !== 'Address pending'
  );
}

export interface LoginRoleInput {
  existingRole: string | null | undefined;
  selectedRole: string;
  /** profiles.business_details of the existing profile. */
  businessDetails?: unknown;
  /** The existing profile's seller_details row, if any. */
  sellerDetails?: Record<string, unknown> | null;
}

export function roleForLogin(input: LoginRoleInput): string {
  const existing = typeof input.existingRole === 'string' ? input.existingRole.trim() : '';
  if (!existing) return input.selectedRole; // no profile yet
  if (existing === input.selectedRole) return existing;

  if (isSellerRole(existing)) {
    return isSellerDetailsComplete(input.sellerDetails) ? existing : input.selectedRole;
  }
  if (existing === 'retailer') {
    return isRetailerDetailsComplete(input.businessDetails) ? existing : input.selectedRole;
  }
  // Any other role (admin, delivery partner...) is never switched from the login screen.
  return existing;
}

/**
 * Whether to ask "What kind of business do you run?" after the code is accepted.
 *
 * The question used to be on the login screen for everyone, and shop owners
 * often picked "Seller" (they sell to customers too). Now only people who have
 * not entered ANY business details yet see it: new numbers, and accounts that
 * picked a role but never filled its form (6 of 12 seller accounts in Dec 2026).
 * Anyone who has started their details keeps their role and goes on as before.
 */
export function needsRoleChoice(input: {
  role: string | null | undefined;
  businessDetails?: unknown;
  sellerDetails?: Record<string, unknown> | null;
}): boolean {
  const role = String(input.role ?? '').trim().toLowerCase();
  if (role && role !== 'retailer' && !isSellerRole(role)) return false; // admin, delivery partner...

  const bd = (input.businessDetails && typeof input.businessDetails === 'object'
    ? input.businessDetails
    : {}) as Record<string, unknown>;
  const startedShop = !!(bd.shopName && bd.shopName !== 'My Shop') || !!bd.ownerName ||
    !!(bd.address && bd.address !== 'Address pending');

  const sd = input.sellerDetails ?? {};
  // A name-only seller_details row is a leftover stub (14 retailers have one).
  const startedSeller = !!(sd.seller_type || sd.gst_number || sd.registration_number || sd.owner_name);

  return !startedShop && !startedSeller;
}
