jest.mock('../../services/supabase/supabase', () => ({
  supabase: { storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://cdn/${p}` } }) }) } },
}));
import { categoryImageSource } from '../../utils/categoryImage';

const uri = (s: any) => (s && typeof s === 'object' && 'uri' in s ? s.uri : 'local');

it('prefers the database image', () => {
  expect(uri(categoryImageSource({ slug: 'rice-grains', image_url: 'https://x/own.png' }))).toBe('https://x/own.png');
});
it('maps the live top categories to distinct, fitting images', () => {
  expect(uri(categoryImageSource({ slug: 'milk-dairy', name: 'Milk & Dairy' }))).toContain('Dairy Products');
  expect(uri(categoryImageSource({ slug: 'masala-spices', name: 'Masala & Spices' }))).toContain('Vegetable Pickle');
  expect(uri(categoryImageSource({ slug: 'biscuits-snacks', name: 'Biscuits & Snacks' }))).toContain('Snacks');
  expect(uri(categoryImageSource({ slug: 'packet-food', name: 'Packet Food' }))).toContain('packaged foods');
  expect(uri(categoryImageSource({ slug: 'dal-pulses', name: 'Dal & Pulses' }))).toContain('groceries');
  expect(uri(categoryImageSource({ slug: 'tea-coffee-drinks', name: 'Tea, Coffee & Drinks' }))).toBe('local');
  expect(uri(categoryImageSource({ slug: 'soap-personal-care', name: 'Soap & Personal Care' }))).toBe('local');
});
it('does not treat toilet cleaner as oil', () => {
  expect(uri(categoryImageSource({ slug: 'toilet-cleaner', name: 'Toilet Cleaner' }))).toBe('local');
  expect(uri(categoryImageSource({ slug: 'oil-ghee', name: 'Oil & Ghee' }))).toContain('groceries');
});
