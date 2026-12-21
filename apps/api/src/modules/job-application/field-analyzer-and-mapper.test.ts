import { describe, expect, it } from 'vitest';

import { FormFieldAnalyzer } from './field-analyzer.js';
import { CandidateFieldMapper } from './field-mapper.js';
import type { CandidateSnapshot, ExtractedFormField } from './job-application.types.js';

function makeField(overrides: Partial<ExtractedFormField>): ExtractedFormField {
  return {
    fieldKey: overrides.fieldKey ?? 'field',
    selector: overrides.selector ?? '#field',
    label: overrides.label ?? 'Field',
    htmlName: overrides.htmlName ?? null,
    htmlId: overrides.htmlId ?? null,
    inputType: overrides.inputType ?? 'text',
    required: overrides.required ?? false,
    options: overrides.options ?? [],
    placeholder: overrides.placeholder ?? null,
    maxLength: overrides.maxLength ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    validationMessage: null,
    currentValue: null,
    ...overrides,
  };
}

const candidate: CandidateSnapshot = {
  id: 'cand-1',
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '+919876543210',
  linkedInUrl: 'https://linkedin.com/in/adalovelace',
  githubUrl: 'https://github.com/adalovelace',
  portfolioUrl: 'https://ada.dev',
  currentLocation: 'Bengaluru, India',
  professionalTitle: 'Senior Full Stack Engineer',
  professionalSummary: 'Builds reliable distributed web applications.',
  totalExperienceYears: 5,
  currentCompany: 'Analytical Engines',
  currentDesignation: 'Senior Engineer',
  currentCtcLpa: 28,
  expectedCtcLpa: 38,
  noticePeriodDays: 30,
  educations: [
    { degree: 'B.Tech Computer Science', institution: 'IISc', graduationYear: 2020 },
  ],
  workExperiences: [
    {
      company: 'Analytical Engines',
      designation: 'Senior Engineer',
      isCurrent: true,
    },
  ],
  skills: [{ name: 'TypeScript' }, { name: 'React' }, { name: 'Node.js' }],
};

describe('FormFieldAnalyzer & CandidateFieldMapper', () => {
  const analyzer = new FormFieldAnalyzer();
  const mapper = new CandidateFieldMapper();

  it('classifies all common application field semantics accurately', () => {
    const cases: Array<[Partial<ExtractedFormField>, string, boolean]> = [
      [{ label: 'First Name *', htmlName: 'first_name' }, 'FIRST_NAME', false],
      [{ label: 'Last Name *', htmlName: 'last_name' }, 'LAST_NAME', false],
      [{ label: 'Full Name', htmlName: 'name' }, 'FULL_NAME', false],
      [{ label: 'Email Address', inputType: 'email' }, 'EMAIL', false],
      [{ label: 'Phone Number', inputType: 'tel' }, 'PHONE', false],
      [{ label: 'Current Location' }, 'CURRENT_LOCATION', false],
      [{ label: 'LinkedIn Profile' }, 'LINKEDIN_URL', false],
      [{ label: 'GitHub URL' }, 'GITHUB_URL', false],
      [{ label: 'Portfolio Website' }, 'PORTFOLIO_URL', false],
      [{ label: 'Current Company' }, 'CURRENT_COMPANY', false],
      [{ label: 'Years of Experience', inputType: 'number' }, 'YEARS_OF_EXPERIENCE', false],
      [{ label: 'Degree / Education' }, 'EDUCATION', false],
      [{ label: 'Technical Skills' }, 'SKILLS', false],
      [{ label: 'Upload Resume / CV', inputType: 'file' }, 'RESUME_UPLOAD', false],
      [{ label: 'Cover Letter', inputType: 'file' }, 'COVER_LETTER_UPLOAD', false],
      [{ label: 'Cover Letter', inputType: 'textarea' }, 'COVER_LETTER_TEXT', false],
      [{ label: 'Notice Period' }, 'NOTICE_PERIOD', false],
      [{ label: 'Expected Salary / CTC' }, 'SALARY_EXPECTATION', false],
      [{ label: 'Are you authorized to work in India?' }, 'WORK_AUTHORIZATION', true],
      [{ label: 'Will you require visa sponsorship?' }, 'SPONSORSHIP', true],
      [{ label: 'I consent to data processing', inputType: 'checkbox' }, 'CONSENT_DECLARATION', true],
    ];

    for (const [override, expectedSemantic, expectedSensitive] of cases) {
      const analyzed = analyzer.analyzeFieldDeterministic(makeField(override));
      expect(analyzed.semanticType, `label=${override.label}`).toBe(expectedSemantic);
      expect(analyzed.isSensitive, `sensitive label=${override.label}`).toBe(expectedSensitive);
    }
  });

  it('maps high-confidence profile values and leaves sensitive or unknown fields unanswered', () => {
    const rawFields = [
      makeField({ fieldKey: 'fname', label: 'First Name', htmlName: 'first_name', required: true }),
      makeField({ fieldKey: 'lname', label: 'Last Name', htmlName: 'last_name', required: true }),
      makeField({ fieldKey: 'email', label: 'Email', inputType: 'email', required: true }),
      makeField({ fieldKey: 'linkedin', label: 'LinkedIn URL', inputType: 'url' }),
      makeField({ fieldKey: 'years', label: 'Years of Experience', inputType: 'number' }),
      makeField({ fieldKey: 'resume', label: 'Resume', inputType: 'file', required: true }),
      makeField({ fieldKey: 'work_auth', label: 'Are you legally authorized to work?', inputType: 'radio', required: true, options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] }),
      makeField({ fieldKey: 'custom_q', label: 'What excites you most about our distributed caching architecture?' }),
    ];

    const analyzed = rawFields.map((f) => analyzer.analyzeFieldDeterministic(f));
    const mapped = mapper.mapFields(analyzed, candidate, {
      selectedResumeFilename: 'ada-resume.pdf',
    });

    const byKey = new Map(mapped.map((m) => [m.fieldKey, m]));
    expect(byKey.get('fname')?.finalValue).toBe('Ada');
    expect(byKey.get('lname')?.finalValue).toBe('Lovelace');
    expect(byKey.get('email')?.finalValue).toBe('ada@example.com');
    expect(byKey.get('linkedin')?.finalValue).toBe('https://linkedin.com/in/adalovelace');
    expect(byKey.get('years')?.finalValue).toBe('5');
    expect(byKey.get('resume')?.finalValue).toBe('ada-resume.pdf');

    // Sensitive & custom questions MUST NEVER be auto-filled
    expect(byKey.get('work_auth')?.finalValue).toBeNull();
    expect(byKey.get('work_auth')?.needsReview).toBe(true);
    expect(byKey.get('custom_q')?.finalValue).toBeNull();
    expect(byKey.get('custom_q')?.needsReview).toBe(true);
  });

  it('validates dropdown options and flags mismatches for manual review', () => {
    const locationSelect = analyzer.analyzeFieldDeterministic(
      makeField({
        fieldKey: 'loc',
        label: 'Current Location',
        inputType: 'select',
        options: [
          { label: 'New York', value: 'ny' },
          { label: 'London', value: 'ldn' },
        ],
      }),
    );
    const result = mapper.mapField(locationSelect, candidate);
    expect(result.finalValue).toBeNull();
    expect(result.needsReview).toBe(true);
    expect(result.reviewReason).toMatch(/did not match/i);
  });

  it('never accepts invalid email formats or invents missing profile data', () => {
    const incomplete: CandidateSnapshot = {
      ...candidate,
      email: 'not-an-email',
      phone: null,
      noticePeriodDays: null,
    };
    const emailField = analyzer.analyzeFieldDeterministic(makeField({ fieldKey: 'email', label: 'Email', inputType: 'email' }));
    const phoneField = analyzer.analyzeFieldDeterministic(makeField({ fieldKey: 'phone', label: 'Phone', inputType: 'tel' }));
    const noticeField = analyzer.analyzeFieldDeterministic(makeField({ fieldKey: 'notice', label: 'Notice Period' }));

    expect(mapper.mapField(emailField, incomplete).finalValue).toBeNull();
    expect(mapper.mapField(emailField, incomplete).needsReview).toBe(true);
    expect(mapper.mapField(phoneField, incomplete).finalValue).toBeNull();
    expect(mapper.mapField(noticeField, incomplete).finalValue).toBeNull();
  });

  it('requires review for salary expectations because currency/period may vary', () => {
    const salaryField = analyzer.analyzeFieldDeterministic(makeField({ fieldKey: 'sal', label: 'Expected Salary' }));
    const mapped = mapper.mapField(salaryField, candidate);
    expect(mapped.proposedValue).toBe('38 LPA');
    expect(mapped.finalValue).toBeNull();
    expect(mapped.needsReview).toBe(true);
  });
});
