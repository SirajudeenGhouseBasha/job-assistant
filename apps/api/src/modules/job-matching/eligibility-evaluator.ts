type EducationRecord = { degree: string; graduationYear: number };
type EligibilityInput = {
  candidateExperienceYears: number | null;
  minimumExperience: number | null;
  requiredQualifications: string[];
  description: string;
  educations: EducationRecord[];
};

export type EligibilityResult = {
  status: 'ELIGIBLE' | 'POTENTIALLY_ELIGIBLE' | 'NOT_ELIGIBLE' | 'UNKNOWN';
  concerns: string[];
};

function degreeLevel(value: string) {
  const normalized = value.replace(/[\u2018\u2019]/g, "'");
  if (/\b(ph\.?d|doctorate|doctoral)\b/i.test(normalized)) return 3;
  if (/\b(master'?s?|mba|m\.?s\.?|m\.?tech|m\.?sc)\b/i.test(normalized)) return 2;
  if (
    /\b(bachelor'?s?|undergraduate|b\.?s\.?|b\.?a\.?|b\.?e\.?|b\.?tech|b\.?sc)\b/i.test(normalized)
  )
    return 1;
  return 0;
}

function graduationWindow(qualifications: string[]) {
  for (const qualification of qualifications) {
    const text = qualification.toLocaleLowerCase().replace(/[\u2018\u2019]/g, "'");
    const years = [...text.matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => Number(match[0]));
    if (
      !years.length ||
      !/(graduat|class of|degree|bachelor|master|student|university)/i.test(text)
    )
      continue;
    if (years.length > 1 && /\b(between|from|through|to)\b|[-–]/.test(text)) {
      return { minimum: Math.min(...years), maximum: Math.max(...years) };
    }
    const value = years[0];
    if (/\b(after|since|or later|onward|onwards)\b/.test(text))
      return { minimum: value + (/\bafter\b/.test(text) ? 1 : 0) };
    if (/\b(before|prior to|or earlier|until|or before)\b/.test(text))
      return { maximum: value - (/\bbefore|prior to\b/.test(text) ? 1 : 0) };
    return { minimum: value, maximum: value };
  }
  return null;
}

export function evaluateEligibility(input: EligibilityInput): EligibilityResult {
  const concerns: string[] = [];
  let definiteFailure = false;
  let unresolvedRequirement = false;
  let experienceGap = false;
  const qualifications = input.requiredQualifications;
  const qualificationText = qualifications.join(' ');
  const degreeRequired = degreeLevel(qualificationText);

  if (degreeRequired > 0) {
    if (!input.educations.length) {
      unresolvedRequirement = true;
      concerns.push(
        'The posting specifies an education requirement, but no education is recorded in the candidate profile.',
      );
    } else if (
      !input.educations.some((education) => degreeLevel(education.degree) >= degreeRequired)
    ) {
      definiteFailure = true;
      concerns.push(
        'Recorded education does not show the degree level specified in the required qualifications.',
      );
    }
  }

  const window = graduationWindow(qualifications);
  if (window) {
    const years = input.educations.map((education) => education.graduationYear);
    if (!years.length) {
      unresolvedRequirement = true;
      concerns.push(
        'The posting specifies a graduation-year eligibility window, but no graduation year is recorded.',
      );
    } else if (
      !years.some((year) => year >= (window.minimum ?? 0) && year <= (window.maximum ?? 9999))
    ) {
      definiteFailure = true;
      concerns.push('Recorded graduation years do not meet the stated eligibility window.');
    }
  }

  if (
    /\b(work authorization|authorized to work|right to work|visa sponsorship|citizenship requirement)\b/i.test(
      input.description,
    )
  ) {
    unresolvedRequirement = true;
    concerns.push(
      'Work authorization is mentioned, but this information is not stored in the candidate profile.',
    );
  }

  if (input.minimumExperience != null) {
    if (input.candidateExperienceYears == null) {
      unresolvedRequirement = true;
      concerns.push(
        'The role specifies minimum experience, but candidate experience is not available.',
      );
    } else if (input.candidateExperienceYears < input.minimumExperience) {
      experienceGap = true;
      concerns.push(
        `The role requests ${input.minimumExperience}+ years; the profile indicates ${input.candidateExperienceYears} years.`,
      );
    }
  }

  if (definiteFailure) return { status: 'NOT_ELIGIBLE', concerns };
  if (unresolvedRequirement) return { status: 'UNKNOWN', concerns };
  if (experienceGap) return { status: 'POTENTIALLY_ELIGIBLE', concerns };
  return { status: 'ELIGIBLE', concerns };
}
