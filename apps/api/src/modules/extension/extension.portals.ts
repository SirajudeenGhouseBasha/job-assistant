import type { ExtensionPortalCapabilities } from '@ai-job-hunter/shared';

export const EXTENSION_PORTAL_CAPABILITIES: readonly ExtensionPortalCapabilities[] = [
  {
    portal: 'LINKEDIN',
    label: 'LinkedIn Jobs',
    hosts: ['linkedin.com', 'www.linkedin.com'],
    discovery: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
    limitations: [
      'User-initiated capture only on open job pages you can already view.',
      'No background scraping, no automated Easy Apply submission, no credential collection.',
    ],
    testedAgainst: 'CONTROLLED_FIXTURE',
  },
  {
    portal: 'NAUKRI',
    label: 'Naukri.com',
    hosts: ['naukri.com', 'www.naukri.com'],
    discovery: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
    limitations: [
      'User-initiated capture only. Portal chatbots and screening dialogs require manual completion.',
    ],
    testedAgainst: 'CONTROLLED_FIXTURE',
  },
  {
    portal: 'INDEED',
    label: 'Indeed India / Global',
    hosts: ['indeed.com', 'in.indeed.com', 'www.indeed.com'],
    discovery: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
    limitations: [
      'User-initiated capture only. External ATS redirects can be routed to Phase 8 Playwright forms.',
    ],
    testedAgainst: 'CONTROLLED_FIXTURE',
  },
  {
    portal: 'HIRIST',
    label: 'Hirist.tech',
    hosts: ['hirist.tech', 'www.hirist.tech', 'hirist.com', 'www.hirist.com'],
    discovery: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
    limitations: [
      'User-initiated capture only. Tested against controlled local HTML fixtures.',
    ],
    testedAgainst: 'CONTROLLED_FIXTURE',
  },
  {
    portal: 'SHINE',
    label: 'Shine.com',
    hosts: ['shine.com', 'www.shine.com'],
    discovery: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
    limitations: [
      'User-initiated capture only. Tested against controlled local HTML fixtures.',
    ],
    testedAgainst: 'CONTROLLED_FIXTURE',
  },
  {
    portal: 'GENERIC',
    label: 'Generic Career Pages',
    hosts: ['*'],
    discovery: 'USER_ASSISTED',
    detailExtraction: 'USER_ASSISTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
    limitations: [
      'Uses best-effort OpenGraph / JSON-LD / DOM heuristics with user preview before saving.',
      'Pre-fill stops before submission; review every field manually before submitting.',
    ],
    testedAgainst: 'CONTROLLED_FIXTURE',
  },
] as const;
