import React from 'react';
import { scaleTextStyle, setFontScaleSetting, getFontScale, installFontScaling, FONT_SCALE } from '../../utils/fontScale';

describe('scaleTextStyle', () => {
  it('returns the style untouched at scale 1', () => {
    const style = { fontSize: 12 };
    expect(scaleTextStyle(style, 1)).toBe(style);
  });

  it('scales explicit fontSize and lineHeight, including in style arrays', () => {
    const result = scaleTextStyle([{ fontSize: 10, color: 'red' }, { lineHeight: 20 }], 1.3);
    expect(result[1]).toEqual({ fontSize: 13, lineHeight: 26 });
  });

  it('leaves text without fontSize alone so nested text is not double-scaled', () => {
    const style = { color: 'red' };
    expect(scaleTextStyle(style, 1.3)).toBe(style);
    expect(scaleTextStyle(undefined, 1.3)).toBeUndefined();
  });
});

describe('font scale setting', () => {
  afterEach(() => setFontScaleSetting('medium'));

  it('maps settings to scales and falls back to 1 for unknown values', () => {
    setFontScaleSetting('xlarge');
    expect(getFontScale()).toBe(FONT_SCALE.xlarge);
    setFontScaleSetting('bogus');
    expect(getFontScale()).toBe(1);
  });

  it('installs a wrapper over react-native Text that keeps it renderable', () => {
    expect(installFontScaling()).toBe(true);
    const mod = require('react-native/Libraries/Text/Text');
    expect(mod.default.__dukaaonFontScaled).toBe(true);
    const { Text } = require('react-native');
    expect(Text).toBe(mod.default);
    const renderer = require('react-test-renderer');
    setFontScaleSetting('large');
    let tree: any;
    renderer.act(() => {
      tree = renderer.create(React.createElement(Text, { style: { fontSize: 20 } }, 'hi'));
    });
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('"fontSize":23');
  });
});
