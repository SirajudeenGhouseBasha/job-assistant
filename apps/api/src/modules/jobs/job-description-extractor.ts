export type ExtractedJobSections = {
  responsibilities: string[];
  requiredQualifications: string[];
  preferredQualifications: string[];
  applicationInstructions: string | null;
};

const sectionPatterns: { category: keyof ExtractedJobSections; pattern: RegExp }[] = [
  { category: 'responsibilities', pattern: /^(?:responsibilities|what you(?:'|’)ll do|what you will do|key duties|the role)[:\s-]*(.*)$/i },
  { category: 'requiredQualifications', pattern: /^(?:required qualifications|minimum qualifications|required skills|requirements|what you(?:'|’)ll need|what you will need|qualifications)[:\s-]*(.*)$/i },
  { category: 'preferredQualifications', pattern: /^(?:preferred qualifications|preferred skills|nice to have|bonus points|desired experience)[:\s-]*(.*)$/i },
  { category: 'applicationInstructions', pattern: /^(?:how to apply|application instructions|to apply|application process)[:\s-]*(.*)$/i },
];

function decodeEntities(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    if (code[0] !== '#') return named[code.toLowerCase()] ?? entity;
    const point = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
    return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

export function toPlainText(value: string | null | undefined): string {
  if (!value) return '';
  let decoded = value;
  for (let pass = 0; pass < 3; pass += 1) decoded = decodeEntities(decoded);
  return decoded
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|ul|ol|section|article)>/gi, '\n')
    .replace(/<(p|div|li|h[1-6]|ul|ol|section|article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

export class JobDescriptionExtractor {
  extract(value: string | null | undefined): ExtractedJobSections {
    const output: ExtractedJobSections = {
      responsibilities: [],
      requiredQualifications: [],
      preferredQualifications: [],
      applicationInstructions: null,
    };
    const lines = toPlainText(value).split('\n');
    let activeSection: keyof ExtractedJobSections | null = null;
    for (const rawLine of lines) {
      const line = rawLine.replace(/^[\s•*+-]+/, '').trim();
      const section = sectionPatterns.find(({ pattern }) => pattern.test(line));
      if (section) {
        activeSection = section.category;
        const headingContent = line.replace(section.pattern, '$1').trim();
        if (headingContent) this.append(output, activeSection, headingContent);
        continue;
      }
      if (!activeSection || !line) continue;
      this.append(output, activeSection, line);
    }

    output.responsibilities = [...new Set(output.responsibilities)];
    output.requiredQualifications = [...new Set(output.requiredQualifications)];
    output.preferredQualifications = [...new Set(output.preferredQualifications)];
    return output;
  }

  private append(output: ExtractedJobSections, section: keyof ExtractedJobSections, value: string) {
    if (section === 'applicationInstructions') {
      output.applicationInstructions = [output.applicationInstructions, value].filter(Boolean).join('\n');
      return;
    }
    output[section].push(value);
  }
}
