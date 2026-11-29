jest.mock('../../contexts/LanguageContext', () => ({ useLanguage: () => ({ currentLanguage: 'en' }) }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AddStepper } from '../../components/shopfront/AddStepper';
import { SuccessTick } from '../../components/shopfront/SuccessTick';
import { Awning } from '../../components/shopfront/Awning';
import { Pictogram, pictogramFor } from '../../components/shopfront/Pictogram';

const labels = { addLabel: 'Add', increaseLabel: 'More', decreaseLabel: 'Less' };

describe('shopfront components', () => {
  it('AddStepper shows Add at 0 and the quantity when in cart, and fires a haptic on tap', () => {
    const Haptics = require('expo-haptics');
    const onAdd = jest.fn();
    let tree: any;
    act(() => {
      tree = renderer.create(<AddStepper quantity={0} onAdd={onAdd} onIncrement={jest.fn()} onDecrement={jest.fn()} {...labels} />);
    });
    const add = tree.root.findAll((n: any) => n.props.accessibilityLabel === 'Add' && typeof n.props.onPress === 'function')[0];
    act(() => add.props.onPress());
    expect(onAdd).toHaveBeenCalled();
    expect(Haptics.impactAsync).toHaveBeenCalled();
    act(() => {
      tree.update(<AddStepper quantity={3} onAdd={onAdd} onIncrement={jest.fn()} onDecrement={jest.fn()} {...labels} />);
    });
    expect(JSON.stringify(tree.toJSON())).toContain('"3"');
  });

  it('SuccessTick fires the success haptic when played', () => {
    const Haptics = require('expo-haptics');
    act(() => {
      renderer.create(<SuccessTick play />);
    });
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
  });

  it('Awning and pictograms render', () => {
    act(() => {
      renderer.create(<Awning unroll />);
      renderer.create(<Pictogram name={pictogramFor('Atta & Wheat')} />);
    });
    expect(pictogramFor('Mustard Oil')).toBe('oil');
    expect(pictogramFor('Toor Dal')).toBe('bowl');
    expect(pictogramFor('Something else')).toBe('packet');
  });
});
