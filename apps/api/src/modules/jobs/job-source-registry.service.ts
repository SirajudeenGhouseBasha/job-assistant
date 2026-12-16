import { ProviderSupportStatus } from '@prisma/client';

import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';

const providerDefinitions = [
  { provider: 'GREENHOUSE', envValue: env.GREENHOUSE_BOARD_TOKENS, key: 'boardToken', label: 'Greenhouse board' },
  { provider: 'LEVER', envValue: env.LEVER_SITES, key: 'site', label: 'Lever site' },
  { provider: 'ASHBY', envValue: env.ASHBY_BOARDS, key: 'boardName', label: 'Ashby board' },
] as const;

const unconfiguredProviders = [
  { provider: 'LINKEDIN', message: 'No public job-search API is available here. LinkedIn job-posting APIs are partner-restricted and are currently not accepting new partnerships.' },
  { provider: 'NAUKRI', message: 'No public job-search API credentials are configured; use an authorized integration if available.' },
  { provider: 'INDEED', message: 'No public job-search API credentials are configured; use an authorized integration if available.' },
  { provider: 'COMPANY_CAREERS', message: 'Generic career-page crawling is intentionally not enabled; configure a public API/feed provider.' },
  { provider: 'USER_SUPPLIED', message: 'Direct URL ingestion is not enabled until a permitted provider can read the supplied listing.' },
] as const;

export class JobSourceRegistryService {
  async syncConfiguredSources() {
    for (const definition of providerDefinitions) {
      const values = [...new Set(definition.envValue.split(',').map((value) => value.trim()).filter(Boolean))];
      await prisma.jobSource.updateMany({
        where: { provider: definition.provider, ...(values.length ? { name: { notIn: values } } : {}) },
        data: { enabled: false, supportStatus: ProviderSupportStatus.NOT_CONFIGURED },
      });

      for (const value of values) {
        await prisma.jobSource.upsert({
          where: { provider_name: { provider: definition.provider, name: value } },
          create: {
            provider: definition.provider,
            name: value,
            config: { [definition.key]: value },
            enabled: true,
            supportStatus: ProviderSupportStatus.FULLY_SUPPORTED,
            statusMessage: `${definition.label} configured from environment.`,
          },
          update: { config: { [definition.key]: value }, enabled: true },
        });
      }

      if (values.length === 0) {
        await prisma.jobSource.upsert({
          where: { provider_name: { provider: definition.provider, name: 'Not configured' } },
          create: {
            provider: definition.provider,
            name: 'Not configured',
            config: {},
            enabled: false,
            supportStatus: ProviderSupportStatus.NOT_CONFIGURED,
            statusMessage: `Set ${definition.provider === 'GREENHOUSE' ? 'GREENHOUSE_BOARD_TOKENS' : definition.provider === 'LEVER' ? 'LEVER_SITES' : 'ASHBY_BOARDS'} to enable public board searches.`,
          },
          update: { enabled: false, supportStatus: ProviderSupportStatus.NOT_CONFIGURED },
        });
      }
    }

    const adzunaConfigured = Boolean(env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY);
    await prisma.jobSource.upsert({
      where: { provider_name: { provider: 'ADZUNA', name: 'India' } },
      create: {
        provider: 'ADZUNA',
        name: 'India',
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
          config: {},
          enabled: false,
          supportStatus: ProviderSupportStatus.NOT_CONFIGURED,
          statusMessage: source.message,
        },
        update: {
          enabled: false,
          supportStatus: ProviderSupportStatus.NOT_CONFIGURED,
          statusMessage: source.message,
        },
      });
    }
  }
}
