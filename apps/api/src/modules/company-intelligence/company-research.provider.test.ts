import { describe, expect, it } from 'vitest';

import { OfficialWebsiteResearchProvider } from './company-research.provider.js';

function providerWithPages(pages: Record<string, string>, robots = 'User-agent: *\nAllow: /') {
  const requested: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    requested.push(url.pathname);
    if (url.pathname === '/robots.txt') return new Response(robots, { status: 200 });
    const page = pages[url.pathname];
    return page
      ? new Response(page, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
      : new Response('Not found', { status: 404 });
  };
  const resolver = async () => [{ address: '93.184.216.34', family: 4 as const }];
  return { provider: new OfficialWebsiteResearchProvider(fetcher, resolver), requested };
}

describe('official company research provider', () => {
  it('finds only on-domain career pages and publicly published recruitment evidence', async () => {
    const { provider, requested } = providerWithPages({
      '/': '<html><head><meta name="description" content="A software company"></head><body><a href="/careers">Careers</a><a href="/jobs/123/apply">Apply for Software Engineer job</a><a href="/in/startups">Apply now to our startup accelerator</a><a href="https://linkedin.com/company/exampleco">LinkedIn</a></body></html>',
      '/careers':
        '<html><body>For recruitment questions, email hiring@exampleco.test. Talent Acquisition Manager: <a href="https://linkedin.com/in/jordan-example">Jordan Example</a></body></html>',
    });

    const evidence = await provider.research({
      name: 'Example Co',
      website: 'https://company-test.example/',
      careersUrl: null,
    });

    expect(evidence.careersUrl).toBe('https://company-test.example/careers');
    expect(evidence.linkedInUrl).toBe('https://linkedin.com/company/exampleco');
    expect(evidence.recruitmentEmails).toEqual([
      expect.objectContaining({
        email: 'hiring@exampleco.test',
        sourceUrl: 'https://company-test.example/careers',
      }),
    ]);
    expect(evidence.contacts).toEqual([
      expect.objectContaining({
        fullName: 'Jordan Example',
        jobTitle: 'Talent Acquisition Manager',
        sourceUrl: 'https://company-test.example/careers',
      }),
    ]);
    expect(evidence.applicationForms.map(({ url }) => url)).toEqual([
      'https://company-test.example/jobs/123/apply',
    ]);
    expect(evidence.sources.map(({ url }) => url)).toContain(
      'https://company-test.example/careers',
    );
    expect(requested).not.toContain('/outside');
  });

  it('does not turn a capitalized sentence after the word recruiter into a person', async () => {
    const { provider } = providerWithPages({
      '/': '<html><body><a href="/careers">Careers</a></body></html>',
      '/careers': '<html><body>Recruiter contacting me is legitimate.</body></html>',
    });

    const evidence = await provider.research({
      name: 'Example Co',
      website: 'https://false-positive-test.example/',
      careersUrl: null,
    });
    expect(evidence.contacts).toEqual([]);
  });

  it('does not treat a general address near a careers link as a recruitment email', async () => {
    const { provider } = providerWithPages({
      '/': '<html><body><a href="/careers">Careers</a><p>For general information email hello@exampleco.test</p></body></html>',
    });

    const evidence = await provider.research({
      name: 'Example Co',
      website: 'https://general-email-test.example/',
      careersUrl: null,
    });
    expect(evidence.recruitmentEmails).toEqual([]);
  });

  it('does not fetch paths disallowed by robots.txt', async () => {
    const { provider, requested } = providerWithPages(
      {
        '/': '<a href="/careers">Careers</a>',
        '/careers': 'Hiring contact: hiring@exampleco.test',
      },
      'User-agent: *\nDisallow: /careers',
    );

    const evidence = await provider.research({
      name: 'Example Co',
      website: 'https://robots-test.example/',
      careersUrl: null,
    });

    expect(requested).not.toContain('/careers');
    expect(evidence.limitations).toContain('robots.txt disallows /careers; it was not fetched.');
  });

  it('records restricted robots access without attempting to crawl', async () => {
    const requested: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      requested.push(new URL(String(input)).pathname);
      return new Response('Forbidden', { status: 403 });
    };
    const resolver = async () => [{ address: '93.184.216.34', family: 4 as const }];
    const provider = new OfficialWebsiteResearchProvider(fetcher, resolver);

    const evidence = await provider.research({
      name: 'Restricted Co',
      website: 'https://restricted-test.example/',
      careersUrl: null,
    });

    expect(evidence.sources).toHaveLength(0);
    expect(evidence.limitations[0]).toContain('robots.txt access was restricted (HTTP 403)');
    expect(requested).toEqual(['/robots.txt']);
  });
});
