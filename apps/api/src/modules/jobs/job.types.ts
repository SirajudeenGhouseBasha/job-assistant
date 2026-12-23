import type { EmploymentType, WorkMode } from '@prisma/client';

export type JobSearchCriteria = {
  keywords?: string[];
  jobTitles?: string[];
  technologies?: string[];
  minimumExperience?: number;
  maximumExperience?: number;
  locations?: string[];
  workArrangements?: WorkMode[];
  minimumSalary?: number;
  maximumSalary?: number;
  salaryCurrency?: string;
  employmentTypes?: EmploymentType[];
  sourceProviders?: string[];
  publishedSince?: string;
  /** When true, store all valid normalized jobs in the catalogue regardless of profile match filters. */
  broadIngest?: boolean;
  /** Internal, bounded provider searches derived from the saved profile. */
  providerQueries?: Array<{ jobTitle: string; skills: string[]; location: string }>;
};

export type JobProviderSource = {
  id: string;
  provider: string;
  name: string;
  config: Record<string, unknown>;
};

export type RawJob = {
  externalJobId?: string | number | null;
  title?: string | null;
  companyName?: string | null;
  companyWebsite?: string | null;
  companyCareersUrl?: string | null;
  description?: string | null;
  location?: string | null;
  workArrangement?: string | null;
  employmentType?: string | null;
  originalUrl?: string | null;
  applicationUrl?: string | null;
  publishedAt?: string | Date | null;
  minimumSalary?: number | null;
  maximumSalary?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: string | null;
  minimumExperience?: number | null;
  maximumExperience?: number | null;
  requiredSkills?: string[];
  preferredSkills?: string[];
  rawDescription?: string | null;
  discoveryMethod?: 'BACKEND_API' | 'BROWSER_EXTENSION' | 'MANUAL_IMPORT';
  verificationStatus?: 'VERIFIED' | 'UNVERIFIED' | 'STALE' | 'EXPIRED';
  sourceLimitations?: string[];
};

export interface JobSourceProvider {
  readonly id: string;
  searchJobs(source: JobProviderSource, criteria: JobSearchCriteria): Promise<RawJob[]>;
  getJobDetails(source: JobProviderSource, externalJobId: string): Promise<RawJob | null>;
  checkAvailability(source: JobProviderSource, externalJobId: string): Promise<boolean | null>;
}
