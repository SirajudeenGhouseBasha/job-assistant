import {
  cleanText,
  detectEmploymentType,
  detectWorkMode,
  extractJsonLdJob,
  firstText,
  parseExperienceRange,
  parseSalaryRange,
  type CapturedJobPayload,
  type PortalAdapter,
} from './types';

function createSimplePortalAdapter(params: {
  portal: 'HIRIST' | 'SHINE' | 'COMPANY_CAREERS';
  label: string;
  matchHost: (host: string) => boolean;
  titleSelectors: string[];
  companySelectors: string[];
  locationSelectors: string[];
  descSelectors: string[];
  expSelectors?: string[];
  salarySelectors?: string[];
  limitation: string;
  isGeneric?: boolean;
}): PortalAdapter {
  return {
    portal: params.portal,
    label: params.label,
    capabilities: {
      discovery: params.isGeneric ? 'USER_ASSISTED' : 'SUPPORTED',
      multiJobCapture: 'USER_ASSISTED',
      detailExtraction: params.isGeneric ? 'USER_ASSISTED' : 'SUPPORTED',
      applicationPrep: 'USER_ASSISTED',
      submissionAssist: 'UNSUPPORTED',
    },
    matches(url: string) {
      try {
        return params.matchHost(new URL(url).hostname.toLowerCase());
      } catch {
        return false;
      }
    },
    extractJob(doc: Document, url: string): CapturedJobPayload | null {
      const ld = extractJsonLdJob(doc);
      const title = firstText(doc, params.titleSelectors) || ld?.title || '';
      const rawCompany =
        firstText(doc, params.companySelectors) ||
        ld?.companyName ||
        (params.isGeneric
          ? cleanText(
              doc.querySelector('.main-header-logo img[alt]')?.getAttribute('alt') ||
                doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content'),
              200,
            )
          : '');
      const companyName = rawCompany;
      if (!title || !companyName) return null;
      const location = firstText(doc, params.locationSelectors) || ld?.location || null;
      const description = firstText(doc, params.descSelectors, 15_000) || ld?.description || '';
      const expText = params.expSelectors ? firstText(doc, params.expSelectors) : '';
      const salaryText = params.salarySelectors ? firstText(doc, params.salarySelectors) : '';
      const meta = `${location ?? ''} ${expText} ${salaryText} ${description.slice(0, 1200)}`;
      const exp = parseExperienceRange(`${expText} ${description.slice(0, 800)}`);
      const salary = parseSalaryRange(`${salaryText} ${description.slice(0, 800)}`);

      return {
        sourceProvider: params.portal,
        externalJobId: null,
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
        sourceLimitations: [params.limitation],
      };
    },
  };
}

export const hiristAdapter = createSimplePortalAdapter({
  portal: 'HIRIST',
  label: 'Hirist.tech',
  matchHost: (h) => h.endsWith('hirist.tech') || h.endsWith('hirist.com'),
  titleSelectors: ['h1.job-title', '.job-detail-title h1', 'h1'],
  companySelectors: ['.company-name', '.job-company-name', '[data-testid="company-name"]'],
  locationSelectors: ['.job-location', '.location-text'],
  expSelectors: ['.job-experience', '.experience'],
  salarySelectors: ['.job-salary', '.salary'],
  descSelectors: ['.job-description', '.jd-content', 'article', 'main'],
  limitation: 'Captured from user-opened Hirist page; tested against controlled HTML fixtures.',
});

export const shineAdapter = createSimplePortalAdapter({
  portal: 'SHINE',
  label: 'Shine.com',
  matchHost: (h) => h.endsWith('shine.com'),
  titleSelectors: ['h1.jd-title', '.JobDetailWidget_jobCard_cName__h1', 'h1'],
  companySelectors: ['.JobDetailWidget_jobCard_cName__mY1u1', '.company-name', '.job-company'],
  locationSelectors: ['.JobDetailWidget_locationIcon__x9', '.job-location'],
  expSelectors: ['.JobDetailWidget_expIcon__x9', '.job-experience', '.experience'],
  salarySelectors: ['.JobDetailWidget_salIcon__x9', '.job-salary', '.salary'],
  descSelectors: ['.jobDetail_jsrpRightDetail_text__jS8w', '.job-description', 'article', 'main'],
  limitation: 'Captured from user-opened Shine page; tested against controlled HTML fixtures.',
});

export const genericAdapter = createSimplePortalAdapter({
  portal: 'COMPANY_CAREERS',
  label: 'Career Page / ATS (Greenhouse, Lever, Ashby, Generic)',
  matchHost: () => true,
  titleSelectors: [
    // Greenhouse
    '#header .app-title',
    '.job__title h1',
    // Lever
    '.posting-headline h2',
    // Ashby
    '.ashby-job-posting-heading',
    // Generic / schema.org
    'h1',
    '[itemprop="title"]',
  ],
  companySelectors: [
    // Greenhouse
    '#header .company-name',
    '.company-name',
    // Generic / schema.org
    '[itemprop="hiringOrganization"]',
    '.employer-name',
  ],
  locationSelectors: [
    // Greenhouse
    '#header .location',
    '.job__location',
    // Lever
    '.posting-categories .location',
    // Ashby
    '.ashby-job-posting-brief-details',
    // Generic / schema.org
    '[itemprop="jobLocation"]',
    '.job-location',
    '.location',
  ],
  descSelectors: [
    // Greenhouse
    '#content',
    '.job__description',
    // Lever
    '[data-qa="job-description"]',
    '.posting-page .section-wrapper',
    // Ashby
    '.ashby-job-posting-description',
    // Generic / schema.org
    '[itemprop="description"]',
    'article',
    'main',
  ],
  limitation: 'Best-effort on-demand ATS/generic capture; review extracted fields before saving.',
  isGeneric: true,
});
