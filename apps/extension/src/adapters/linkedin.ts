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

function linkedinJobId(url: string, card?: Element | null): string | null {
  const urn = card?.getAttribute('data-entity-urn') ?? card?.querySelector('[data-entity-urn]')?.getAttribute('data-entity-urn');
  const urnMatch = urn?.match(/jobPosting:(\d+)/i);
  if (urnMatch?.[1]) return urnMatch[1];
  try {
    const parsed = new URL(url);
    const paramId = parsed.searchParams.get('currentJobId');
    if (paramId && /^\d+$/.test(paramId)) return paramId;
    const match = parsed.pathname.match(/\/jobs\/view\/(\d+)/);
    if (match?.[1]) return match[1];
    const slugMatch = parsed.pathname.match(/-(\d+)(?:\/|$)/);
    return slugMatch?.[1] ?? null;
  } catch {
    return null;
  }
}

export const linkedinAdapter: PortalAdapter = {
  portal: 'LINKEDIN',
  label: 'LinkedIn Jobs',
  capabilities: {
    discovery: 'SUPPORTED',
    multiJobCapture: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
  },
  matches(url: string) {
    try {
      return new URL(url).hostname.toLowerCase().endsWith('linkedin.com');
    } catch {
      return false;
    }
  },
  extractJob(doc: Document, url: string): CapturedJobPayload | null {
    const ld = extractJsonLdJob(doc);
    const title =
      firstText(doc, [
        '.job-details-jobs-unified-top-card__job-title h1',
        '.jobs-unified-top-card__job-title',
        'h1.top-card-layout__title',
        'h1',
      ]) || ld?.title || '';
    const companyName =
      firstText(doc, [
        '.job-details-jobs-unified-top-card__company-name a',
        '.job-details-jobs-unified-top-card__company-name',
        '.topcard__org-name-link',
        '[data-tracking-control-name="public_jobs_topcard-org-name"]',
      ]) || ld?.companyName || '';
    if (!title || !companyName) return null;

    const location =
      firstText(doc, [
        '.job-details-jobs-unified-top-card__primary-description-container span',
        '.topcard__flavor--bullet',
      ]) || ld?.location || null;
    const description =
      firstText(
        doc,
        [
          '#job-details',
          '.jobs-description-content__text',
          '.description__text',
        '.jobs-description',
        '[data-job-details]',
          'article',
        ],
        15_000,
      ) || ld?.description || '';
    const insightText = firstText(doc, [
      '.job-details-jobs-unified-top-card__job-insight',
      '.job-details-preferences-and-skills',
      '.compensation__salary',
    ]);
    const meta = `${location ?? ''} ${insightText} ${description}`;
    const parsedExp = parseExperienceRange(meta);
    const exp = {
      minimumExperience: ld?.minimumExperience ?? parsedExp.minimumExperience,
      maximumExperience: ld?.maximumExperience ?? parsedExp.maximumExperience,
    };
    const salary = parseSalaryRange(`${insightText} ${description}`);

    return {
      sourceProvider: 'LINKEDIN',
      externalJobId: linkedinJobId(url),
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
        'Captured from user-opened LinkedIn page. Automated submission and Easy Apply automation are disabled by policy.',
      ],
    };
  },
  extractSearchResults(doc: Document, url: string): CapturedJobPayload[] {
    const cards = Array.from(
      doc.querySelectorAll(
        'li.jobs-search-results__list-item, .job-card-container, ul.jobs-search__results-list > li, li[data-occludable-job-id], .base-card, li.scaffold-layout__list-item, li.discovery-templates-entity-item, div[data-view-name="job-card"], div[componentkey^="job-card-component-ref-"]',
      ),
    ).slice(0, MAX_VISIBLE_SEARCH_RESULTS);
    const seen = new Set<string>();
    const results: CapturedJobPayload[] = [];
    for (const card of cards) {
      const linkEl = card.querySelector<HTMLAnchorElement>(
        'a.job-card-list__title, a.job-card-list__title--link, a.job-card-container__link, a.base-card__full-link, a[href*="/jobs/view/"], [data-view-name="job-card"] a[href*="/jobs/view/"]',
      );
      const title = cleanText(
        linkEl?.textContent || card.querySelector('.base-search-card__title')?.textContent,
        240,
      );
      const companyName = cleanText(
        card.querySelector(
          '.job-card-container__primary-description, .artdeco-entity-lockup__subtitle, .base-search-card__subtitle, [data-view-name="job-card"] a[href*="/company/"]',
        )?.textContent,
        200,
      );
      const href = resolveHref(linkEl?.getAttribute('href'), url);
      if (!title || !companyName || !href) continue;
      const extId = linkedinJobId(href, card) ?? card.getAttribute('data-occludable-job-id') ?? null;
      const key = extId ?? href;
      if (seen.has(key)) continue;
      seen.add(key);

      const location =
        cleanText(
          card.querySelector('.job-card-container__metadata-item, .base-search-card__metadata, .job-search-card__location')
            ?.textContent,
          200,
        ) || null;
      const canonicalLink = extId ? `https://www.linkedin.com/jobs/view/${extId}` : href;
      results.push({
        sourceProvider: 'LINKEDIN',
        externalJobId: extId,
        title,
        companyName,
        location,
        description: '',
        workArrangement: detectWorkMode(`${title} ${location ?? ''}`),
        employmentType: detectEmploymentType(title),
        originalUrl: canonicalLink,
        applicationUrl: canonicalLink,
        sourceLimitations: [
          'Visible search-card capture only (no background scraping or auto-pagination). Open the job page to capture full description.',
        ],
      });
    }
    return results;
  },
};
