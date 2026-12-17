import { describe, expect, it } from 'vitest';

import {
  validateChannelRecommendation,
  validateCompanyResearchSummary,
} from './company-research.ai.js';
import {
  companyWebsiteFromJob,
  classifyContactVerification,
  normalizeCompanyName,
  selectApplicationChannel,
} from './company-research.service.js';

describe('company research evidence rules', () => {
  it('normalizes company names for duplicate identification', () => {
    expect(normalizeCompanyName('  Café North, Inc. ')).toBe('cafe north inc');
    expect(normalizeCompanyName('CAFE NORTH INC')).toBe('cafe north inc');
  });

  it('uses a job listing host as company website only when its brand label matches', () => {
    expect(companyWebsiteFromJob('Stripe', ['https://stripe.com/jobs/123'])).toBe(
      'https://stripe.com',
    );
    expect(companyWebsiteFromJob('Stripe', ['https://boards.greenhouse.io/stripe'])).toBeNull();
  });

  it('classifies contact verification based on source and relationship evidence', () => {
    expect(classifyContactVerification(true, false, true)).toBe('OFFICIALLY_PUBLISHED');
    expect(classifyContactVerification(false, true, true)).toBe('PUBLICLY_LISTED');
    expect(classifyContactVerification(true, false, false)).toBe('PARTIALLY_VERIFIED');
    expect(classifyContactVerification(false, false, false)).toBe('UNVERIFIED');
  });

  it('uses the required application-channel priority independent of source ordering', () => {
    const channels = [
      { type: 'RECRUITMENT_EMAIL' },
      { type: 'COMPANY_CAREERS' },
      { type: 'ORIGINAL_JOB_LINK' },
    ];
    expect(selectApplicationChannel(channels)).toBe(channels[2]);
    expect(selectApplicationChannel([{ type: 'RECRUITER_PROFILE' }]).type).toBe(
      'RECRUITER_PROFILE',
    );
    expect(selectApplicationChannel([]).type).toBe('NONE');
  });

  it('rejects AI summaries that cite sources not provided to the model', () => {
    expect(() =>
      validateCompanyResearchSummary(
        {
          summary: 'The source describes the company.',
          sourceUrls: ['https://unrelated.example/'],
        },
        ['https://company.example/about'],
      ),
    ).toThrow('not present in the retrieved evidence');
    expect(() => validateCompanyResearchSummary({ summary: '', sourceUrls: [] }, [])).toThrow();
  });

  it('accepts only a channel and source supplied as evidence to the AI recommender', () => {
    const candidates = [
      {
        id: 'career:https://company.example/careers',
        type: 'COMPANY_CAREERS',
        url: 'https://company.example/careers',
        sourceUrl: 'https://company.example/about',
        reason: 'Official link.',
      },
    ];
    expect(
      validateChannelRecommendation(
        {
          channelId: candidates[0].id,
          explanation: 'The official careers page is the available channel.',
          sourceUrls: ['https://company.example/about'],
        },
        candidates,
      ).channelId,
    ).toBe(candidates[0].id);
    expect(() =>
      validateChannelRecommendation(
        {
          channelId: candidates[0].id,
          explanation: 'The official careers page is the available channel.',
          sourceUrls: ['https://unrelated.example/'],
        },
        candidates,
      ),
    ).toThrow('not the selected channel evidence');
  });
});
