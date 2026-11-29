import { parsePackSize, pricePerBaseUnit } from '../../utils/packSize';

describe('parsePackSize', () => {
  it('reads sizes from the name or the unit field', () => {
    expect(parsePackSize('Aashirvaad Atta 10 kg', 'piece')).toMatchObject({ amount: 10, unit: 'kg', value: '10' });
    expect(parsePackSize('Toor Dal', '500 gm')).toMatchObject({ amount: 500, unit: 'g' });
    expect(parsePackSize('Fortune Oil 1 Ltr', null)).toMatchObject({ amount: 1, unit: 'l' });
    expect(parsePackSize('Parle-G 12pcs', undefined)).toMatchObject({ amount: 12, unit: 'pcs' });
  });
  it('returns null instead of guessing', () => {
    expect(parsePackSize('Basmati Rice', 'kg')).toBeNull();
    expect(parsePackSize('Model 2000 Grinder', null)).toBeNull();
  });
});

describe('pricePerBaseUnit', () => {
  it('gives per-kg and per-litre prices', () => {
    expect(pricePerBaseUnit(455, parsePackSize('Atta 10 kg'))).toEqual({ value: '45.5', unit: 'kg' });
    expect(pricePerBaseUnit(60, parsePackSize('Salt 500 g'))).toEqual({ value: '120', unit: 'kg' });
    expect(pricePerBaseUnit(30, parsePackSize('Oil 200 ml'))).toEqual({ value: '150', unit: 'l' });
  });
  it('skips 1-unit packs and pieces', () => {
    expect(pricePerBaseUnit(148, parsePackSize('Dal 1 kg'))).toBeNull();
    expect(pricePerBaseUnit(10, parsePackSize('Soap 4 pcs'))).toBeNull();
  });
  it('never shows a zero per-kg price', () => {
    expect(pricePerBaseUnit(1, parsePackSize('Brown Rice 30 kg'))).toBeNull();
    expect(pricePerBaseUnit(1, parsePackSize('Atta 10kg'))).toEqual({ value: '0.1', unit: 'kg' });
  });
});
