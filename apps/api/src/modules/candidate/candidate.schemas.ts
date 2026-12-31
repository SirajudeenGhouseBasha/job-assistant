import { z } from 'zod';

const optionalText = z.string().trim().max(2_000).nullable().optional();
const url = z.preprocess(
  (value) => {
    if (typeof value !== 'string') return value;

    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return trimmed;
    if (/^(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(trimmed)) return `https://${trimmed}`;
    return trimmed;
  },
  z.string().url().nullable().optional(),
);

export const profileSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120).nullable().optional(),
    email: z.string().email().nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    linkedInUrl: url,
    githubUrl: url,
    portfolioUrl: url,
    currentLocation: z.string().trim().max(120).nullable().optional(),
    professionalTitle: z.string().trim().max(160).nullable().optional(),
    professionalSummary: optionalText,
    totalExperienceYears: z.number().min(0).max(80).nullable().optional(),
    currentCompany: z.string().trim().max(160).nullable().optional(),
    currentDesignation: z.string().trim().max(160).nullable().optional(),
    currentCtcLpa: z.number().min(0).max(10_000).nullable().optional(),
    expectedCtcLpa: z.number().min(0).max(10_000).nullable().optional(),
    noticePeriodDays: z.number().int().min(0).max(730).nullable().optional(),
  })
  .strict();

export const educationSchema = z.object({
  degree: z.string().trim().min(1).max(160),
  institution: z.string().trim().min(1).max(200),
  graduationYear: z.number().int().min(1950).max(2100),
  score: z.string().trim().max(50).nullable().optional(),
});

export const workExperienceSchema = z
  .object({
    company: z.string().trim().min(1).max(160),
    designation: z.string().trim().min(1).max(160),
    location: z.string().trim().max(120).nullable().optional(),
    startDate: z.coerce.date(),
    endDate: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
      z.coerce.date().nullable().optional(),
    ),
    isCurrent: z.boolean().default(false),
    description: z.string().trim().max(10_000).nullable().optional(),
  })
  .refine((value) => !value.endDate || value.endDate >= value.startDate, {
    message: 'End date must be after the start date.',
    path: ['endDate'],
  })
  .refine((value) => !value.isCurrent || !value.endDate, {
    message: 'A current role cannot have an end date.',
    path: ['endDate'],
  });

export const skillSchema = z.object({
  name: z.string().trim().min(1).max(100),
  category: z.enum(['PROGRAMMING_LANGUAGE', 'FRONTEND', 'BACKEND', 'DATABASE', 'CLOUD', 'DEVELOPMENT_TOOL', 'OTHER']),
  proficiency: z.string().trim().max(50).nullable().optional(),
  yearsOfExperience: z.number().min(0).max(80).nullable().optional(),
});

export const preferenceSchema = z
  .object({
    preferredJobTitles: z.array(z.string().trim().min(1).max(120)).max(30),
    preferredLocations: z.array(z.string().trim().min(1).max(120)).max(30),
    workModes: z.array(z.enum(['REMOTE', 'HYBRID', 'ONSITE'])).min(1),
    minimumSalaryLpa: z.number().min(0).max(10_000).nullable().optional(),
    maximumSalaryLpa: z.number().min(0).max(10_000).nullable().optional(),
    minimumExperience: z.number().min(0).max(80).nullable().optional(),
    maximumExperience: z.number().min(0).max(80).nullable().optional(),
    employmentTypes: z.array(z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP'])).min(1),
  })
  .refine(
    (value) =>
      value.minimumSalaryLpa == null || value.maximumSalaryLpa == null || value.minimumSalaryLpa <= value.maximumSalaryLpa,
    { message: 'Minimum salary cannot exceed maximum salary.', path: ['minimumSalaryLpa'] },
  )
  .refine(
    (value) =>
      value.minimumExperience == null || value.maximumExperience == null || value.minimumExperience <= value.maximumExperience,
    { message: 'Minimum experience cannot exceed maximum experience.', path: ['minimumExperience'] },
  );
