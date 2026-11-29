import { thumbUrl } from '../../utils/imageThumb';

const BASE = 'https://abc.supabase.co';

describe('thumbUrl', () => {
  it('turns a Supabase public object URL into a render URL', () => {
    expect(thumbUrl(`${BASE}/storage/v1/object/public/products/seller/rice.jpg`, 208, true)).toBe(
      `${BASE}/storage/v1/render/image/public/products/seller/rice.jpg?width=208&height=208&resize=contain&quality=70`
    );
  });

  it('keeps an existing query on public URLs', () => {
    expect(thumbUrl(`${BASE}/storage/v1/object/public/products/a.png?v=2`, 240, true)).toBe(
      `${BASE}/storage/v1/render/image/public/products/a.png?v=2&width=240&height=240&resize=contain&quality=70`
    );
  });

  it('returns the original URL while transformations are switched off', () => {
    const url = `${BASE}/storage/v1/object/public/products/a.png`;
    expect(thumbUrl(url, 208)).toBe(url);
  });
  it('leaves signed URLs untouched', () => {
    const signed = `${BASE}/storage/v1/object/sign/products/a.png?token=eyJabc`;
    expect(thumbUrl(signed, 208, true)).toBe(signed);
  });

  it('leaves render URLs and other hosts untouched', () => {
    const render = `${BASE}/storage/v1/render/image/public/products/a.png?width=100`;
    expect(thumbUrl(render, 208, true)).toBe(render);
    const other = 'https://cdn.example.com/images/a.jpg';
    expect(thumbUrl(other, 208, true)).toBe(other);
  });

  it('returns null for null, undefined and empty', () => {
    expect(thumbUrl(null, 208)).toBeNull();
    expect(thumbUrl(undefined, 208)).toBeNull();
    expect(thumbUrl('', 208)).toBeNull();
    expect(thumbUrl('   ', 208)).toBeNull();
  });
});
