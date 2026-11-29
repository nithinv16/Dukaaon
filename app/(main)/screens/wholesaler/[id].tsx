import React from 'react';
import { SellerProfileView } from '../../../../components/products/SellerProfileView';

// Texts specific to this screen; the shared ones live in SellerProfileView.
const TEXTS = {
  loading: 'Loading wholesaler details...',
  notFound: 'Wholesaler not found',
  defaultName: 'Wholesaler',
  browseHint: 'Browse products from this wholesaler.',
};

/** A wholesaler's profile and products, as seen by a retailer. */
export default function WholesalerDetails() {
  return <SellerProfileView sellerType="wholesaler" texts={TEXTS} logTag="[WholesalerDetails]" />;
}
