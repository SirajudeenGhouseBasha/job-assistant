import {
  MAX_VISIBLE_SEARCH_RESULTS,
  cleanText,
  detectEmploymentType,
  detectWorkMode,
  extractJsonLdJob,
  firstText,
  parseExperienceRange,
  parseSalaryRange,
  resolveHref,
  type CapturedJobPayload,
  type PortalAdapter,
} from './types';

function indeedJobId(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.searchParams.get('jk') ?? parsed.searchParams.get('vjk') ?? null;
  } catch {
    return null;
  }
}

export const indeedAdapter: PortalAdapter = {
  portal: 'INDEED',
  label: 'Indeed',
  capabilities: {
    discovery: 'SUPPORTED',
    multiJobCapture: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
  },
  matches(url: string) {
    try {
      return new URL(url).hostname.toLowerCase().includes('indeed.');
    } catch {
      return false;
    }
  },
  extractJob(doc: Document, url: string): CapturedJobPayload | null {
    const ld = extractJsonLdJob(doc);
    const title =
      firstText(doc, [
        'h1.jobsearch-JobInfoHeader-title',
        '[data-testid="jobsearch-JobInfoHeader-title"]',
        'h1',
      ]) || ld?.title || '';
    const companyName =
      firstText(doc, [
        '[data-testid="inlineHeader-companyName"]',
        '.jobsearch-InlineCompanyRating-companyHeader a',
        '[data-company-name="true"]',
      ]) || ld?.companyName || '';
    if (!title || !companyName) return null;

    const location =
      firstText(doc, [
        '[data-testid="inlineHeader-companyLocation"]',
        '[data-testid="job-location"]',
      ]) || ld?.location || null;
    const salaryText = firstText(doc, [
      '#salaryInfoAndJobType',
      '[data-testid="attribute_snippet_testid"]',
      '.salary-snippet-container',
    ]);
    const description =
      firstText(doc, ['#jobDescriptionText', '[id*="jobDescriptionText"]', '.jobsearch-jobDescriptionText', '[class*="jobDescriptionText"]'], 15_000) ||
      ld?.description ||
      '';
    const meta = `${location ?? ''} ${salaryText} ${description}`;
    const parsedExp = parseExperienceRange(`${salaryText} ${description}`);
    const exp = {
      minimumExperience: ld?.minimumExperience ?? parsedExp.minimumExperience,
      maximumExperience: ld?.maximumExperience ?? parsedExp.maximumExperience,
    };
    const salary = parseSalaryRange(`${salaryText} ${description}`);

    return {
      sourceProvider: 'INDEED',
      externalJobId: indeedJobId(url),
      title: cleanText(title, 240),
      companyName: cleanText(companyName, 200),
      location: location ? cleanText(location, 200) : null,
      description,
      workArrangement: ld?.workArrangement ?? detectWorkMode(meta),
      employmentType: ld?.employmentType ?? detectEmploymentType(meta),
      ...exp,
      ...salary,
      originalUrl: url,
      applicationUrl: url,
      sourceLimitations: [
        'Captured from user-opened Indeed page. Automated submission is disabled.',
      ],
    };
  },
  extractSearchResults(doc: Document, url: string): CapturedJobPayload[] {
    const cards = Array.from(
      doc.querySelectorAll('.job_seen_beacon, li > .cardOutline, div[data-jk], a[data-jk]'),
    ).slice(0, MAX_VISIBLE_SEARCH_RESULTS);
    const seen = new Set<string>();
    const results: CapturedJobPayload[] = [];
    for (const card of cards) {
      const linkEl = card.querySelector<HTMLAnchorElement>('a.jcs-JobTitle, h2.jobTitle a');
      const title = cleanText(
        linkEl?.textContent || card.querySelector('h2.jobTitle')?.textContent,
        240,
      );
      const companyName = cleanText(
        card.querySelector('[data-testid="company-name"], .companyName')?.textContent,
        200,
      );
      const href = resolveHref(linkEl?.getAttribute('href'), url);
      const extId =
        card.getAttribute('data-jk') ??
        linkEl?.getAttribute('data-jk') ??
        (href ? indeedJobId(href) : null);
      if (!title || !companyName || (!href && !extId)) continue;
      const key = extId ?? href!;
      if (seen.has(key)) continue;
      seen.add(key);

      const origin = new URL(url).origin;
      const jobUrl = extId ? `${origin}/viewjob?jk=${encodeURIComponent(extId)}` : href!;
      const location =
        cleanText(card.querySelector('[data-testid="text-location"], .companyLocation')?.textContent, 200) ||
        null;
      const salaryText = cleanText(
        card.querySelector('.salary-snippet-container, [data-testid="attribute_snippet_testid"]')?.textContent,
        120,
      );
      const snippet = cleanText(card.querySelector('.job-snippet, ul')?.textContent, 500);
      results.push({
        sourceProvider: 'INDEED',
        externalJobId: extId,
        title,
        companyName,
        location,
        description: snippet,
        workArrangement: detectWorkMode(`${location ?? ''} ${snippet}`),
        employmentType: detectEmploymentType(`${salaryText} ${snippet}`),
        ...parseSalaryRange(salaryText),
        originalUrl: jobUrl,
        applicationUrl: jobUrl,
        sourceLimitations: [
          'Visible Indeed search-card capture only (no background crawling). Open the job page for full description.',
        ],
      });
    }
    return results;
  },
};
