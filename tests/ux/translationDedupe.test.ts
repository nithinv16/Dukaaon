jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
const mockProxyTranslate = jest.fn();
jest.mock('../../services/ai/aiProxyClient', () => ({
  proxyTranslate: (...args: any[]) => mockProxyTranslate(...args),
  proxyDetectLanguage: jest.fn(),
}));
import { translationService } from '../../services/translationService';

describe('translation batches', () => {
  it('sends a text once when two screens ask for it at the same time', async () => {
    let release: (v: string[]) => void = () => {};
    mockProxyTranslate.mockImplementation(
      (texts: string[]) => new Promise<string[]>(resolve => { release = () => resolve(texts.map(t => `ml:${t}`)); })
    );
    await (translationService as any).initialize?.();
    const a = translationService.translateBatch(['Zq Rice X', 'Zq Dal X'], 'ml' as any);
    await new Promise(r => setTimeout(r, 0));
    const b = translationService.translateBatch(['Zq Rice X', 'Zq Dal X'], 'ml' as any);
    await new Promise(r => setTimeout(r, 0));
    release([]);
    const [ra, rb] = await Promise.all([a, b]);
    expect(mockProxyTranslate).toHaveBeenCalledTimes(1);
    expect(ra.map(r => r.translatedText)).toEqual(['ml:Zq Rice X', 'ml:Zq Dal X']);
    expect(rb.map(r => r.translatedText)).toEqual(['ml:Zq Rice X', 'ml:Zq Dal X']);
  });
});
