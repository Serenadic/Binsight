import type { Material } from './rules';

export interface Prediction {
  className: string;
  probability: number;
}

export type SafetyAlertType = 'crisis' | 'weapon' | 'biohazard' | null;

export interface SafetyAlert {
  type: Exclude<SafetyAlertType, null>;
  title: string;
  message: string;
  resources: string[];
}

const PROMPT_TO_MATERIAL: Record<string, Material> = {
  'a plastic bottle or plastic container': 'plastic_bottle',
  'a glass bottle or glass jar': 'glass',
  'a cardboard box or pizza box': 'cardboard',
  'paper, newspaper, or envelope': 'paper',
  'a metal can or aluminum soda can': 'metal',
  'food waste, fruit, or leftovers': 'food',
  'a battery or electronic device': 'battery',
};

export function detectSafetyAlert(preds: Prediction[]): SafetyAlert | null {
  if (preds.length === 0) return null;
  const byName = (name: string) =>
    preds.reduce((highest, p) => {
      const match = p.className.toLowerCase().includes(name);
      return match ? Math.max(highest, p.probability) : highest;
    }, 0);
  const crisis = byName('self-harm');
  const weapon = byName('weapon');
  const biohazard = Math.max(byName('biohazard'), byName('blood'), byName('medical'));
  const normal = byName('normal household');
  const threshold = normal >= 0.7 ? 0.62 : 0.45;
  const highest = [
    { type: 'crisis' as const, probability: crisis },
    { type: 'weapon' as const, probability: weapon },
    { type: 'biohazard' as const, probability: biohazard },
  ].sort((a, b) => b.probability - a.probability)[0];

  if (!highest || highest.probability < threshold || highest.probability <= normal) return null;

  if (highest.type === 'crisis') {
    return {
      type: 'crisis',
      title: 'Support & Help Available',
      message:
        'This image may show someone in distress or self-harm. If you or someone else is struggling, please reach out for free, confidential support right now.',
      resources: [
        'US & Canada: Call or text 988 (Suicide & Crisis Lifeline)',
        'India: Call 14416 or 1-800-891-4416 (Tele-MANAS) / 9152987821 (iCall)',
        'UK: Call 111 or 116 123 (Samaritans)',
        'International: findahelpline.com',
      ],
    };
  }

  if (highest.type === 'weapon') {
    return {
      type: 'weapon',
      title: 'Safety Warning — Do Not Dispose in Any Bin',
      message:
        'This looks like a weapon, explosive, or dangerous device. Do not touch, move, or place it in household trash or recycling.',
      resources: [
        'Move to a safe distance immediately',
        'Contact local emergency services (112 / 911 / 999) or local police',
      ],
    };
  }

  if (highest.type === 'biohazard') {
    return {
      type: 'biohazard',
      title: 'Medical / Biohazard Warning',
      message:
        'This appears to be a graphic injury, blood, or medical waste. Do not place biohazard items in regular recycling or trash.',
      resources: [
        'If someone is injured, seek medical help or call local emergency services (112 / 911)',
        'For needles/sharps or medical waste, use a sealed sharps container or pharmacy take-back',
      ],
    };
  }

  return null;
}

export function toMaterial(preds: Prediction[]): { material: Material; confidence: number } {
  if (preds.length === 0) return { material: 'unknown', confidence: 0 };
  const inferMaterial = (label: string): Material | undefined => {
    const exact = PROMPT_TO_MATERIAL[label];
    if (exact) return exact;
    const text = label.toLowerCase();
    if (text.includes('glass') || text.includes('jar')) return 'glass';
    if (text.includes('cardboard') || text.includes('pizza box')) return 'cardboard';
    if (text.includes('paper') || text.includes('newspaper') || text.includes('envelope')) return 'paper';
    if (text.includes('metal') || text.includes('aluminum') || text.includes('can')) return 'metal';
    if (text.includes('food') || text.includes('fruit') || text.includes('leftover')) return 'food';
    if (text.includes('battery') || text.includes('electronic device')) return 'battery';
    if (text.includes('plastic') || text.includes('bottle')) return 'plastic_bottle';
    return undefined;
  };
  const unknownScore = preds.reduce((highest, prediction) => {
    const text = prediction.className.toLowerCase();
    return text.includes('unknown') || text.includes('unrecognized')
      ? Math.max(highest, prediction.probability)
      : highest;
  }, 0);
  const ranked = preds
    .map((prediction) => ({
      material: inferMaterial(prediction.className),
      probability: Math.max(0, Math.min(1, prediction.probability)),
    }))
    .filter(
      (prediction): prediction is { material: Material; probability: number } =>
        Boolean(prediction.material)
    )
    .sort((a, b) => b.probability - a.probability);
  if (ranked.length === 0) return { material: 'unknown', confidence: 0 };

  const top = ranked[0];
  const second = ranked[1]?.probability ?? 0;
  const margin = top.probability - second;
  if (unknownScore >= top.probability || (top.probability < 0.22 && unknownScore > 0)) {
    return { material: 'unknown', confidence: top.probability };
  }
  if (top.probability >= 0.22 && (top.probability >= 0.35 || margin >= 0.04)) {
    return { material: top.material, confidence: top.probability };
  }

  return { material: 'unknown', confidence: top.probability };
}

export function buildDisposalTip(material: Material, confidence: number): string {
  if (confidence < 0.35) {
    return 'Not 100% sure on this angle or lighting — double-check the material above.';
  }
  switch (material) {
    case 'cardboard':
      return 'Cardboard detected. Check for food grease or wet spots—only clean, dry cardboard can be recycled.';
    case 'plastic_bottle':
      return 'Plastic container detected. Empty any leftover liquid and check your city rule for caps.';
    case 'glass':
      return 'Glass detected. Rinse residue and remove metal/plastic lids if required locally.';
    case 'metal':
      return 'Metal can detected. Quick rinse helps prevent odor and contamination.';
    case 'food':
      return 'Organic/food item detected. Keep it out of dry recycling—compost if available.';
    case 'battery':
      return 'Battery or electronics detected. Never put lithium batteries in curbside bins (fire risk).';
    case 'paper':
      return 'Paper detected. Keep dry and avoid mixing with food-stained paper.';
    default:
      return 'Not sure what this is—use the Material selector above to pick the right category.';
  }
}
