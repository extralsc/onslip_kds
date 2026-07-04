import { API_URL } from './env';
import type { PassState, StationState } from './types';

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

export const getStationState = (stationId: string): Promise<StationState> =>
  get(`/stations/${encodeURIComponent(stationId)}/state`);

export const getPassState = (): Promise<PassState> => get('/pass/state');

export const startItem = (itemId: string): Promise<unknown> =>
  post(`/items/${encodeURIComponent(itemId)}/start`);

export const readyItem = (itemId: string): Promise<unknown> =>
  post(`/items/${encodeURIComponent(itemId)}/ready`);

export const serveTable = (tableNumber: string): Promise<unknown> =>
  post(`/tables/${encodeURIComponent(tableNumber)}/served`);
