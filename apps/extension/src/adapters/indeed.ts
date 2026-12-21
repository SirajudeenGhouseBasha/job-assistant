import {
  cleanText,
  detectEmploymentType,
  detectWorkMode,
  extractJsonLdJob,
  firstText,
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
    const description =
      firstText(doc, ['#jobDescriptionText', '.jobsearch-jobDescriptionText'], 15_000) ||
      ld?.description ||
      '';
    const meta = `${location ?? ''} ${description.slice(0, 500)}`;

    return {
      sourceProvider: 'INDEED',
      externalJobId: indeedJobId(url),
      title: cleanText(title, 240),
      companyName: cleanText(companyName, 200),
      location: location ? cleanText(location, 200) : null,
      description,
      workArrangement: ld?.workArrangement ?? detectWorkMode(meta),
      employmentType: ld?.employmentType ?? detectEmploymentType(meta),
      originalUrl: url,
      applicationUrl: url,
      sourceLimitations: [
        'Captured from user-opened Indeed page. Automated submission is disabled.',
      ],
    };
  },
};
