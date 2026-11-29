import * as Location from 'expo-location';
import {
  formatGeocodedAddress,
  safeReverseGeocode,
  ensureLocationServicesEnabled,
  requestLocationWithFallbacks,
} from '../../utils/location';

jest.mock('expo-location', () => ({
  Accuracy: {
    Lowest: 1,
    Low: 2,
    Balanced: 3,
    High: 4,
    Highest: 5,
    BestForNavigation: 6,
  },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getProviderStatusAsync: jest.fn(),
  enableNetworkProviderAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
}));

describe('utils/location', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('formatGeocodedAddress', () => {
    it('formats address parts without duplicates', () => {
      const address: Location.LocationGeocodedAddress = {
        name: 'Shop 42',
        street: 'Main Bazaar Road',
        subregion: 'Connaught Place',
        city: 'New Delhi',
        region: 'Delhi',
        postalCode: '110001',
        country: 'India',
        district: 'Central Delhi',
        isoCountryCode: 'IN',
        timezone: null,
        formattedAddress: null,
      };

      const result = formatGeocodedAddress(address);
      expect(result).toContain('Shop 42');
      expect(result).toContain('Main Bazaar Road');
      expect(result).toContain('New Delhi');
      expect(result).toContain('110001');
    });

    it('returns "Location detected" when all fields are empty', () => {
      const address: Location.LocationGeocodedAddress = {
        name: null,
        street: null,
        subregion: null,
        city: null,
        region: null,
        postalCode: null,
        country: null,
        district: null,
        isoCountryCode: null,
        timezone: null,
        formattedAddress: null,
      };

      expect(formatGeocodedAddress(address)).toBe('Location detected');
    });
  });

  describe('safeReverseGeocode', () => {
    it('returns formatted address on successful reverse geocode', async () => {
      (Location.reverseGeocodeAsync as jest.Mock).mockResolvedValueOnce([
        {
          name: 'MG Road',
          city: 'Bengaluru',
          region: 'Karnataka',
          country: 'India',
        },
      ]);

      const result = await safeReverseGeocode(12.9716, 77.5946);
      expect(result).toContain('Bengaluru');
    });

    it('returns fallback "Location detected" if reverseGeocodeAsync throws', async () => {
      (Location.reverseGeocodeAsync as jest.Mock).mockRejectedValueOnce(new Error('Network error'));

      const result = await safeReverseGeocode(12.9716, 77.5946);
      expect(result).toBe('Location detected');
    });

    it('returns fallback for invalid coordinates', async () => {
      const result = await safeReverseGeocode(NaN, 77.5946);
      expect(result).toBe('Location detected');
    });
  });

  describe('ensureLocationServicesEnabled', () => {
    it('returns true if location services are already enabled', async () => {
      (Location.getProviderStatusAsync as jest.Mock).mockResolvedValueOnce({
        locationServicesEnabled: true,
      });

      const enabled = await ensureLocationServicesEnabled();
      expect(enabled).toBe(true);
      expect(Location.enableNetworkProviderAsync).not.toHaveBeenCalled();
    });

    it('calls enableNetworkProviderAsync when location services are disabled', async () => {
      (Location.getProviderStatusAsync as jest.Mock)
        .mockResolvedValueOnce({ locationServicesEnabled: false })
        .mockResolvedValueOnce({ locationServicesEnabled: true });
      (Location.enableNetworkProviderAsync as jest.Mock).mockResolvedValueOnce(undefined);

      const enabled = await ensureLocationServicesEnabled();
      expect(Location.enableNetworkProviderAsync).toHaveBeenCalled();
      expect(enabled).toBe(true);
    });
  });

  describe('requestLocationWithFallbacks', () => {
    it('returns null if foreground permissions are denied', async () => {
      (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'denied' });
      (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'denied' });

      const result = await requestLocationWithFallbacks();
      expect(result).toBeNull();
    });

    it('returns coords from Tier 1 (Balanced) on fast GPS fix', async () => {
      (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'granted' });
      (Location.getProviderStatusAsync as jest.Mock).mockResolvedValueOnce({ locationServicesEnabled: true });
      (Location.getLastKnownPositionAsync as jest.Mock).mockResolvedValueOnce(null);
      (Location.getCurrentPositionAsync as jest.Mock).mockResolvedValueOnce({
        coords: { latitude: 28.6139, longitude: 77.209, accuracy: 15 },
        timestamp: 123456789,
      });

      const result = await requestLocationWithFallbacks();
      expect(result).toEqual({
        latitude: 28.6139,
        longitude: 77.209,
        accuracy: 15,
        timestamp: 123456789,
      });
    });

    it('falls back to Tier 2 (Lowest accuracy) if Tier 1 fails', async () => {
      (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'granted' });
      (Location.getProviderStatusAsync as jest.Mock).mockResolvedValueOnce({ locationServicesEnabled: true });
      (Location.getLastKnownPositionAsync as jest.Mock).mockResolvedValueOnce(null);
      (Location.getCurrentPositionAsync as jest.Mock)
        .mockRejectedValueOnce(new Error('Tier 1 GPS timeout'))
        .mockResolvedValueOnce({
          coords: { latitude: 19.076, longitude: 72.8777, accuracy: 500 },
          timestamp: 999999,
        });

      const result = await requestLocationWithFallbacks();
      expect(result).toEqual({
        latitude: 19.076,
        longitude: 72.8777,
        accuracy: 500,
        timestamp: 999999,
      });
    });

    it('falls back to lastKnownPosition if Tier 1 and Tier 2 both fail', async () => {
      (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'granted' });
      (Location.getProviderStatusAsync as jest.Mock).mockResolvedValueOnce({ locationServicesEnabled: true });
      (Location.getLastKnownPositionAsync as jest.Mock).mockResolvedValueOnce({
        coords: { latitude: 13.0827, longitude: 80.2707, accuracy: 100 },
        timestamp: 888888,
      });
      (Location.getCurrentPositionAsync as jest.Mock)
        .mockRejectedValueOnce(new Error('Tier 1 fail'))
        .mockRejectedValueOnce(new Error('Tier 2 fail'));

      const result = await requestLocationWithFallbacks();
      expect(result).toEqual({
        latitude: 13.0827,
        longitude: 80.2707,
        accuracy: 100,
        timestamp: 888888,
      });
    });
  });
});
