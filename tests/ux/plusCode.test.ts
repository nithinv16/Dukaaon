import { isPlusCode, stripPlusCode } from '../../utils/plusCode';

describe('plus codes in addresses', () => {
  it('recognises short and full plus codes', () => {
    expect(isPlusCode('9RVR+X37')).toBe(true);
    expect(isPlusCode('7J4V9RVR+X37')).toBe(true);
    expect(isPlusCode('Kannampally')).toBe(false);
    expect(isPlusCode('12/345')).toBe(false);
  });

  it('removes the plus code from a saved address', () => {
    expect(stripPlusCode('9RVR+X37, Kannampally, Kottayam, Kerala, 686508, India'))
      .toBe('Kannampally, Kottayam, Kerala, 686508, India');
  });

  it('leaves a normal address unchanged', () => {
    expect(stripPlusCode('MG Road, Kochi, Kerala')).toBe('MG Road, Kochi, Kerala');
  });

  it('returns null when nothing readable is left', () => {
    expect(stripPlusCode('9RVR+X37')).toBeNull();
    expect(stripPlusCode('')).toBeNull();
    expect(stripPlusCode(null)).toBeNull();
  });
});
