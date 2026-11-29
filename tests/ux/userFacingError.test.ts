jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
jest.mock('../../services/ai/aiProxyClient', () => ({ proxyTranslate: jest.fn(), proxyDetectLanguage: jest.fn() }));
jest.mock('../../services/permissions/NotificationPermissionService', () => ({ NotificationPermissionService: {} }));
import { classifyError, userFacingErrorEnglish, withTimeout, NO_INTERNET_MESSAGE, SLOW_NETWORK_MESSAGE } from '../../utils/userFacingError';

describe('userFacingError', () => {
  it('classifies supabase fetch failures as offline', () => {
    const e = new Error('Failed to send a request to the Edge Function');
    e.name = 'FunctionsFetchError';
    expect(classifyError(e)).toBe('offline');
    expect(userFacingErrorEnglish(e, 'x')).toBe(NO_INTERNET_MESSAGE);
  });
  it('classifies timeouts', () => {
    expect(userFacingErrorEnglish(new Error('Request timed out after 10ms'), 'x')).toBe(SLOW_NETWORK_MESSAGE);
  });
  it('never returns raw technical messages', () => {
    expect(userFacingErrorEnglish(new Error('Edge Function not found. Please deploy'), 'Could not do it.')).toBe('Could not do it.');
  });
  it('translates fallbacks from bundled translations', () => {
    const { useSettingsStore } = require('../../store/settings');
    const { userFacingError } = require('../../utils/userFacingError');
    useSettingsStore.setState({ language: 'hi' });
    expect(userFacingError(new Error('Network request failed'), 'x')).toBe('इंटरनेट नहीं है। कृपया नेटवर्क जांचें और फिर से कोशिश करें।');
    useSettingsStore.setState({ language: 'en' });
  });
  it('withTimeout rejects slow promises', async () => {
    await expect(withTimeout(new Promise(() => {}), 10)).rejects.toMatchObject({ name: 'TimeoutError' });
    await expect(withTimeout(Promise.resolve(5), 100)).resolves.toBe(5);
  });
});
