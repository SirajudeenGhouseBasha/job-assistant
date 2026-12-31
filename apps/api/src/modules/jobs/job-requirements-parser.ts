/**
 * Pure extraction & matching helpers for job experience and qualification requirements.
 * Reads structured fields, `requiredQualifications`, and `description` safely as inert text.
 * Never treats `preferredQualifications` as hard mandatory minimums.
 */

export type DegreeLevel = 'HIGH_SCHOOL' | 'ASSOCIATE' | 'BACHELOR' | 'MASTER' | 'PHD';

const DEGREE_RANK: Record<DegreeLevel, number> = {
  HIGH_SCHOOL: 1,
  ASSOCIATE: 2,
  BACHELOR: 3,
  MASTER: 4,
  PHD: 5,
};

function toYears(raw: string, unit: string): number | null {
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 0 || amount > 40) return null;
  const years = unit.toLowerCase().startsWith('month') ? amount / 12 : amount;
  return Math.round(years * 100) / 100;
}

/**
 * Filter out lines/clauses that mention years for non-candidate-experience reasons
 * (e.g. company founding age, equity vesting schedules, contract terms).
 */
function isNonExperienceContext(line: string): boolean {
  return /\b(founded|established|in business|serving customers|vest(?:ing)?|cliff|4-?year|stock option|equity|rsu|warranty|lease|bond|sentence|imprisonment|celebrating|history of)\b/i.test(
    line,
  );
}

const EXPERIENCE_RANGE_PATTERNS: RegExp[] = [
  /(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*\+?\s*(years?|yrs?|months?)\b(?:\s+of)?(?:\s+[a-z/+-]+){0,4}\s+(?:experience|exp\.?|in\b|building|developing|working|designing|leading|engineering)/gi,
  /(?:experience|exp\.?)[:\s]+(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(years?|yrs?|months?)/gi,
];

const EXPERIENCE_MIN_PATTERNS: RegExp[] = [
  /(?:at least|minimum(?: of)?|min\.?(?: of)?|more than|over|requires?|requiring|must have)\s*(\d+(?:\.\d+)?)\s*\+?\s*(years?|yrs?|months?)\b(?:\s+of)?(?:\s+[a-z/+-]+){0,4}\s+(?:experience|exp\.?|in\b|building|developing|working|designing|leading|engineering)?/gi,
  /(\d+(?:\.\d+)?)\s*\+\s*(years?|yrs?|months?)\b(?:\s+of)?(?:\s+[a-z/+-]+){0,4}\s+(?:experience|exp\.?|in\b|building|developing|working|designing|leading|engineering)/gi,
  /(\d+(?:\.\d+)?)\s*(years?|yrs?|months?)\s+(?:of\s+)?(?:relevant\s+|professional\s+|industry\s+|hands[- ]on\s+|practical\s+|software\s+|engineering\s+)?experience/gi,
  /(?:experience|exp\.?)[:\s]+(?:minimum\s+|min\.?\s+|at least\s+)?(\d+(?:\.\d+)?)\s*\+?\s*(years?|yrs?|months?)/gi,
];

const EXPERIENCE_MAX_PATTERNS: RegExp[] = [
  /(?:no more than|at most|up to|less than|maximum(?: of)?|max\.?(?: of)?)\s*(\d+(?:\.\d+)?)\s*(years?|yrs?|months?)\b(?:\s+of)?(?:\s+[a-z/+-]+){0,4}\s+(?:experience|exp\.?)/gi,
];

function collectExperienceFromText(text: string): { mins: number[]; maxes: number[] } {
  const mins: number[] = [];
  const maxes: number[] = [];
  if (!text) return { mins, maxes };

  const lines = text.split(/[\r\n]+/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || isNonExperienceContext(line)) continue;
    // A line can contain both a preferred number and a later mandatory number.
    // Keep the line and decide per match instead of discarding the whole line.

    // Ranges (e.g. "3-5 years of experience")
    let matchedRangeOnLine = false;
    for (const pattern of EXPERIENCE_RANGE_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(line)) !== null) {
        const low = toYears(match[1], match[3]);
        const high = toYears(match[2], match[3]);
        if (low != null && high != null && low <= high) {
          mins.push(low);
          maxes.push(high);
          matchedRangeOnLine = true;
        }
      }
    }

    // Upper bounds (e.g. "up to 3 years of experience")
    let matchedMaxOnLine = false;
    for (const pattern of EXPERIENCE_MAX_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(line)) !== null) {
        const upper = toYears(match[1], match[2]);
        if (upper != null) {
          maxes.push(upper);
          matchedMaxOnLine = true;
        }
      }
    }

    // Skip single-number minimum extraction on the same line if we already captured an explicit "up to X" bound
    // so "up to 3 years of experience" doesn't erroneously set minimumExperience = 3.
    if (matchedRangeOnLine || matchedMaxOnLine) continue;

    for (const pattern of EXPERIENCE_MIN_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(line)) !== null) {
        // Guard against "no more than 3 years" / "less than 2 years"
        const prefix = line.slice(Math.max(0, match.index - 20), match.index).toLowerCase();
        if (/\b(up to|less than|no more than|at most|maximum|under)\s*$/.test(prefix)) continue;
        // Skip "preferred" / "bonus" / "is a plus" phrasing right around the number
        const suffix = line.slice(match.index, Math.min(line.length, match.index + match[0].length + 25)).toLowerCase();
        if (/\b(preferred|is a plus|bonus)\b/.test(suffix)) continue;
        if (/^\s*(?:preferred|bonus|nice to have|plus)[:\s-]/i.test(line)) {
          const afterMatch = line.slice(match.index + match[0].length);
          const nextNumber = afterMatch.search(/\b\d+(?:\.\d+)?\s*\+\s*(?:years?|yrs?|months?)/i);
          const clause = nextNumber >= 0 ? afterMatch.slice(0, nextNumber) : afterMatch;
          if (!/\b(required|must have|minimum|at least)\b/i.test(clause)) continue;
        }
        const years = toYears(match[1], match[2]);
        if (years != null) mins.push(years);
      }
    }
  }

  return { mins, maxes };
}

export function extractExperienceRange(input: {
  description?: string | null;
  requiredQualifications?: string[];
  minimumExperience?: number | null;
  maximumExperience?: number | null;
}): { minimumExperience: number | null; maximumExperience: number | null } {
  const structuredMin =
    input.minimumExperience != null && Number.isFinite(input.minimumExperience)
      ? input.minimumExperience
      : null;
  const structuredMax =
    input.maximumExperience != null && Number.isFinite(input.maximumExperience)
      ? input.maximumExperience
      : null;

  if (structuredMin != null && structuredMax != null) {
    return { minimumExperience: structuredMin, maximumExperience: structuredMax };
  }

  // Prefer explicit requiredQualifications section first, then fall back to full description.
  const reqText = (input.requiredQualifications ?? []).join('\n');
  const fromReqs = collectExperienceFromText(reqText);
  const fromDesc = collectExperienceFromText(input.description ?? '');

  const mins = fromReqs.mins.length ? fromReqs.mins : fromDesc.mins;
  const maxes = fromReqs.maxes.length ? fromReqs.maxes : fromDesc.maxes;

  const minimumExperience =
    structuredMin ?? (mins.length ? Math.max(...mins) : null);
  const maximumExperience =
    structuredMax ??
    (maxes.length
      ? Math.max(...maxes.filter((val) => minimumExperience == null || val >= minimumExperience))
      : null);

  return {
    minimumExperience,
    maximumExperience: Number.isFinite(maximumExperience as number) ? maximumExperience : null,
  };
}

function detectDegreeToken(text: string): DegreeLevel | null {
  if (/\b(ph\.?\s*d\.?|doctorate|doctoral|d\.?phil)\b/i.test(text)) return 'PHD';
  if (/\b(master(?:'s|s)?|m\.?\s*tech|m\.?\s*e\.?(?=\s|,|\/|$)|m\.?\s*sc\.?|m\.?\s*s\.?(?=\s|,|\/|$)|mca|mba|post[\s-]?graduate)\b/i.test(text)) {
    return 'MASTER';
  }
  if (/\b(bachelor(?:'s|s)?|b\.?\s*tech|b\.?\s*e\.?(?=\s|,|\/|$)|b\.?\s*sc\.?|b\.?\s*s\.?(?=\s|,|\/|$)|bca|b\.?\s*com|undergraduate|four[- ]year degree)\b/i.test(text)) {
    return 'BACHELOR';
  }
  if (/\b(associate(?:'s|s)?\s+degree|diploma)\b/i.test(text)) return 'ASSOCIATE';
  if (/\b(high school|secondary school|ged)\b/i.test(text)) return 'HIGH_SCHOOL';
  return null;
}

/**
 * Determines the MINIMUM mandatory degree strictly required by a job.
 * Ignores clauses containing "preferred", "plus", "bonus", or "or equivalent (experience)".
 * When a line lists alternatives like "Bachelor's or Master's", returns the lowest (BACHELOR).
 */
export function extractRequiredDegreeLevel(input: {
  requiredQualifications?: string[];
  description?: string | null;
}): DegreeLevel | null {
  const candidates = [
    ...(input.requiredQualifications ?? []),
    ...((input.description ?? '').split(/[\r\n]+/)),
  ];

  let highestRequired: DegreeLevel | null = null;

  for (const rawLine of candidates) {
    const line = rawLine.trim();
    if (!line) continue;
    // Skip non-mandatory or equivalent-experience statements.
    if (
      /\b(preferred|is a plus|bonus|nice to have|desired|advantageous|or equivalent|equivalent experience|in lieu of)\b/i.test(
        line,
      )
    ) {
      continue;
    }

    // If inside full description (not requiredQualifications), require explicit requirement wording
    // or a clear bullet starting with a degree keyword.
    const inReqList = Boolean(input.requiredQualifications?.includes(rawLine));
    const hasMandatoryCue =
      inReqList || /\b(must have|required|require|minimum(?: qualification| education)?|degree in)\b/i.test(line);
    if (!hasMandatoryCue) continue;

    // Collect every degree mentioned on this single requirement line; pick the LOWEST alternative
    // (e.g. "Bachelor's or Master's in CS" => BACHELOR satisfies it).
    const matches: DegreeLevel[] = [];
    if (/\b(high school|secondary school|ged)\b/i.test(line)) matches.push('HIGH_SCHOOL');
    if (/\b(associate(?:'s|s)?\s+degree|diploma)\b/i.test(line)) matches.push('ASSOCIATE');
    if (/\b(bachelor(?:'s|s)?|b\.?\s*tech|b\.?\s*e\.?(?=\s|,|\/|$)|b\.?\s*sc\.?|b\.?\s*s\.?(?=\s|,|\/|$)|bca|four[- ]year degree)\b/i.test(line)) {
      matches.push('BACHELOR');
    }
    if (/\b(master(?:'s|s)?|m\.?\s*tech|m\.?\s*e\.?(?=\s|,|\/|$)|m\.?\s*sc\.?|m\.?\s*s\.?(?=\s|,|\/|$)|mca|mba|post[\s-]?graduate)\b/i.test(line)) {
      matches.push('MASTER');
    }
    if (/\b(ph\.?\s*d\.?|doctorate|doctoral|d\.?phil)\b/i.test(line)) matches.push('PHD');

    if (!matches.length) continue;
    const lowestOnLine = matches.reduce((min, cur) =>
      DEGREE_RANK[cur] < DEGREE_RANK[min] ? cur : min,
    );
    if (!highestRequired || DEGREE_RANK[lowestOnLine] > DEGREE_RANK[highestRequired]) {
      highestRequired = lowestOnLine;
    }
  }

  return highestRequired;
}

export function candidateDegreeLevel(educations: Array<{ degree: string }> = []): DegreeLevel | null {
  let highest: DegreeLevel | null = null;
  for (const edu of educations) {
    const level = detectDegreeToken(edu.degree);
    if (level && (!highest || DEGREE_RANK[level] > DEGREE_RANK[highest])) {
      highest = level;
    }
  }
  return highest;
}

export function matchesQualificationRequirement(
  job: { requiredQualifications?: string[]; description?: string | null },
  educations: Array<{ degree: string }> = [],
): { matches: boolean; requiredDegree: DegreeLevel | null; candidateDegree: DegreeLevel | null; reason: string | null } {
  const requiredDegree = extractRequiredDegreeLevel(job);
  const candidateDegree = candidateDegreeLevel(educations);

  // If job has no strict degree requirement OR candidate has not saved education yet, do not exclude.
  if (!requiredDegree || !candidateDegree) {
    return { matches: true, requiredDegree, candidateDegree, reason: null };
  }

  if (DEGREE_RANK[candidateDegree] < DEGREE_RANK[requiredDegree]) {
    return {
      matches: false,
      requiredDegree,
      candidateDegree,
      reason: `Listing requires ${requiredDegree} qualification; saved profile education is ${candidateDegree}.`,
    };
  }

  return { matches: true, requiredDegree, candidateDegree, reason: null };
}
