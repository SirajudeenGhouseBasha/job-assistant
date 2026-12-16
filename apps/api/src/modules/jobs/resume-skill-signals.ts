function unique(values: string[]) {
  return [...new Map(values.map((value) => [value.toLocaleLowerCase(), value])).values()];
}

/** Extract only the reviewed skills section; contact information and raw resume text stay local. */
export function resumeSkillSignals(resumes: { extraction: { status: string; structuredData: unknown } | null }[] = []) {
  const skills: string[] = [];
  for (const resume of resumes) {
    if (resume.extraction?.status !== 'COMPLETED') continue;
    const data = resume.extraction.structuredData;
    if (!data || typeof data !== 'object' || Array.isArray(data) || !('skills' in data)) continue;
    const value = (data as Record<string, unknown>).skills;
    if (typeof value !== 'string') continue;
    for (const line of value.split(/\r?\n/)) {
      const content = line.includes(':') ? line.slice(line.indexOf(':') + 1) : line;
      skills.push(...content.split(',').map((item) => item.replace(/^[\s•*-]+/, '').trim()).filter((item) => item.length >= 2 && item.length <= 100));
    }
  }
  return unique(skills);
}
