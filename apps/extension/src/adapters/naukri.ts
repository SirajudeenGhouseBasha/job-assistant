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

function naukriJobId(url: string): string | null {
  const match = url.match(/(\d{10,14})(?:\?|$)/);
  return match?.[1] ?? null;
}

export const naukriAdapter: PortalAdapter = {
  portal: 'NAUKRI',
  label: 'Naukri.com',
  capabilities: {
    discovery: 'SUPPORTED',
    multiJobCapture: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
  },
  matches(url: string) {
    try {
      return new URL(url).hostname.toLowerCase().endsWith('naukri.com');
    } catch {
      return false;
    }
  },
  extractJob(doc: Document, url: string): CapturedJobPayload | null {
    const ld = extractJsonLdJob(doc);
    const title =
      firstText(doc, [
        'h1.styles_jd-header-title__rZwM1',
        'h1.jd-header-title',
        'h1',
      ]) || ld?.title || '';
    const companyName =
      firstText(doc, [
        '.styles_jd-header-comp-name__MvqAI a',
        '.jd-header-comp-name a',
        '.comp-name',
      ]) || ld?.companyName || '';
    if (!title || !companyName) return null;

    const location =
      firstText(doc, ['.styles_jhc__location__W_pVs', '.locWdth', '.location']) ||
      ld?.location ||
      null;
    const expText = firstText(doc, [
      '.styles_jhc__exp__k_giM',
      '.styles_jhc__exp__k_giM span',
      '.expwdth',
      '.exp-wrap',
      '[class*="experience"]',
      '.experience',
    ]);
    const salaryText = firstText(doc, ['.styles_jhc__salary__jdfEC', '.salary']);
    const description =
      firstText(doc, ['.styles_JDC__dang-inner-html__h0K4t', '.dang-inner-html', '[class*="dang-inner-html"]', '.job-desc', '[class*="job-desc"]'], 15_000) ||
      ld?.description ||
      '';
    const meta = `${location ?? ''} ${expText} ${salaryText} ${description}`;
    const parsedExp = parseExperienceRange(`${expText} ${description}`);
    const exp = {
      minimumExperience: ld?.minimumExperience ?? parsedExp.minimumExperience,
      maximumExperience: ld?.maximumExperience ?? parsedExp.maximumExperience,
    };
    const salary = parseSalaryRange(`${salaryText} ${description}`);

    return {
      sourceProvider: 'NAUKRI',
      externalJobId: naukriJobId(url),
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
        'Captured from user-opened Naukri page. Screening chatbots require manual completion.',
      ],
    };
  },
  extractSearchResults(doc: Document, url: string): CapturedJobPayload[] {
    const cards = Array.from(
      doc.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, .cust-job-tuple, [class*="jobTuple"], [data-job-id]'),
    ).slice(0, MAX_VISIBLE_SEARCH_RESULTS);
    const seen = new Set<string>();
    const results: CapturedJobPayload[] = [];
    for (const card of cards) {
      const linkEl = card.querySelector<HTMLAnchorElement>('a.title, a.job-title');
      const title = cleanText(linkEl?.textContent, 240);
      const companyName = cleanText(
        card.querySelector('a.comp-name, .subTitle, .companyInfo a')?.textContent,
        200,
      );
      const href = resolveHref(linkEl?.getAttribute('href'), url);
      if (!title || !companyName || !href) continue;
      const extId = card.getAttribute('data-job-id') ?? naukriJobId(href);
      const key = extId ?? href;
      if (seen.has(key)) continue;
      seen.add(key);

      const location = cleanText(card.querySelector('.locWdth, .loc-wrap, .location')?.textContent, 200) || null;
      const expText = cleanText(card.querySelector('.expwdth, .exp-wrap')?.textContent, 100);
      const salaryText = cleanText(card.querySelector('.sal-wrap, .salary')?.textContent, 100);
      const snippet = cleanText(card.querySelector('.job-desc, .row5')?.textContent, 500);
      results.push({
        sourceProvider: 'NAUKRI',
        externalJobId: extId,
        title,
        companyName,
        location,
        description: snippet,
        workArrangement: detectWorkMode(`${location ?? ''} ${snippet}`),
        employmentType: detectEmploymentType(`${title} ${snippet}`),
        ...parseExperienceRange(expText),
        ...parseSalaryRange(salaryText),
        originalUrl: href,
        applicationUrl: href,
        sourceLimitations: [
          'Visible Naukri search-card capture only (no background crawling). Open the job page for full description.',
        ],
      });
    }
    return results;
  },
};
