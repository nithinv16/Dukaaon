jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
jest.mock('../../utils/location', () => ({ requestLocationWithFallbacks: jest.fn(), safeReverseGeocode: jest.fn() }));
import { useLocationStore, DEFAULT_DISTANCE_KM } from '../../store/location';

const s = () => useLocationStore.getState();

describe('distance setting per account', () => {
  it('keeps the old phone-wide distance for the first account, then separates accounts', () => {
    s().setDistanceFilter(45); // saved before the update, no account yet
    s().setActiveUser('stores');
    expect(s().distanceFilter).toBe(45);

    s().setActiveUser(null); // logout
    expect(s().distanceFilter).toBe(DEFAULT_DISTANCE_KM);

    s().setActiveUser('newShop'); // new account on the same phone
    expect(s().distanceFilter).toBe(DEFAULT_DISTANCE_KM);
    s().setDistanceFilter(10);

    s().setActiveUser('stores');
    expect(s().distanceFilter).toBe(45);
    s().setActiveUser('newShop');
    expect(s().distanceFilter).toBe(10);
  });
});
