/** Used by both the shop's server and its web page. Prices are in rupees. */

export interface Product {
  id: string;
  name: string;
  tiers: 1 | 2 | 3 | 4;
  price: number;
  holds: string;
}

export const products: readonly Product[] = [
  { id: 'ek', name: 'Ek', tiers: 1, price: 349, holds: 'One tier, for rice and something on top' },
  { id: 'do', name: 'Do', tiers: 2, price: 549, holds: 'Two tiers, for dal and roti kept apart' },
  { id: 'teen', name: 'Teen', tiers: 3, price: 749, holds: 'Three tiers, for a full lunch' },
  { id: 'chaar', name: 'Chaar', tiers: 4, price: 949, holds: 'Four tiers, for lunch with a friend' },
];

export const DELIVERY_FEE = 60;
export const SHOPPER_COUNT = 1000;

export const shopperId = (number: number): string => `shopper-${String(number)}`;

export type SdkStatus = 'connecting' | 'live' | 'reconnecting' | 'unauthorized' | 'closed';

export interface ShopState {
  status: SdkStatus;
  /** One character per shopper: "1" has the new checkout, "0" has the old one. */
  crowd: string;
  /** Shoppers whose most recent order failed. */
  failing: number[];
  isTrafficOn: boolean;
  isCheckoutBroken: boolean;
}

export interface ShopConfig {
  apiUrl: string;
  browserKey: string;
}

export interface Order {
  number: string;
  checkout: 'new' | 'old';
  total: number;
}
