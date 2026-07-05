import { API, nodeRequestHandler } from '@onslip/onslip-360-node-api';
import type { Env } from '../env.js';

let initialized = false;

/**
 * Build an Onslip API client from the env Hawk key (single-tenant: this KDS
 * serves one restaurant). The SDK is initialized once with a Node request
 * handler. Requires ONSLIP_REALM / ONSLIP_KEY_ID / ONSLIP_KEY_SECRET.
 */
export function createOnslipApi(env: Env): API {
  if (!initialized) {
    API.initialize(nodeRequestHandler({ userAgent: 'onslip-kds/0.1' }));
    initialized = true;
  }
  if (!env.ONSLIP_REALM || !env.ONSLIP_KEY_ID || !env.ONSLIP_KEY_SECRET) {
    throw new Error('Onslip credentials are not configured');
  }
  return new API(env.ONSLIP_API_BASE, env.ONSLIP_REALM, env.ONSLIP_KEY_ID, env.ONSLIP_KEY_SECRET);
}
