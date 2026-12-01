import {
  isRetailerDetailsComplete,
  isSellerDetailsComplete,
  needsRoleChoice,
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

describe('needsRoleChoice: ask the business type only before any details exist', () => {
  it('asks a new number and an account with no details', () => {
    expect(needsRoleChoice({ role: 'retailer' })).toBe(true);
    expect(needsRoleChoice({ role: 'seller', sellerDetails: null })).toBe(true);
    expect(needsRoleChoice({ role: 'retailer', businessDetails: { shopName: 'My Shop', address: 'Address pending' } })).toBe(true);
    expect(needsRoleChoice({ role: 'retailer', sellerDetails: { business_name: 'Stub only' } })).toBe(true);
  });
  it('does not ask once any details are entered', () => {
    expect(needsRoleChoice({ role: 'retailer', businessDetails: fullShop })).toBe(false);
    expect(needsRoleChoice({ role: 'retailer', businessDetails: { ownerName: 'O' } })).toBe(false);
    expect(needsRoleChoice({ role: 'seller', sellerDetails: fullSeller })).toBe(false);
    expect(needsRoleChoice({ role: 'seller', sellerDetails: { business_name: 'N', gst_number: 'G' } })).toBe(false);
  });
  it('never asks other roles', () => {
    expect(needsRoleChoice({ role: 'admin' })).toBe(false);
    expect(needsRoleChoice({ role: 'delivery_partner' })).toBe(false);
  });
});
