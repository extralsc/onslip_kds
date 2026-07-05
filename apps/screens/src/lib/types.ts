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
  refiredCount: number;
  receivedAt: string;
  actualStart: string | null;
  actualReady: string | null;
}

export interface UpcomingView {
  id: string;
  tableNumber: string;
  dishName: string;
  startAt: string | null;
  reason: string | null;
  receivedAt: string;
}

export interface SiblingView {
  stationId: string;
  dishName: string;
  status: ItemStatus;
}

export interface StationState {
  stationId: string;
  items: ItemView[];
  upcoming?: UpcomingView[];
  /** tableNumber → what the other kitchens are running for this table. */
  siblings?: Record<string, SiblingView[]>;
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
  refiredCount: number;
  estimatedReadyAt: string | null;
  items: PassItemView[];
}

export interface PassState {
  orders: PassOrderView[];
}

export interface HistoryItemView {
  id: string;
  dishName: string;
  stationId: string;
  status: ItemStatus;
  actualStart: string | null;
  actualReady: string | null;
}

export interface HistoryOrderView {
  id: string;
  tableNumber: string;
  status: 'ACTIVE' | 'COMPLETE' | 'SERVED' | 'CANCELLED';
  receivedAt: string;
  completedAt: string | null;
  refiredCount: number;
  items: HistoryItemView[];
}

export interface HistoryState {
  orders: HistoryOrderView[];
}

export interface StationSettingView {
  id: string;
  name: string;
  capacity: number | null;
  active: boolean;
  screen: string | null;
  outsideKitchenPlanning: boolean;
  dishCount: number;
}

export interface DishSettingView {
  id: string;
  name: string;
  stationId: string;
  productGroup: number | null;
  prepSeconds: number;
  canBatch: boolean;
  maxBatch: number;
  holdWarmSeconds: number;
  source: string;
}

export interface SettingsState {
  stations: StationSettingView[];
  dishes: DishSettingView[];
  config: { version: number; updatedAt: string } | null;
}
