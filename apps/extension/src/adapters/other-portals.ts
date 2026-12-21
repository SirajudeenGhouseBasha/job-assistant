import {
  cleanText,
  detectEmploymentType,
  detectWorkMode,
  extractJsonLdJob,
  firstText,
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
  limitation: string;
  isGeneric?: boolean;
}): PortalAdapter {
  return {
    portal: params.portal,
    label: params.label,
    capabilities: {
      discovery: params.isGeneric ? 'USER_ASSISTED' : 'SUPPORTED',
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
      const companyName = firstText(doc, params.companySelectors) || ld?.companyName || '';
      if (!title || !companyName) return null;
      const location = firstText(doc, params.locationSelectors) || ld?.location || null;
      const description = firstText(doc, params.descSelectors, 15_000) || ld?.description || '';
      const meta = `${location ?? ''} ${description.slice(0, 500)}`;

      return {
        sourceProvider: params.portal,
        externalJobId: null,
        title: cleanText(title, 240),
        companyName: cleanText(companyName, 200),
        location: location ? cleanText(location, 200) : null,
        description,
        workArrangement: ld?.workArrangement ?? detectWorkMode(meta),
        employmentType: ld?.employmentType ?? detectEmploymentType(meta),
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
  descSelectors: ['.jobDetail_jsrpRightDetail_text__jS8w', '.job-description', 'article', 'main'],
  limitation: 'Captured from user-opened Shine page; tested against controlled HTML fixtures.',
});

export const genericAdapter = createSimplePortalAdapter({
  portal: 'COMPANY_CAREERS',
  label: 'Career Page (Generic)',
  matchHost: () => true,
  titleSelectors: ['h1', '[itemprop="title"]'],
  companySelectors: ['[itemprop="hiringOrganization"]', '.company-name', '.employer-name'],
  locationSelectors: ['[itemprop="jobLocation"]', '.job-location', '.location'],
  descSelectors: ['[itemprop="description"]', 'article', 'main'],
  limitation: 'Best-effort generic capture; review extracted fields before saving.',
  isGeneric: true,
});
