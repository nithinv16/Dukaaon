import { itemLinesFromText, joinSearchItems, productTermsFromQuery, splitSearchItems } from '../../utils/searchQuery';

describe('productTermsFromQuery', () => {
  it('drops quantities and units', () => {
    expect(productTermsFromQuery('Sugar 5 kg')).toBe('Sugar');
    expect(productTermsFromQuery('Aashirvaad Atta 10kg')).toBe('Aashirvaad Atta');
    expect(productTermsFromQuery('2 packet Maggi')).toBe('Maggi');
    expect(productTermsFromQuery('Fortune oil 1.5 ltr x 2')).toBe('Fortune oil');
    expect(productTermsFromQuery('Toor dal - 500 gm')).toBe('Toor dal');
    expect(productTermsFromQuery('Salt 2 kg ₹40')).toBe('Salt');
    expect(productTermsFromQuery('Parle G 12 pcs')).toBe('Parle G');
    expect(productTermsFromQuery('Sugar 5')).toBe('Sugar');
    expect(productTermsFromQuery('  rice   ')).toBe('rice');
  });
  it('keeps product words that only look like units or numbers', () => {
    expect(productTermsFromQuery('7up')).toBe('7up');
    expect(productTermsFromQuery('Good Day biscuit')).toBe('Good Day biscuit');
    expect(productTermsFromQuery('Lux soap')).toBe('Lux soap');
    expect(productTermsFromQuery('Boost')).toBe('Boost');
  });
  it('keeps the original when nothing else is left', () => {
    expect(productTermsFromQuery('5 kg')).toBe('5 kg');
    expect(productTermsFromQuery('')).toBe('');
  });
  it('works on Indian-language words', () => {
    expect(productTermsFromQuery('चीनी 5 kg')).toBe('चीनी');
    expect(productTermsFromQuery('പഞ്ചസാര 2 kg')).toBe('പഞ്ചസാര');
  });
});

describe('itemLinesFromText', () => {
  it('splits a list into clean lines', () => {
    expect(itemLinesFromText(['Sugar 5 kg\nAashirvaad Atta 10 kg', 'Salt 2 kg'])).toEqual([
      'Sugar 5 kg',
      'Aashirvaad Atta 10 kg',
      'Salt 2 kg',
    ]);
  });
  it('drops numbering, blank lines, repeats and lines with no letters', () => {
    expect(itemLinesFromText(['1. Sugar 5 kg\n\n2) sugar 5 kg\n- Tea\n-----\n500'])).toEqual(['Sugar 5 kg', 'Tea']);
  });
});

describe('splitSearchItems / joinSearchItems', () => {
  it('splits a joined list back into its items', () => {
    const joined = joinSearchItems(['Sugar 5 kg', 'Aashirvaad Atta 10 kg', 'Salt, 2 kg']);
    expect(joined).toBe('Sugar 5 kg, Aashirvaad Atta 10 kg, Salt 2 kg');
    expect(splitSearchItems(joined)).toEqual(['Sugar 5 kg', 'Aashirvaad Atta 10 kg', 'Salt 2 kg']);
  });
  it('keeps a single search as one item', () => {
    expect(splitSearchItems('Sugar 5 kg')).toEqual(['Sugar 5 kg']);
    expect(splitSearchItems('Atta 1,000 g')).toEqual(['Atta 1,000 g']);
  });
  it('accepts typed lists with commas, semicolons or new lines', () => {
    expect(splitSearchItems('sugar, atta; salt\ntea')).toEqual(['sugar', 'atta', 'salt', 'tea']);
  });
});
