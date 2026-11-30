import {
  isRetailerDetailsComplete,
  isSellerDetailsComplete,
  roleForLogin,
} from '../../utils/loginRole';

const fullSeller = {
  business_name: 'N Agencies',
  owner_name: 'Nithin',
  seller_type: 'wholesaler',
  registration_number: 'REG1',
  gst_number: '32ABCDE1234F1Z5',
  address: 'Kannampally',
};
const fullShop = { shopName: 'Kiro Test Store', ownerName: 'Test Owner', address: 'Test Road' };

describe('role can change on the login screen only until the details are complete', () => {
  describe('a seller account', () => {
    it('can switch to Retailer before the seller details exist', () => {
      expect(roleForLogin({ existingRole: 'seller', selectedRole: 'retailer', sellerDetails: null })).toBe('retailer');
    });
    it('can switch while a field is missing, even with name, owner and GST filled', () => {
      const partial = { business_name: 'N', owner_name: 'O', gst_number: 'G' };
      expect(isSellerDetailsComplete(partial)).toBe(false);
      expect(roleForLogin({ existingRole: 'seller', selectedRole: 'retailer', sellerDetails: partial })).toBe('retailer');
    });
    it('keeps the role once all details are complete', () => {
      expect(isSellerDetailsComplete(fullSeller)).toBe(true);
      expect(roleForLogin({ existingRole: 'seller', selectedRole: 'retailer', sellerDetails: fullSeller })).toBe('seller');
      expect(roleForLogin({ existingRole: 'wholesaler', selectedRole: 'retailer', sellerDetails: fullSeller })).toBe('wholesaler');
      expect(roleForLogin({ existingRole: 'manufacturer', selectedRole: 'retailer', sellerDetails: fullSeller })).toBe('manufacturer');
    });
    it('treats a manufacturer with incomplete details like any other seller', () => {
      expect(roleForLogin({ existingRole: 'manufacturer', selectedRole: 'retailer', sellerDetails: null })).toBe('retailer');
    });
  });

  describe('a retailer account', () => {
    it('can switch to Seller while the shop details are missing or placeholders', () => {
      for (const bd of [null, undefined, {}, { shopName: 'My Shop', ownerName: 'O', address: 'A' }, { shopName: 'S', ownerName: 'O', address: 'Address pending' }, { shopName: 'S', address: 'A' }]) {
        expect(isRetailerDetailsComplete(bd)).toBe(false);
        expect(roleForLogin({ existingRole: 'retailer', selectedRole: 'seller', businessDetails: bd })).toBe('seller');
      }
    });
    it('keeps the role once the shop details are complete', () => {
      expect(isRetailerDetailsComplete(fullShop)).toBe(true);
      expect(roleForLogin({ existingRole: 'retailer', selectedRole: 'seller', businessDetails: fullShop })).toBe('retailer');
    });
  });

  it('uses the pick for a number with no profile yet', () => {
    expect(roleForLogin({ existingRole: undefined, selectedRole: 'seller' })).toBe('seller');
    expect(roleForLogin({ existingRole: null, selectedRole: 'retailer' })).toBe('retailer');
    expect(roleForLogin({ existingRole: '  ', selectedRole: 'retailer' })).toBe('retailer');
  });

  it('changes nothing when the pick matches the saved role', () => {
    expect(roleForLogin({ existingRole: 'seller', selectedRole: 'seller' })).toBe('seller');
    expect(roleForLogin({ existingRole: 'retailer', selectedRole: 'retailer' })).toBe('retailer');
  });

  it('never switches any other role from the login screen', () => {
    expect(roleForLogin({ existingRole: 'admin', selectedRole: 'retailer' })).toBe('admin');
    expect(roleForLogin({ existingRole: 'delivery_partner', selectedRole: 'seller' })).toBe('delivery_partner');
  });
});
