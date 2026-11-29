// Abandoned online payments: unpaid online orders older than 15 minutes are
// hidden from the orders list and the home tracker; cash and paid orders stay.
jest.mock('../../services/supabase/supabase', () => ({ supabase: {} }));
jest.mock('../../store/auth', () => ({ useAuthStore: jest.fn() }));
jest.mock('../../hooks/useInstantTranslation', () => ({ useInstantTranslation: (t: any) => ({ t }) }));
jest.mock('../../contexts/LanguageContext', () => ({ useLanguage: () => ({ currentLanguage: 'en' }) }));
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));
jest.mock('../../utils/userFacingError', () => ({ translateNow: (s: string) => s }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

import {
  filterVisibleOrders,
  isAbandonedOnlinePayment,
  ABANDONED_ONLINE_PAYMENT_MS,
} from '../../components/navigation/ActiveOrderTracker';

const NOW = Date.parse('2026-11-28T10:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60 * 1000).toISOString();

describe('filterVisibleOrders', () => {
  it('uses a 15 minute window', () => {
    expect(ABANDONED_ONLINE_PAYMENT_MS).toBe(15 * 60 * 1000);
  });

  it('hides unpaid online orders older than 15 minutes, even when status is placed', () => {
    for (const payment_method of ['online', 'upi', 'razorpay', 'card', 'netbanking']) {
      const order = { id: payment_method, status: 'placed', payment_method, payment_status: 'pending', created_at: ago(16) };
      expect(isAbandonedOnlinePayment(order, NOW)).toBe(true);
    }
    expect(isAbandonedOnlinePayment({ status: 'cancelled', payment_method: 'online', payment_status: 'pending', created_at: ago(60) }, NOW)).toBe(true);
  });

  it('keeps unpaid online orders within 15 minutes (payment may still be in progress)', () => {
    expect(isAbandonedOnlinePayment({ payment_method: 'online', payment_status: 'pending', created_at: ago(14) }, NOW)).toBe(false);
  });

  it('keeps paid online orders and cash/COD/credit orders of any age', () => {
    expect(isAbandonedOnlinePayment({ payment_method: 'online', payment_status: 'paid', created_at: ago(600) }, NOW)).toBe(false);
    for (const payment_method of ['cod', 'cash', 'COD', 'credit', null, undefined, '']) {
      expect(isAbandonedOnlinePayment({ payment_method, payment_status: 'pending', created_at: ago(600) }, NOW)).toBe(false);
    }
  });

  it('keeps rows with no readable date', () => {
    expect(isAbandonedOnlinePayment({ payment_method: 'online', payment_status: 'pending', created_at: null }, NOW)).toBe(false);
  });

  it('filters a list, keeping order', () => {
    const rows = [
      { id: 'a', payment_method: 'cod', payment_status: 'pending', created_at: ago(120) },
      { id: 'b', payment_method: 'online', payment_status: 'pending', created_at: ago(30) },
      { id: 'c', payment_method: 'online', payment_status: 'paid', created_at: ago(30) },
      { id: 'd', payment_method: 'upi', payment_status: 'pending', created_at: ago(2) },
    ];
    expect(filterVisibleOrders(rows, NOW).map((o) => o.id)).toEqual(['a', 'c', 'd']);
    expect(filterVisibleOrders(null, NOW)).toEqual([]);
  });
});
