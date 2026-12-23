import { ProviderSupportStatus } from '@prisma/client';

import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';

const providerDefinitions = [
  { provider: 'GREENHOUSE', envValue: env.GREENHOUSE_BOARD_TOKENS, key: 'boardToken', label: 'Greenhouse board' },
  { provider: 'LEVER', envValue: env.LEVER_SITES, key: 'site', label: 'Lever site' },
  { provider: 'ASHBY', envValue: env.ASHBY_BOARDS, key: 'boardName', label: 'Ashby board' },
] as const;

const unconfiguredProviders = [
  { provider: 'LINKEDIN', message: 'No server-side search API. Use the Chrome Extension (user-initiated) to capture jobs while browsing LinkedIn.' },
  { provider: 'NAUKRI', message: 'No server-side search API. Use the Chrome Extension (user-initiated) to capture jobs while browsing Naukri.' },
  { provider: 'INDEED', message: 'No server-side search API. Use the Chrome Extension (user-initiated) to capture jobs while browsing Indeed.' },
  { provider: 'HIRIST', message: 'No server-side search API. Use the Chrome Extension (user-initiated) to capture jobs while browsing Hirist.' },
  { provider: 'SHINE', message: 'No server-side search API. Use the Chrome Extension (user-initiated) to capture jobs while browsing Shine.' },
  { provider: 'COMPANY_CAREERS', message: 'Generic career-page crawling is disabled; add verified Greenhouse/Lever/Ashby boards or use the Chrome Extension.' },
  { provider: 'USER_SUPPLIED', message: 'Use the Chrome Extension or manual import endpoint to add individual job URLs.' },
] as const;

export type StarterBoardCatalogEntry = {
  provider: 'GREENHOUSE' | 'LEVER' | 'ASHBY';
  token: string;
  label: string;
  region: string;
  note: string;
};

/**
 * Known public ATS board identifiers users can enable on demand from the UI.
 * None are auto-enabled without explicit user choice; live availability is verified on sync.
 */
export const STARTER_BOARD_CATALOG: readonly StarterBoardCatalogEntry[] = [
  { provider: 'GREENHOUSE', token: 'mongodb', label: 'MongoDB', region: 'Global / India', note: 'Public Greenhouse board API.' },
  { provider: 'GREENHOUSE', token: 'stripe', label: 'Stripe', region: 'Global / India', note: 'Public Greenhouse board API.' },
  { provider: 'GREENHOUSE', token: 'gitlab', label: 'GitLab', region: 'Remote / Global', note: 'Public Greenhouse board API.' },
  { provider: 'GREENHOUSE', token: 'cloudflare', label: 'Cloudflare', region: 'Global / India', note: 'Public Greenhouse board API.' },
  { provider: 'GREENHOUSE', token: 'databricks', label: 'Databricks', region: 'Global / India', note: 'Public Greenhouse board API.' },
  { provider: 'GREENHOUSE', token: 'postman', label: 'Postman', region: 'India / Global', note: 'Public Greenhouse board API.' },
  { provider: 'GREENHOUSE', token: 'razorpaysoftwareprivatelimited', label: 'Razorpay', region: 'India', note: 'Public Greenhouse board API — verify token live on sync.' },
  { provider: 'ASHBY', token: 'supabase', label: 'Supabase', region: 'Remote / Global', note: 'Public Ashby board API.' },
  { provider: 'ASHBY', token: 'linear', label: 'Linear', region: 'Remote / Global', note: 'Public Ashby board API.' },
  { provider: 'ASHBY', token: 'openai', label: 'OpenAI', region: 'Global', note: 'Public Ashby board API.' },
  { provider: 'ASHBY', token: 'resend', label: 'Resend', region: 'Remote / Global', note: 'Public Ashby board API.' },
  { provider: 'ASHBY', token: 'vercel', label: 'Vercel', region: 'Remote / Global', note: 'Public Ashby board API.' },
  { provider: 'LEVER', token: 'cred', label: 'CRED', region: 'India', note: 'Public Lever postings API — verify token live on sync.' },
  { provider: 'LEVER', token: 'atlassian', label: 'Atlassian', region: 'Global / India', note: 'Public Lever postings API — verify token live on sync.' },
] as const;

export class JobSourceRegistryService {
  async syncConfiguredSources() {
    for (const definition of providerDefinitions) {
      const values = [...new Set(definition.envValue.split(',').map((value) => value.trim()).filter(Boolean))];
      // Only manage ENV-origin rows here — never overwrite USER-managed boards configured in the UI.
      await prisma.jobSource.updateMany({
        where: {
          provider: definition.provider,
          origin: 'ENV',
          ...(values.length ? { name: { notIn: values } } : {}),
        },
        data: { enabled: false, supportStatus: ProviderSupportStatus.NOT_CONFIGURED },
      });

      for (const value of values) {
        await prisma.jobSource.upsert({
          where: { provider_name: { provider: definition.provider, name: value } },
          create: {
            provider: definition.provider,
            name: value,
            origin: 'ENV',
            config: { [definition.key]: value },
            enabled: true,
            supportStatus: ProviderSupportStatus.FULLY_SUPPORTED,
            statusMessage: `${definition.label} configured from environment.`,
          },
          update: { config: { [definition.key]: value }, enabled: true, origin: 'ENV' },
        });
      }

      if (values.length === 0) {
        const hasUserSources = await prisma.jobSource.count({
          where: { provider: definition.provider, origin: { in: ['USER', 'CATALOG'] }, enabled: true },
        });
        if (hasUserSources === 0) {
          await prisma.jobSource.upsert({
            where: { provider_name: { provider: definition.provider, name: 'Not configured' } },
            create: {
              provider: definition.provider,
              name: 'Not configured',
              origin: 'ENV',
              config: {},
              enabled: false,
              supportStatus: ProviderSupportStatus.NOT_CONFIGURED,
              statusMessage: `Add a ${definition.label} in Manage Sources or set ${definition.provider === 'GREENHOUSE' ? 'GREENHOUSE_BOARD_TOKENS' : definition.provider === 'LEVER' ? 'LEVER_SITES' : 'ASHBY_BOARDS'}.`,
            },
            update: { enabled: false, supportStatus: ProviderSupportStatus.NOT_CONFIGURED },
          });
        }
      }
    }

    const adzunaConfigured = Boolean(env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY);
    await prisma.jobSource.upsert({
      where: { provider_name: { provider: 'ADZUNA', name: 'India' } },
      create: {
        provider: 'ADZUNA',
        name: 'India',
        origin: 'ENV',
        config: { country: env.ADZUNA_COUNTRY },
        enabled: adzunaConfigured,
        supportStatus: adzunaConfigured ? ProviderSupportStatus.FULLY_SUPPORTED : ProviderSupportStatus.NOT_CONFIGURED,
        statusMessage: adzunaConfigured
          ? 'Official India job-search API is configured.'
          : 'Set ADZUNA_APP_ID and ADZUNA_APP_KEY to enable authorized India job searches.',
      },
      update: {
        config: { country: env.ADZUNA_COUNTRY },
        enabled: adzunaConfigured,
        supportStatus: adzunaConfigured ? ProviderSupportStatus.FULLY_SUPPORTED : ProviderSupportStatus.NOT_CONFIGURED,
        statusMessage: adzunaConfigured
          ? 'Official India job-search API is configured.'
          : 'Set ADZUNA_APP_ID and ADZUNA_APP_KEY to enable authorized India job searches.',
      },
    });

    for (const source of unconfiguredProviders) {
      await prisma.jobSource.upsert({
        where: { provider_name: { provider: source.provider, name: 'Not configured' } },
        create: {
          provider: source.provider,
          name: 'Not configured',
          origin: 'ENV',
          config: {},
          enabled: false,
          supportStatus: ProviderSupportStatus.NOT_CONFIGURED,
          statusMessage: source.message,
        },
        update: {
          supportStatus: ProviderSupportStatus.NOT_CONFIGURED,
          statusMessage: source.message,
        },
      });
    }
  }

  getCatalog() {
    return STARTER_BOARD_CATALOG;
  }

  async addOrEnableUserSource(input: {
    provider: 'GREENHOUSE' | 'LEVER' | 'ASHBY';
    token: string;
    label?: string;
    origin?: 'USER' | 'CATALOG';
    enabled?: boolean;
  }) {
    const cleanToken = input.token.trim();
    const configKey =
      input.provider === 'GREENHOUSE'
        ? 'boardToken'
        : input.provider === 'LEVER'
          ? 'site'
          : 'boardName';
    return prisma.jobSource.upsert({
      where: { provider_name: { provider: input.provider, name: cleanToken } },
      create: {
        provider: input.provider,
        name: cleanToken,
        origin: input.origin ?? 'USER',
        config: {
          [configKey]: cleanToken,
          ...(input.label ? { companyName: input.label.trim() } : {}),
        },
        enabled: input.enabled ?? true,
        supportStatus: ProviderSupportStatus.FULLY_SUPPORTED,
        statusMessage: `Added via UI (${input.origin ?? 'USER'}). Availability will be verified on next discovery run.`,
      },
      update: {
        enabled: input.enabled ?? true,
        config: {
          [configKey]: cleanToken,
          ...(input.label ? { companyName: input.label.trim() } : {}),
        },
        supportStatus: ProviderSupportStatus.FULLY_SUPPORTED,
      },
    });
  }

  async toggleSource(id: string, enabled: boolean) {
    return prisma.jobSource.update({
      where: { id },
      data: {
        enabled,
        ...(enabled ? { supportStatus: ProviderSupportStatus.FULLY_SUPPORTED } : {}),
      },
    });
  }

  async removeUserSource(id: string) {
    const source = await prisma.jobSource.findUnique({ where: { id } });
    if (!source) return null;
    if (source.origin === 'ENV') {
      return prisma.jobSource.update({ where: { id }, data: { enabled: false } });
    }
    return prisma.jobSource.delete({ where: { id } });
  }

  async ensurePortalSource(
    provider: string,
    discoveryMethod: 'BROWSER_EXTENSION' | 'MANUAL_IMPORT',
  ) {
    const name = discoveryMethod === 'BROWSER_EXTENSION' ? 'Chrome Extension' : 'Manual Import';
    return prisma.jobSource.upsert({
      where: { provider_name: { provider, name } },
      create: {
        provider,
        name,
        origin: 'USER',
        config: { discoveryMethod },
        enabled: true,
        supportStatus: ProviderSupportStatus.PARTIALLY_SUPPORTED,
        statusMessage: `User-initiated ${discoveryMethod === 'BROWSER_EXTENSION' ? 'Chrome extension' : 'manual URL'} imports.`,
      },
      update: {
        enabled: true,
        lastSyncedAt: new Date(),
      },
    });
  }
}
