// Mirrors the API response shapes (apps/api/src/views.ts).

export type ItemStatus =
  | 'WAITING'
  | 'CALLED'
  | 'STARTED'
  | 'READY'
  | 'SERVED'
  | 'HELD'
  | 'VOIDED';

export interface ItemView {
  id: string;
  orderId: string;
  tableNumber: string;
  dishId: string;
  dishName: string;
  stationId: string;
  status: ItemStatus;
  prepSeconds: number;
  comment: string | null;
  unmapped: boolean;
  actualStart: string | null;
  actualReady: string | null;
}

export interface StationState {
  stationId: string;
  items: ItemView[];
  /** tableNumber → other stations this table still has active dishes on. */
  siblings?: Record<string, string[]>;
}

export interface PassItemView {
  id: string;
  dishId: string;
  dishName: string;
  stationId: string;
  status: ItemStatus;
  unmapped: boolean;
  comment: string | null;
}

export interface PassOrderView {
  id: string;
  tableNumber: string;
  receivedAt: string;
  status: 'ACTIVE' | 'COMPLETE' | 'SERVED' | 'CANCELLED';
  items: PassItemView[];
}

export interface PassState {
  orders: PassOrderView[];
}
