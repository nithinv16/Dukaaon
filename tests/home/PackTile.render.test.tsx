/**
 * PackTile (Shopfront Home): pack size, prices and Add / stepper wiring.
 */
import React from 'react';
import renderer, { act } from 'react-test-renderer';

jest.mock('../../contexts/LanguageContext', () => ({ useLanguage: () => ({ currentLanguage: 'en' }) }));
jest.mock('../../utils/displayFont', () => ({ useDisplayFont: () => undefined }));
jest.mock('../../services/translationService', () => ({
  translationService: { getCachedTranslationSync: () => null },
}));
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => true, isReducedMotion: () => true }));
jest.mock('../../utils/haptics', () => ({ tapHaptic: jest.fn(), successHaptic: jest.fn(), warningHaptic: jest.fn() }));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const Stub = (props: any) => React.createElement('Svg', props, props.children);
  return { __esModule: true, default: Stub, Svg: Stub, Path: Stub, Circle: Stub, Rect: Stub };
});

import { PackTile } from '../../components/shopfront/PackTile';

function texts(tree: renderer.ReactTestRenderer): string[] {
  return tree.root
    .findAll((node) => (node.type as any) === 'Text' || (node.type as any)?.displayName === 'Text')
    .map((node) => [].concat(node.props.children).join(''))
    .filter(Boolean);
}

const noop = () => { };

describe('PackTile', () => {
  it('shows the pack size, price, MRP, saving and per-kg price', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <PackTile
          name="Aashirvaad Atta 10 kg"
          price={455}
          mrp={520}
          unit="bag"
          sellerLine="Gupta Traders, 1.2 km"
          quantity={0}
          onAdd={noop}
          onIncrement={noop}
          onDecrement={noop}
        />
      );
    });
    const all = texts(tree);
    expect(all).toEqual(expect.arrayContaining(['10 kg', '₹455', '₹520', 'Save ₹65', 'Gupta Traders, 1.2 km', 'Add']));
    expect(all).toContain('₹45.5/kg');
  });

  it('shows the unit word and "Min. N" when no size is stated', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <PackTile name="Parle-G" price={50} unit="box" minQuantity={4} quantity={0} onAdd={noop} onIncrement={noop} onDecrement={noop} />
      );
    });
    const all = texts(tree);
    expect(all).toEqual(expect.arrayContaining(['box', 'Min. 4 box', '₹50']));
    expect(all.some((t) => t.startsWith('Save'))).toBe(false);
  });

  it('calls onAdd, and shows the cart quantity in the stepper', () => {
    const onAdd = jest.fn();
    const onIncrement = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <PackTile name="Toor Dal 1 kg" price={148} quantity={0} onAdd={onAdd} onIncrement={onIncrement} onDecrement={noop} />
      );
    });
    const add = tree.root.find((n) => n.props.accessibilityLabel === 'Add' && typeof n.props.onPress === 'function');
    act(() => add.props.onPress());
    expect(onAdd).toHaveBeenCalledTimes(1);

    act(() => {
      tree.update(
        <PackTile name="Toor Dal 1 kg" price={148} quantity={2} onAdd={onAdd} onIncrement={onIncrement} onDecrement={noop} />
      );
    });
    expect(texts(tree)).toContain('2');
    const plus = tree.root.find((n) => n.props.accessibilityLabel === 'Increase quantity' && typeof n.props.onPress === 'function');
    act(() => plus.props.onPress());
    expect(onIncrement).toHaveBeenCalledTimes(1);
  });
});
