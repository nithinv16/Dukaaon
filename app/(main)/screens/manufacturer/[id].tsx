import React from 'react';
import { SellerProfileView } from '../../../../components/products/SellerProfileView';

// Texts specific to this screen; the shared ones live in SellerProfileView.
const TEXTS = {
  loading: 'Loading manufacturer details...',
  notFound: 'Manufacturer not found',
  defaultName: 'Manufacturer',
  browseHint: 'Browse products from this manufacturer.',
};

/** A manufacturer's profile and products, as seen by a retailer. */
export default function ManufacturerDetails() {
  return (
    <SellerProfileView
      sellerType="manufacturer"
      texts={TEXTS}
      logTag="[ManufacturerDetails]"
      showCategories
    />
  );
}
