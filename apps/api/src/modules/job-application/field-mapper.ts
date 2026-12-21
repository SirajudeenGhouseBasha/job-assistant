import type {
  AnalyzedFormField,
  CandidateSnapshot,
  FieldOption,
  MappedFieldAnswer,
} from './job-application.types.js';

export const AUTO_FILL_CONFIDENCE_THRESHOLD = 0.8;

function splitName(fullName: string | null | undefined): { first: string | null; last: string | null } {
  if (!fullName) return { first: null, last: null };
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: null, last: null };
  if (parts.length === 1) return { first: parts[0], last: null };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

function asNumberString(value: number | string | { toString(): string } | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const num = Number(value.toString());
  if (!Number.isFinite(num) || num < 0) return null;
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(1)));
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function matchOption(rawValue: string, options: FieldOption[]): { value: string; confidence: number } | null {
  if (options.length === 0) return null;
  const target = rawValue.trim().toLowerCase();
  const exact = options.find(
    (opt) => opt.value.trim().toLowerCase() === target || opt.label.trim().toLowerCase() === target,
  );
  if (exact) return { value: exact.value, confidence: 0.95 };

  const partial = options.find(
    (opt) =>
      opt.label.trim().toLowerCase().includes(target) ||
      target.includes(opt.label.trim().toLowerCase()),
  );
  if (partial && partial.label.trim().length >= 3) {
    return { value: partial.value, confidence: 0.72 };
  }
  return null;
}

export class CandidateFieldMapper {
  mapFields(
    fields: AnalyzedFormField[],
    candidate: CandidateSnapshot,
    options?: {
      selectedResumeFilename?: string | null;
      approvedCoverLetterText?: string | null;
    },
  ): MappedFieldAnswer[] {
    return fields.map((field) => this.mapField(field, candidate, options));
  }

  mapField(
    field: AnalyzedFormField,
    candidate: CandidateSnapshot,
    options?: {
      selectedResumeFilename?: string | null;
      approvedCoverLetterText?: string | null;
    },
  ): MappedFieldAnswer {
    if (field.isSensitive) {
      return {
        fieldKey: field.fieldKey,
        proposedValue: null,
        finalValue: null,
        source: 'UNANSWERED',
        confidence: 0,
        needsReview: true,
        reviewReason:
          'Sensitive declaration, legal consent, work authorization, or sponsorship question requires explicit candidate input and approval.',
      };
    }

    if (field.semanticType === 'RESUME_UPLOAD') {
      if (options?.selectedResumeFilename) {
        return {
          fieldKey: field.fieldKey,
          proposedValue: options.selectedResumeFilename,
          finalValue: options.selectedResumeFilename,
          source: 'RESUME',
          confidence: 0.98,
          needsReview: false,
          reviewReason: null,
        };
      }
      return {
        fieldKey: field.fieldKey,
        proposedValue: null,
        finalValue: null,
        source: 'UNANSWERED',
        confidence: 0,
        needsReview: true,
        reviewReason: 'Select an approved resume from the Resume Library to upload.',
      };
    }

    if (field.semanticType === 'COVER_LETTER_UPLOAD') {
      return {
        fieldKey: field.fieldKey,
        proposedValue: options?.approvedCoverLetterText ? 'approved-cover-letter.txt' : null,
        finalValue: options?.approvedCoverLetterText ? 'approved-cover-letter.txt' : null,
        source: options?.approvedCoverLetterText ? 'USER_INPUT' : 'UNANSWERED',
        confidence: options?.approvedCoverLetterText ? 0.9 : 0,
        needsReview: !options?.approvedCoverLetterText,
        reviewReason: options?.approvedCoverLetterText
          ? null
          : 'Generate and approve a job-specific cover letter if you want to upload one.',
      };
    }

    if (field.semanticType === 'COVER_LETTER_TEXT') {
      if (options?.approvedCoverLetterText) {
        return {
          fieldKey: field.fieldKey,
          proposedValue: options.approvedCoverLetterText,
          finalValue: options.approvedCoverLetterText,
          source: 'USER_INPUT',
          confidence: 0.92,
          needsReview: false,
          reviewReason: null,
        };
      }
      return {
        fieldKey: field.fieldKey,
        proposedValue: null,
        finalValue: null,
        source: 'UNANSWERED',
        confidence: 0,
        needsReview: true,
        reviewReason: 'Cover letter text has not been generated and approved yet.',
      };
    }

    const raw = this.resolveFromProfile(field, candidate);
    if (!raw.value) {
      return {
        fieldKey: field.fieldKey,
        proposedValue: null,
        finalValue: null,
        source: 'UNANSWERED',
        confidence: 0,
        needsReview: true,
        reviewReason: raw.reason,
      };
    }

    const validationError = this.validateValue(field, raw.value);
    if (validationError) {
      return {
        fieldKey: field.fieldKey,
        proposedValue: raw.value,
        finalValue: null,
        source: raw.source,
        confidence: 0.35,
        needsReview: true,
        reviewReason: validationError,
      };
    }

    if ((field.inputType === 'select' || field.inputType === 'radio') && field.options.length > 0) {
      const matched = matchOption(raw.value, field.options);
      if (!matched) {
        return {
          fieldKey: field.fieldKey,
          proposedValue: raw.value,
          finalValue: null,
          source: raw.source,
          confidence: 0.25,
          needsReview: true,
          reviewReason: `Saved profile value "${raw.value}" did not match any available option; choose one manually.`,
        };
      }
      const needsReview = matched.confidence < AUTO_FILL_CONFIDENCE_THRESHOLD || Boolean(field.aiClassified);
      return {
        fieldKey: field.fieldKey,
        proposedValue: matched.value,
        finalValue: needsReview ? null : matched.value,
        source: raw.source,
        confidence: matched.confidence,
        needsReview,
        reviewReason: needsReview
          ? `Option "${matched.value}" was only a partial match for "${raw.value}"; please verify.`
          : null,
      };
    }

    const finalConfidence = field.aiClassified ? Math.min(raw.confidence, 0.7) : raw.confidence;
    const needsReview = finalConfidence < AUTO_FILL_CONFIDENCE_THRESHOLD;
    return {
      fieldKey: field.fieldKey,
      proposedValue: raw.value,
      finalValue: needsReview ? null : raw.value,
      source: raw.source,
      confidence: finalConfidence,
      needsReview,
      reviewReason: needsReview
        ? field.aiClassified
          ? 'Field semantic was inferred by AI; confirm before filling and submitting.'
          : raw.reason
        : null,
    };
  }

  private resolveFromProfile(
    field: AnalyzedFormField,
    candidate: CandidateSnapshot,
  ): { value: string | null; source: 'PROFILE' | 'RESUME' | 'UNANSWERED'; confidence: number; reason: string } {
    const names = splitName(candidate.fullName);
    const currentExp =
      candidate.workExperiences.find((exp) => exp.isCurrent) ?? candidate.workExperiences[0];
    const latestEdu = [...candidate.educations].sort((a, b) => b.graduationYear - a.graduationYear)[0];

    switch (field.semanticType) {
      case 'FIRST_NAME':
        return names.first
          ? { value: names.first, source: 'PROFILE', confidence: 0.96, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'First name is missing from the candidate profile.' };
      case 'LAST_NAME':
        return names.last
          ? { value: names.last, source: 'PROFILE', confidence: 0.95, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Last name could not be determined from the candidate profile.' };
      case 'FULL_NAME':
        return candidate.fullName
          ? { value: candidate.fullName.trim(), source: 'PROFILE', confidence: 0.98, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Full name is missing from the candidate profile.' };
      case 'EMAIL':
        return candidate.email
          ? { value: candidate.email.trim(), source: 'PROFILE', confidence: 0.99, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Email address is missing from the candidate profile.' };
      case 'PHONE':
        return candidate.phone
          ? { value: candidate.phone.trim(), source: 'PROFILE', confidence: 0.95, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Phone number is missing from the candidate profile.' };
      case 'CURRENT_LOCATION':
        return candidate.currentLocation
          ? { value: candidate.currentLocation.trim(), source: 'PROFILE', confidence: 0.9, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Current location is missing from the candidate profile.' };
      case 'LINKEDIN_URL':
        return candidate.linkedInUrl
          ? { value: candidate.linkedInUrl.trim(), source: 'PROFILE', confidence: 0.97, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'LinkedIn URL is missing from the candidate profile.' };
      case 'GITHUB_URL':
        return candidate.githubUrl
          ? { value: candidate.githubUrl.trim(), source: 'PROFILE', confidence: 0.97, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'GitHub URL is missing from the candidate profile.' };
      case 'PORTFOLIO_URL':
        return candidate.portfolioUrl
          ? { value: candidate.portfolioUrl.trim(), source: 'PROFILE', confidence: 0.95, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Portfolio URL is missing from the candidate profile.' };
      case 'CURRENT_COMPANY': {
        const company = candidate.currentCompany ?? currentExp?.company ?? null;
        return company
          ? { value: company.trim(), source: 'PROFILE', confidence: 0.92, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Current company is missing from the candidate profile.' };
      }
      case 'CURRENT_DESIGNATION': {
        const title = candidate.currentDesignation ?? currentExp?.designation ?? candidate.professionalTitle ?? null;
        return title
          ? { value: title.trim(), source: 'PROFILE', confidence: 0.9, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Current designation is missing from the candidate profile.' };
      }
      case 'YEARS_OF_EXPERIENCE': {
        const years = asNumberString(candidate.totalExperienceYears);
        return years
          ? { value: years, source: 'PROFILE', confidence: 0.9, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Total years of experience is missing from the candidate profile.' };
      }
      case 'EDUCATION': {
        if (!latestEdu) {
          return { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Education history is missing from the candidate profile.' };
        }
        const label = field.label.toLowerCase();
        if (/university|college|school|institution/.test(label)) {
          return { value: latestEdu.institution, source: 'PROFILE', confidence: 0.88, reason: '' };
        }
        if (/degree|major/.test(label)) {
          return { value: latestEdu.degree, source: 'PROFILE', confidence: 0.88, reason: '' };
        }
        if (/graduation|year/.test(label)) {
          return { value: String(latestEdu.graduationYear), source: 'PROFILE', confidence: 0.88, reason: '' };
        }
        return {
          value: `${latestEdu.degree}, ${latestEdu.institution} (${latestEdu.graduationYear})`,
          source: 'PROFILE',
          confidence: 0.82,
          reason: '',
        };
      }
      case 'SKILLS': {
        const namesList = candidate.skills.map((skill) => skill.name.trim()).filter(Boolean);
        return namesList.length > 0
          ? { value: namesList.join(', '), source: 'PROFILE', confidence: 0.85, reason: '' }
          : { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Skills are missing from the candidate profile.' };
      }
      case 'NOTICE_PERIOD': {
        if (candidate.noticePeriodDays === null || candidate.noticePeriodDays === undefined) {
          return { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Notice period is missing from the candidate profile.' };
        }
        const days = candidate.noticePeriodDays;
        const formatted = days === 0 ? 'Immediate' : `${days} days`;
        return { value: formatted, source: 'PROFILE', confidence: 0.84, reason: '' };
      }
      case 'SALARY_EXPECTATION': {
        const expected = asNumberString(candidate.expectedCtcLpa);
        if (!expected) {
          return { value: null, source: 'UNANSWERED', confidence: 0, reason: 'Expected compensation is missing from the candidate profile.' };
        }
        return {
          value: `${expected} LPA`,
          source: 'PROFILE',
          confidence: 0.65,
          reason: 'Verify currency and pay-period format for this salary field before submitting.',
        };
      }
      case 'ADDITIONAL_QUESTION':
        return {
          value: null,
          source: 'UNANSWERED',
          confidence: 0,
          reason: 'Custom question requires explicit candidate answer; never fabricated automatically.',
        };
      default:
        return {
          value: null,
          source: 'UNANSWERED',
          confidence: 0,
          reason: 'Field could not be confidently mapped to saved candidate data.',
        };
    }
  }

  private validateValue(field: AnalyzedFormField, value: string): string | null {
    if (field.maxLength && field.maxLength > 0 && value.length > field.maxLength) {
      return `Value exceeds field max length (${field.maxLength} characters).`;
    }
    if (field.semanticType === 'EMAIL' && !isValidEmail(value)) {
      return 'Saved email address is not in a valid format.';
    }
    if (
      (field.semanticType === 'LINKEDIN_URL' ||
        field.semanticType === 'GITHUB_URL' ||
        field.semanticType === 'PORTFOLIO_URL' ||
        field.inputType === 'url') &&
      !isValidHttpUrl(value)
    ) {
      return `Saved URL "${value}" is not a valid HTTP/HTTPS URL.`;
    }
    if (field.semanticType === 'PHONE' && !isValidPhone(value)) {
      return 'Saved phone number does not appear valid.';
    }
    if (field.inputType === 'number' && !/^-?\d+(\.\d+)?$/.test(value.trim())) {
      return `Field expects a numeric value, got "${value}".`;
    }
    return null;
  }
}
