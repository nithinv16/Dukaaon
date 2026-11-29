import { supabase } from '../supabase/supabase';

/**
 * Delivery fee quote from the database (`quote_delivery_fee`, rules in
 * app_config key 'delivery_fee'). The database decides the fee and whether
 * free delivery applies; the app only shows the answer.
 *
 * 'unavailable' means the database cannot quote yet (function not deployed or
 * no config row). Callers then fall back to the built-in formula in
 * store/cart.ts, which uses the same tiers.
 */
export type DeliveryQuote =
  | {
      status: 'ok';
      fee: number;
      vehicleType: string;
      distance: number;
      farthestSellerId: string;
      /** Subtotal from which delivery is free, or null when there is no free delivery. */
      freeDeliveryMinSubtotal: number | null;
    }
  | { status: 'noLocation' }
  | { status: 'sellerLocationMissing' }
  | { status: 'unavailable' };

// PostgREST "function not found" and Postgres "undefined function".
const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883']);

const toNumberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** Maps the RPC's jsonb answer. Exported for tests. */
export function mapQuoteResponse(data: any): DeliveryQuote {
  switch (data?.status) {
    case 'ok': {
      const fee = toNumberOrNull(data.fee);
      if (fee === null || fee < 0) return { status: 'unavailable' };
      return {
        status: 'ok',
        fee,
        vehicleType: String(data.vehicle_type ?? ''),
        distance: toNumberOrNull(data.distance_km) ?? 0,
        farthestSellerId: String(data.farthest_seller_id ?? ''),
        freeDeliveryMinSubtotal: toNumberOrNull(data.free_delivery_min_subtotal),
      };
    }
    case 'no_location':
      return { status: 'noLocation' };
    case 'seller_location_missing':
    case 'no_sellers':
      return { status: 'sellerLocationMissing' };
    default:
      // 'not_configured' or anything unexpected.
      return { status: 'unavailable' };
  }
}

/** Throws on network/permission errors so the caller can show "could not work out the fee". */
export async function quoteDeliveryFee(
  sellerIds: string[],
  subtotal: number,
  units: number
): Promise<DeliveryQuote> {
  const { data, error } = await supabase.rpc('quote_delivery_fee', {
    p_seller_ids: sellerIds,
    p_subtotal: subtotal,
    p_units: Math.round(units),
  });
  if (error) {
    if (MISSING_FUNCTION_CODES.has((error as any).code)) return { status: 'unavailable' };
    throw error;
  }
  return mapQuoteResponse(data);
}
