import { resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { normalizeSkill } from './job-relevance.js';
import { resumeSkillSignals } from './resume-skill-signals.js';

export type ApplicationDraftLink = {
  label: string;
  url: string;
};

export type ApplicationDraft = {
  jobId: string;
  jobTitle: string;
  companyName: string;
  summary: string;
  coverNote: string;
  applyLink: ApplicationDraftLink | null;
  gaps: string[];
  notice: string;
};

type SkillEntry = { key: string; display: string };

function cleanText(value: unknown, maxLength = 200) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

function joined(values: string[]) {
  if (values.length === 0) return '';
  if (values.length === 1) return values[0];
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(', ')}, and ${values[values.length - 1]}`;
}

function skillEntries(values: string[]) {
  const seen = new Set<string>();
  const entries: SkillEntry[] = [];
  for (const value of values) {
    const display = cleanText(value, 60);
    const key = normalizeSkill(display);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({ key, display });
  }
  return entries;
}

function limitWords(value: string, maxWords = 140) {
  const words = value.split(/\s+/).filter(Boolean);
  return words.length <= maxWords ? value : `${words.slice(0, maxWords).join(' ')}…`;
}

function safeApplyLink(applicationUrl: string | null, originalUrl: string) {
  const candidate = cleanText(applicationUrl, 2048) || cleanText(originalUrl, 2048);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { label: 'Open job posting', url: parsed.toString() };
  } catch {
    return null;
  }
}

/** Deterministic, review-only draft generation. No AI call, network, storage, or submission. */
export class JobApplicationDraftService {
  async create(id: string): Promise<ApplicationDraft> {
    const job = await prisma.job.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        companyName: true,
        originalUrl: true,
        applicationUrl: true,
        requiredSkills: true,
        preferredSkills: true,
        minimumExperience: true,
      },
    });
    if (!job) throw new AppError(404, 'Job not found.');

    const profile = await resolveScopedCandidateProfile({
      select: {
        professionalTitle: true,
        currentDesignation: true,
        currentCompany: true,
        totalExperienceYears: true,
        skills: { select: { name: true } },
        jobPreference: { select: { preferredJobTitles: true } },
        resumes: {
          where: { isActive: true },
          select: { extraction: { select: { status: true, structuredData: true } } },
        },
      },
    });
    if (!profile) throw new AppError(409, 'Create a candidate profile before generating an application draft.');

    const title = cleanText(job.title, 120) || 'this role';
    const company = cleanText(job.companyName, 120) || 'the employer';
    const years = profile.totalExperienceYears == null ? null : Number(profile.totalExperienceYears);
    const savedRole = cleanText(profile.currentDesignation, 100) || cleanText(profile.professionalTitle, 100)
      || cleanText(profile.jobPreference?.preferredJobTitles[0], 100) || '';

    const known = skillEntries([...profile.skills.map((skill) => skill.name), ...resumeSkillSignals(profile.resumes)]);
    const knownKeys = new Set(known.map((entry) => entry.key));
    const jobSkills = skillEntries([...job.requiredSkills, ...job.preferredSkills]);
    const matchedSkills = jobSkills.filter((entry) => knownKeys.has(entry.key));
    const missingSkills = jobSkills.filter((entry) => !knownKeys.has(entry.key));

    const yearsText = Number.isFinite(years) ? String(years) : '';
    const roleText = savedRole ? `lists ${savedRole}` : 'does not list a role';
    const experienceText = yearsText ? ` and ${yearsText} years of experience` : '';
    const savedSkills = known.slice(0, 5).map((entry) => entry.display);
    const matchedText = matchedSkills.slice(0, 5).map((entry) => entry.display);

    const summary = [
      `This ${title} role at ${company} lists ${jobSkills.length ? joined(jobSkills.slice(0, 5).map((entry) => entry.display)) : 'no structured skills'}.`,
      `Your saved profile ${roleText}${experienceText}.`,
      matchedText.length
        ? `The saved profile and completed resume skills overlap with ${joined(matchedText)}.`
        : "No saved skill clearly overlaps with the posting's listed skills.",
      'Review every sentence against your own resume before using it.',
    ].join(' ');

    const coverNote = limitWords([
      `Hello ${company} hiring team,`,
      '',
      `I am applying for the ${title} role. My saved profile ${roleText}${experienceText}${profile.currentCompany ? ` and names ${cleanText(profile.currentCompany, 100)} as the current employer` : ''}.`,
      savedSkills.length
        ? `My saved skills include ${joined(savedSkills)}.`
        : 'My saved profile does not list skills that can be copied into this note safely.',
      matchedText.length
        ? `The posting's ${joined(matchedText)} overlap with those saved skills.`
        : 'I have not assumed a match for any skill listed in the posting.',
      'This draft uses only saved profile details and completed resume-extraction skills. Please review and edit it yourself before submitting it on the employer site.',
    ].join('\n'));

    const gaps: string[] = missingSkills.map((entry) =>
      `The posting lists ${entry.display}, which is not in the saved profile or completed resume skills.`);
    const minimum = job.minimumExperience == null ? null : Number(job.minimumExperience);
    if (minimum != null && Number.isFinite(minimum)) {
      gaps.push(yearsText
        ? `The posting requires at least ${minimum} years; the saved profile records ${yearsText}.`
        : `The posting requires at least ${minimum} years; no total experience is saved.`);
    }
    if (!known.length && !gaps.length) gaps.push('No saved skills are available to compare with this posting.');
    if (gaps.length === 0) gaps.push('No structured skill or experience gap was detected from the saved profile.');

    return {
      jobId: job.id,
      jobTitle: title,
      companyName: company,
      summary,
      coverNote,
      applyLink: safeApplyLink(job.applicationUrl, job.originalUrl),
      gaps,
      notice: 'Draft only. Nothing was sent; review and submit the application yourself on the employer site.',
    };
  }
}
