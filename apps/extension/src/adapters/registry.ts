import { linkedinAdapter } from './linkedin';
import { naukriAdapter } from './naukri';
import { indeedAdapter } from './indeed';
import { genericAdapter, hiristAdapter, shineAdapter } from './other-portals';
import type { PortalAdapter } from './types';

export const PORTAL_ADAPTERS: readonly PortalAdapter[] = [
  linkedinAdapter,
  naukriAdapter,
  indeedAdapter,
  hiristAdapter,
  shineAdapter,
  genericAdapter,
];

export function resolvePortalAdapter(url: string): PortalAdapter {
  return PORTAL_ADAPTERS.find((adapter) => adapter.matches(url)) ?? genericAdapter;
}
