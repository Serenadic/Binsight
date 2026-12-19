export type Decision = 'recycle' | 'conditional' | 'landfill' | 'hazardous';
export type Material =
  | 'plastic_bottle'
  | 'glass'
  | 'cardboard'
  | 'paper'
  | 'metal'
  | 'food'
  | 'battery'
  | 'unknown';

export interface Rule {
  material: Material;
  location: string;
  decision: Decision;
  reason: string;
  instruction: string;
  baseRisk: number;
}

const CITY_ALIASES: Record<string, string> = {
  sf: 'San Francisco',
  'san francisco': 'San Francisco',
  nyc: 'New York',
  'new york': 'New York',
  'new york city': 'New York',
  seattle: 'Seattle',
  austin: 'Austin',
  london: 'United Kingdom',
  toronto: 'Canada',
  vancouver: 'Canada',
  sydney: 'Australia',
  melbourne: 'Australia',
  berlin: 'Germany',
  mumbai: 'India',
  delhi: 'India',
  bengaluru: 'India',
  bangalore: 'India',
  ujjain: 'India',
};

export const COUNTRY_CODE_TO_REGION: Record<string, string> = {
  in: 'India',
  gb: 'United Kingdom',
  ca: 'Canada',
  au: 'Australia',
  de: 'Germany',
  us: 'United States',
};

export function normalizeLocation(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/,.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'General';
  if (CITY_ALIASES[cleaned]) return CITY_ALIASES[cleaned];
  for (const [alias, canonical] of Object.entries(CITY_ALIASES)) {
    if (cleaned === alias || cleaned.includes(` ${alias}`) || cleaned.includes(`${alias} `)) {
      return canonical;
    }
  }
  return input
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/,\s*$/, '')
    .split(',')[0]
    .trim() || 'General';
}

export function isKnownLocation(input: string): boolean {
  const normalized = normalizeLocation(input).toLowerCase();
  if (!normalized || normalized === 'general') return true;
  if (Object.values(CITY_ALIASES).some((canonical) => canonical.toLowerCase() === normalized)) {
    return true;
  }
  const raw = input.trim().toLowerCase().replace(/,.*$/, '').replace(/\s+/g, ' ').trim();
  if (CITY_ALIASES[raw]) return true;
  return Object.keys(CITY_ALIASES).some(
    (alias) => raw === alias || raw.includes(` ${alias}`) || raw.includes(`${alias} `)
  );
}

export function evaluate(
  material: Material,
  location: string,
  rules: Rule[],
  countryCode?: string
): Rule {
  const normalized = normalizeLocation(location);
  const region = countryCode ? COUNTRY_CODE_TO_REGION[countryCode.toLowerCase()] : undefined;

  return (
    rules.find(
      (r) => r.material === material && r.location.toLowerCase() === normalized.toLowerCase()
    ) ??
    (region
      ? rules.find(
          (r) => r.material === material && r.location.toLowerCase() === region.toLowerCase()
        )
      : undefined) ??
    rules.find((r) => r.material === material && r.location === 'General') ??
    rules.find((r) => r.material === 'unknown' && r.location === 'General') ?? {
      material: 'unknown',
      location: normalized,
      decision: 'landfill',
      reason: 'No matching disposal rule.',
      instruction: 'Check local guidance before disposing.',
      baseRisk: 60,
    }
  );
}

export function refineItemRule(rule: Rule, description: string): Rule {
  const notes = description.toLowerCase();
  const mentionsAerosol =
    /\b(aerosol|spray can|pressurized can|pressurised can)\b/.test(notes) &&
    !/\bnot\s+(?:an?\s+)?(?:aerosol|spray can)\b/.test(notes);
  if (!mentionsAerosol) return rule;

  return {
    ...rule,
    decision: 'conditional',
    reason: 'This is a metal aerosol can. A photo cannot confirm whether it is completely empty.',
    instruction:
      'Some programs accept completely empty aerosol cans. Check local guidance; do not puncture or crush a can that may still contain product.',
  };
}
