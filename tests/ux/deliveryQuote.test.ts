jest.mock('../../services/supabase/supabase', () => ({ supabase: { rpc: jest.fn() } }));
import { supabase } from '../../services/supabase/supabase';
import { mapQuoteResponse, quoteDeliveryFee } from '../../services/delivery/deliveryQuote';

const rpc = supabase.rpc as jest.Mock;

describe('delivery fee quote from the database', () => {
  it('maps an ok quote, with free delivery off', () => {
    expect(mapQuoteResponse({
      status: 'ok', fee: 52, vehicle_type: '2 wheeler', distance_km: 6.01,
      farthest_seller_id: 's1', free_delivery_min_subtotal: null,
    })).toEqual({
      status: 'ok', fee: 52, vehicleType: '2 wheeler', distance: 6.01,
      farthestSellerId: 's1', freeDeliveryMinSubtotal: null,
    });
  });

  it('keeps the free-delivery threshold when the database sets one', () => {
    const q = mapQuoteResponse({ status: 'ok', fee: 0, vehicle_type: '2 wheeler', distance_km: 1, farthest_seller_id: 's1', free_delivery_min_subtotal: 1000 });
    expect(q).toMatchObject({ status: 'ok', fee: 0, freeDeliveryMinSubtotal: 1000 });
  });

  it('maps location problems', () => {
    expect(mapQuoteResponse({ status: 'no_location' })).toEqual({ status: 'noLocation' });
    expect(mapQuoteResponse({ status: 'seller_location_missing' })).toEqual({ status: 'sellerLocationMissing' });
  });

  it('treats a missing config or a bad fee as unavailable (app falls back)', () => {
    expect(mapQuoteResponse({ status: 'not_configured' })).toEqual({ status: 'unavailable' });
    expect(mapQuoteResponse({ status: 'ok', fee: 'abc' })).toEqual({ status: 'unavailable' });
    expect(mapQuoteResponse(null)).toEqual({ status: 'unavailable' });
  });

  it('falls back when the function is not deployed yet', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    await expect(quoteDeliveryFee(['s1'], 100, 2)).resolves.toEqual({ status: 'unavailable' });
  });

  it('throws on other errors so the cart shows "could not calculate"', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '08006', message: 'network' } });
    await expect(quoteDeliveryFee(['s1'], 100, 2)).rejects.toBeTruthy();
  });

  it('sends whole units', async () => {
    rpc.mockResolvedValueOnce({ data: { status: 'no_location' }, error: null });
    await quoteDeliveryFee(['s1', 's2'], 250.5, 3.0);
    expect(rpc).toHaveBeenLastCalledWith('quote_delivery_fee', { p_seller_ids: ['s1', 's2'], p_subtotal: 250.5, p_units: 3 });
  });
});
