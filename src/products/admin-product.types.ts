import type { FulfillmentMode } from '../product-variants/product-variant.entity.js';

export type AdminProductImageResponse = {
  id: string;
  url: string;
  altText: string | null;
  sortOrder: number;
};

export type AdminProductVariantResponse = {
  id: string;
  productId: string;
  sku: string;
  material: string;
  color: string;
  price: string;
  unitCost: string | null;
  currency: 'SYP';
  fulfillmentMode: FulfillmentMode;
  stockQuantity: number;
  estimatedProductionDays: number | null;
  isActive: boolean;
  isAvailable: boolean;
};

export type AdminProductResponse = {
  id: string;
  categoryId: string | null;
  title: string;
  description: string;
  isActive: boolean;
  images: AdminProductImageResponse[];
  variants: AdminProductVariantResponse[];
  startingPrice: string | null;
};
