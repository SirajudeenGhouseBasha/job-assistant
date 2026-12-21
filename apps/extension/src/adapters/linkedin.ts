import {
  cleanText,
  detectEmploymentType,
  detectWorkMode,
  extractJsonLdJob,
  firstText,
  type CapturedJobPayload,
  type PortalAdapter,
} from './types';

function linkedinJobId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const paramId = parsed.searchParams.get('currentJobId');
    if (paramId && /^\d+$/.test(paramId)) return paramId;
    const match = parsed.pathname.match(/\/jobs\/view\/(\d+)/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export const linkedinAdapter: PortalAdapter = {
  portal: 'LINKEDIN',
  label: 'LinkedIn Jobs',
  capabilities: {
    discovery: 'SUPPORTED',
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
          'article',
        ],
        15_000,
      ) || ld?.description || '';
    const meta = `${location ?? ''} ${description.slice(0, 500)}`;

    return {
      sourceProvider: 'LINKEDIN',
      externalJobId: linkedinJobId(url),
      title: cleanText(title, 240),
      companyName: cleanText(companyName, 200),
      location: location ? cleanText(location, 200) : null,
      description,
      workArrangement: ld?.workArrangement ?? detectWorkMode(meta),
      employmentType: ld?.employmentType ?? detectEmploymentType(meta),
      originalUrl: url,
      applicationUrl: url,
      sourceLimitations: [
        'Captured from user-opened LinkedIn page. Automated submission is disabled.',
      ],
    };
  },
};
