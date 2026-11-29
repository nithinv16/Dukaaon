/**
 * Regression: removing an item right after adding it must delete the server
 * row. It used to delete by the line's temporary client id, matched nothing,
 * and the item came back on the next refresh.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { fetch: jest.fn(() => Promise.resolve({ isConnected: true })), addEventListener: jest.fn(() => () => {}) } }));
jest.mock('../../utils/userFacingError', () => ({ translateNow: (s: string) => s }));
jest.mock('../../store/cartOfflineSync', () => ({
  persistCartSnapshot: jest.fn(() => Promise.resolve()),
  readCartSnapshot: jest.fn(() => Promise.resolve(null)),
  clearCartSnapshot: jest.fn(() => Promise.resolve()),
  markCartDirty: jest.fn(() => Promise.resolve()),
  isCartDirty: jest.fn(() => Promise.resolve(false)),
  reconcileCartWithServer: jest.fn(),
  clearCartDirty: jest.fn(() => Promise.resolve()),
}));

type Row = { id: string; retailer_id: string; product_id: string; variant_id: string | null; quantity: number; price: number; seller_id: string };
const mockDb: { rows: Row[]; nextId: number; releaseInsert: (() => void) | null } = { rows: [], nextId: 1, releaseInsert: null };

function mockQuery(table: string) {
  const filters: [string, any, 'eq' | 'is'][] = [];
  let op: 'select' | 'delete' | 'update' | 'insert' = 'select';
  let payload: any;
  const match = (r: any) => filters.every(([k, v, kind]) => (kind === 'is' ? (r[k] ?? null) === v : r[k] === v));
  const run = async () => {
    if (table !== 'cart_items') return { data: [], error: null };
    if (op === 'insert') {
      await new Promise<void>((resolve) => { mockDb.releaseInsert = resolve; }); // slow network
      mockDb.rows.push({ id: `row${mockDb.nextId++}`, variant_id: null, ...payload });
      return { data: null, error: null };
    }
    if (op === 'delete') { mockDb.rows = mockDb.rows.filter((r) => !match(r)); return { data: null, error: null }; }
    if (op === 'update') { mockDb.rows.filter(match).forEach((r) => Object.assign(r, payload)); return { data: null, error: null }; }
    return { data: mockDb.rows.filter(match), error: null };
  };
  const b: any = {
    select: () => b,
    eq: (k: string, v: any) => { filters.push([k, v, 'eq']); return b; },
    is: (k: string, v: any) => { filters.push([k, v, 'is']); return b; },
    in: () => b, order: () => b, limit: () => b,
    delete: () => { op = 'delete'; return b; },
    update: (p: any) => { op = 'update'; payload = p; return b; },
    insert: (p: any) => { op = 'insert'; payload = p; return run(); },
    maybeSingle: async () => { const r = await run(); return { data: (r.data as any[])[0] ?? null, error: null }; },
    single: async () => { const r = await run(); return { data: (r.data as any[])[0] ?? null, error: null }; },
    then: (res: any, rej: any) => run().then(res, rej),
  };
  return b;
}
jest.mock('../../services/supabase/supabase', () => ({
  supabase: { from: (t: string) => mockQuery(t), rpc: jest.fn(() => Promise.resolve({ data: null, error: null })), channel: jest.fn() },
}));
jest.mock('../../store/auth', () => ({ useAuthStore: { getState: () => ({ user: { id: 'retailer1' } }), subscribe: () => () => {} } }));

import { useCartStore } from '../../store/cart';

const flush = () => new Promise((r) => setTimeout(r, 0));

it('remove right after add deletes the server row once the insert lands', async () => {
  useCartStore.setState({ items: [] } as any);
  (useCartStore.getState() as any).fetchCartItems = jest.fn(() => Promise.resolve());
  const { synced } = await useCartStore.getState().addToCart({
    uniqueId: '', product_id: 'p1', name: 'Atta 10 kg', price: '455', quantity: 1,
    image_url: '', unit: 'kg', seller_id: 's1',
  } as any);
  await flush();
  const tempId = useCartStore.getState().items[0].uniqueId;
  const removing = useCartStore.getState().removeItem(tempId); // insert still in flight
  await flush();
  expect(useCartStore.getState().items).toHaveLength(0);
  mockDb.releaseInsert?.(); // the slow insert now reaches the server
  await synced;
  await removing;
  expect(mockDb.rows).toHaveLength(0);
});
