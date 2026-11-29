jest.mock('../../utils/userFacingError', () => ({ translateNow: (s: string) => (s === 'OK' ? 'ശരി' : s) }));
import { withTranslatedOk } from '../../utils/installAlertDefaults';

describe('alert OK button', () => {
  it('adds a translated OK when an alert has no buttons', () => {
    expect(withTranslatedOk(undefined)).toEqual([{ text: 'ശരി' }]);
    expect(withTranslatedOk([])).toEqual([{ text: 'ശരി' }]);
  });
  it('translates a literal OK and leaves other buttons alone', () => {
    const onPress = jest.fn();
    expect(withTranslatedOk([{ text: 'Cancel', style: 'cancel' }, { text: 'OK', onPress }])).toEqual([
      { text: 'Cancel', style: 'cancel' },
      { text: 'ശരി', onPress },
    ]);
  });
});
