// Board tokens must be confirmed against the public board API (boards-api.greenhouse.io / api.lever.co / api.ashbyhq.com) before adding them to GREENHOUSE_BOARD_TOKENS, LEVER_SITES or ASHBY_BOARDS. Do not enable unverified entries.

export type CareerTargetProvider = 'greenhouse' | 'lever' | 'ashby' | 'careers-page';

export type CompanyCareerTarget = {
  name: string;
  provider: CareerTargetProvider;
  boardToken?: string;
  verified: false;
  note: string;
};

/**
 * Candidate company names only. These are used in Google `site:` link queries,
 * never as enabled discovery sources. No board token is inferred or invented.
 */
export const INDIA_CAREER_TARGETS: readonly CompanyCareerTarget[] = [
  { name: 'Razorpay', provider: 'careers-page', verified: false, note: 'Candidate name for official-site search; board token unverified.' },
  { name: 'Freshworks', provider: 'careers-page', verified: false, note: 'Candidate name for official-site search; board token unverified.' },
  { name: 'Zoho', provider: 'careers-page', verified: false, note: 'Candidate name for official-site search; board token unverified.' },
  { name: 'Juspay', provider: 'careers-page', verified: false, note: 'Candidate name for official-site search; board token unverified.' },
  { name: 'Chargebee', provider: 'careers-page', verified: false, note: 'Candidate name for official-site search; board token unverified.' },
  { name: 'PhonePe', provider: 'careers-page', verified: false, note: 'Candidate name for official-site search; board token unverified.' },
  { name: 'Postman', provider: 'careers-page', verified: false, note: 'Candidate name for official-site search; board token unverified.' },
];
