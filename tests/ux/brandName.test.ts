import { normalizeBrandSpelling } from '../../utils/brandName';

describe('Malayalam brand spelling', () => {
  it('fixes machine-translated variants, keeping the suffix', () => {
    expect(normalizeBrandSpelling('ഡുകാവോണിലേക്ക് സ്വാഗതം!', 'ml')).toBe('ദുക്കാഓണിലേക്ക് സ്വാഗതം!');
    expect(normalizeBrandSpelling('ഡുക്കാവോൺ', 'ml')).toBe('ദുക്കാഓൺ');
  });
  it('replaces the Latin word, including hyphen suffixes', () => {
    expect(normalizeBrandSpelling('Dukaaon ഉപയോഗിച്ച്', 'ml')).toBe('ദുക്കാഓൺ ഉപയോഗിച്ച്');
    expect(normalizeBrandSpelling('Dukaaon-ൽ ലോഗിൻ', 'ml')).toBe('ദുക്കാഓണിൽ ലോഗിൻ');
    expect(normalizeBrandSpelling('Dukaaon-ന് മൈക്ക്', 'ml')).toBe('ദുക്കാഓണിന് മൈക്ക്');
    expect(normalizeBrandSpelling('DukaaOn-ലെ കട', 'ml')).toBe('ദുക്കാഓണിലെ കട');
  });
  it('leaves the correct spelling and other languages alone', () => {
    expect(normalizeBrandSpelling('ദുക്കാഓണിലേക്ക് സ്വാഗതം', 'ml')).toBe('ദുക്കാഓണിലേക്ക് സ്വാഗതം');
    expect(normalizeBrandSpelling('Welcome to Dukaaon', 'hi')).toBe('Welcome to Dukaaon');
  });
});
