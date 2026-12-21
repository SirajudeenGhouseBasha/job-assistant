import type { Page } from 'playwright';

import { AshbyPlatformProvider } from './ashby.provider.js';
import { GenericPlatformProvider } from './generic.provider.js';
import { GreenhousePlatformProvider } from './greenhouse.provider.js';
import { LeverPlatformProvider } from './lever.provider.js';
import type {
  ApplicationPlatformProvider,
  PlatformProviderMetadata,
} from './platform-provider.js';

const KNOWN_UNSUPPORTED_HOSTS = [
  'linkedin.com',
  'indeed.com',
  'glassdoor.com',
  'naukri.com',
  'wellfound.com',
];

export class UnsupportedPlatformProvider extends GenericPlatformProvider {
  override readonly metadata: PlatformProviderMetadata = {
    platform: 'UNSUPPORTED',
    supportStatus: 'UNSUPPORTED',
    description:
      'Known third-party job aggregators or login-walled portals that disallow or block automated submissions.',
    testedAgainst: 'NOT_TESTED',
    knownLimitations: [
      'Apply manually on the portal; automated form filling and submission are disabled for this platform.',
    ],
  };

  override matchesUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return KNOWN_UNSUPPORTED_HOSTS.some((entry) => host === entry || host.endsWith(`.${entry}`));
    } catch {
      return false;
    }
  }
}

export class PlatformProviderRegistry {
  private readonly specificProviders: ApplicationPlatformProvider[] = [
    new GreenhousePlatformProvider(),
    new LeverPlatformProvider(),
    new AshbyPlatformProvider(),
  ];
  private readonly unsupportedProvider = new UnsupportedPlatformProvider();
  private readonly genericProvider = new GenericPlatformProvider();

  listMetadata(): PlatformProviderMetadata[] {
    return [
      ...this.specificProviders.map((provider) => provider.metadata),
      this.genericProvider.metadata,
      this.unsupportedProvider.metadata,
    ];
  }

  resolveByUrl(url: string): ApplicationPlatformProvider {
    if (this.unsupportedProvider.matchesUrl(url)) return this.unsupportedProvider;
    const matched = this.specificProviders.find((provider) => provider.matchesUrl(url));
    return matched ?? this.genericProvider;
  }

  async resolveForPage(url: string, page: Page): Promise<ApplicationPlatformProvider> {
    if (this.unsupportedProvider.matchesUrl(url)) return this.unsupportedProvider;
    const byUrl = this.specificProviders.find((provider) => provider.matchesUrl(url));
    if (byUrl) return byUrl;
    for (const provider of this.specificProviders) {
      if (await provider.detectPage(page)) return provider;
    }
    return this.genericProvider;
  }
}
