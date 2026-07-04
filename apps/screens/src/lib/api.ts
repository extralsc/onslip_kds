import { API_URL } from './env';
import type {
  DishSettingView,
  HistoryState,
  PassState,
  SettingsState,
  StationSettingView,
  StationState,
} from './types';

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`GET ${path} failed (${res.status})`);
  return res.json() as Promise<T>;
}

async function post<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { method: 'POST' });
  if (!res.ok) throw new Error(`POST ${path} failed (${res.status})`);
  return res.json() as Promise<T>;
}

async function patch<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`PATCH ${path} failed (${res.status})`);
  return res.json() as Promise<T>;
}

export const getStationState = (stationId: string): Promise<StationState> =>
  get(`/stations/${encodeURIComponent(stationId)}/state`);

export const getPassState = (): Promise<PassState> => get('/pass/state');

export const startItem = (itemId: string): Promise<unknown> =>
  post(`/items/${encodeURIComponent(itemId)}/start`);

export const readyItem = (itemId: string): Promise<unknown> =>
  post(`/items/${encodeURIComponent(itemId)}/ready`);

/** Undo a done check — item goes back to cooking on the station KDS. */
export const unreadyItem = (itemId: string): Promise<unknown> =>
  post(`/items/${encodeURIComponent(itemId)}/unready`);

export const serveTable = (tableNumber: string): Promise<unknown> =>
  post(`/tables/${encodeURIComponent(tableNumber)}/served`);

export const getHistory = (): Promise<HistoryState> => get('/history');

export const reopenOrder = (orderId: string): Promise<unknown> =>
  post(`/orders/${encodeURIComponent(orderId)}/reopen`);

/** Send an order back to the kitchen to be re-cooked (reappears on the KDS). */
export const refireOrder = (orderId: string): Promise<unknown> =>
  post(`/orders/${encodeURIComponent(orderId)}/refire`);

export const getSettings = (): Promise<SettingsState> => get('/settings');

export const updateStation = (
  id: string,
  changes: Partial<Pick<StationSettingView, 'name' | 'capacity' | 'active'>>,
): Promise<unknown> => patch(`/stations/${encodeURIComponent(id)}`, changes);

export const updateDish = (
  id: string,
  changes: Partial<Pick<DishSettingView, 'prepSeconds' | 'canBatch' | 'maxBatch' | 'holdWarmSeconds'>>,
): Promise<unknown> => patch(`/dishes/${encodeURIComponent(id)}`, changes);
