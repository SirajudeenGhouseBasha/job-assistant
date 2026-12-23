import type {
  ResumeCandidateSummary,
  ResumeRecommendation,
} from './application-execution.types.js';

function normalizeTerm(value: string): string {
  return value.trim().toLowerCase();
}

function inferRoleCategory(title: string, description: string): 'FRONTEND' | 'BACKEND' | 'FULL_STACK' | 'GENERAL' {
  const text = `${title} ${description.slice(0, 600)}`.toLowerCase();
  const isFullStack = /\bfull[\s-]*stack\b/.test(text);
  if (isFullStack) return 'FULL_STACK';
  const isFrontend = /\bfront[\s-]*end\b|\breact\b|\bvue\b|\bangular\b|\bui engineer\b/.test(title.toLowerCase());
  const isBackend = /\bback[\s-]*end\b|\bnode\.?js\b|\bjava\b|\bgolang\b|\bpython\b|\bapi engineer\b|\bplatform\b/.test(title.toLowerCase());
  if (isFrontend && !isBackend) return 'FRONTEND';
  if (isBackend && !isFrontend) return 'BACKEND';
  if (isFrontend && isBackend) return 'FULL_STACK';
  return 'GENERAL';
}

function extractTargetKeywords(params: {
  title: string;
  description: string;
  requiredSkills: string[];
  preferredSkills: string[];
}): string[] {
  const raw = [...params.requiredSkills, ...params.preferredSkills];
  if (raw.length > 0) {
    return [...new Set(raw.map((s) => s.trim()).filter((s) => s.length >= 2))];
  }
  const dictionary = [
    'TypeScript', 'JavaScript', 'React', 'Next.js', 'Vue', 'Angular', 'HTML', 'CSS', 'Tailwind',
    'Node.js', 'Express', 'NestJS', 'Python', 'Django', 'FastAPI', 'Java', 'Spring Boot', 'Go',
    'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'GraphQL', 'REST', 'Docker', 'Kubernetes', 'AWS',
    'Azure', 'GCP', 'Terraform', 'CI/CD', 'Git', 'Prisma', 'Playwright', 'Jest', 'Vitest',
  ];
  const combined = `${params.title} ${params.description}`.toLowerCase();
  return dictionary.filter((term) => {
    const escaped = term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(combined);
  });
}

/**
 * Deterministic, truthful resume selection engine.
 * Evaluates only approved active candidate resumes and never fabricates skills or history.
 */
export class ResumeSelectorService {
  selectBest(params: {
    jobTitle: string;
    jobDescription: string;
    requiredSkills: string[];
    preferredSkills: string[];
    resumes: ResumeCandidateSummary[];
  }): {
    recommended: ResumeRecommendation | null;
    rankings: ResumeRecommendation[];
    targetKeywords: string[];
    roleCategory: string;
  } {
    const approved = params.resumes.filter((r) => r.isActive && r.isApprovedForOutreach);
    const roleCategory = inferRoleCategory(params.jobTitle, params.jobDescription);
    const targetKeywords = extractTargetKeywords({
      title: params.jobTitle,
      description: params.jobDescription,
      requiredSkills: params.requiredSkills,
      preferredSkills: params.preferredSkills,
    });

    const rankings: ResumeRecommendation[] = approved
      .map((resume) => {
        const corpus = `${resume.extractedText} ${resume.structuredSkills.join(' ')} ${resume.originalFilename}`.toLowerCase();
        const matchedKeywords: string[] = [];
        const missingKeywords: string[] = [];

        for (const kw of targetKeywords) {
          const norm = normalizeTerm(kw);
          if (norm && corpus.includes(norm)) {
            matchedKeywords.push(kw);
          } else {
            missingKeywords.push(kw);
          }
        }

        const keywordRatio =
          targetKeywords.length > 0 ? matchedKeywords.length / targetKeywords.length : 0.5;
        let score = Math.round(keywordRatio * 65);
        const reasons: string[] = [];

        if (targetKeywords.length > 0) {
          reasons.push(
            `Matches ${matchedKeywords.length}/${targetKeywords.length} job keywords present in resume.`,
          );
        } else {
          reasons.push('No structured job skill keywords extracted; scored using category and default status.');
        }

        if (resume.category === roleCategory) {
          score += 25;
          reasons.push(`Resume category (${resume.category}) matches target role focus.`);
        } else if (resume.category === 'FULL_STACK' && (roleCategory === 'FRONTEND' || roleCategory === 'BACKEND')) {
          score += 15;
          reasons.push(`Full-stack resume covers ${roleCategory} expectations.`);
        } else if (resume.category === 'GENERAL') {
          score += 10;
        }

        if (resume.isDefault) {
          score += 10;
          reasons.push('Marked as candidate default approved resume.');
        }

        const clamped = Math.max(0, Math.min(100, score));
        const tailoringRecommended = missingKeywords.length >= 2 && keywordRatio < 0.75;

        return {
          resumeId: resume.id,
          filename: resume.originalFilename,
          category: resume.category,
          sha256: resume.sha256,
          isDefault: resume.isDefault,
          isApproved: resume.isApprovedForOutreach,
          score: clamped,
          matchedKeywords,
          missingKeywords,
          tailoringRecommended,
          reasons,
        };
      })
      .sort((a, b) => b.score - a.score || (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0));

    return {
      recommended: rankings[0] ?? null,
      rankings,
      targetKeywords,
      roleCategory,
    };
  }
}
