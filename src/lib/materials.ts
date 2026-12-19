import type { Material } from './rules';

export interface Prediction {
  className: string;
  probability: number;
}

export type SafetyAlertType = 'weapon' | 'biohazard' | null;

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

const MATERIALS = new Set<Material>([
  'plastic_bottle',
  'glass',
  'cardboard',
  'paper',
  'metal',
  'food',
  'battery',
  'unknown',
]);

const MATERIAL_ALIASES: Record<string, Material> = {
  plastic_container: 'plastic_bottle',
  plastic_packaging: 'plastic_bottle',
  glass_bottle: 'glass',
  glass_jar: 'glass',
  cardboard_box: 'cardboard',
  corrugated_cardboard: 'cardboard',
  paperboard: 'cardboard',
  newspaper: 'paper',
  paper_sheet: 'paper',
  aluminum_can: 'metal',
  aluminium_can: 'metal',
  aerosol_can: 'metal',
  spray_can: 'metal',
  pressurized_can: 'metal',
  pressurised_can: 'metal',
  tin_can: 'metal',
  metal_foil: 'metal',
  food_scraps: 'food',
  organic_waste: 'food',
  produce: 'food',
  lithium_battery: 'battery',
};

export interface ModelWasteResult {
  material: Material;
  confidence: number;
  description: string;
  reasoning: string;
}

const text = (input: unknown) => (typeof input === 'string' ? input.trim().slice(0, 240) : '');

function confidenceValue(input: unknown): number {
  let value: number;
  let percent = false;
  if (typeof input === 'number') {
    value = input;
  } else if (typeof input === 'string') {
    const match = input.trim().match(/^(\d+(?:\.\d+)?)\s*(%)?$/);
    if (!match) return 0;
    value = Number(match[1]);
    percent = Boolean(match[2]);
  } else {
    return 0;
  }
  if (!Number.isFinite(value) || value < 0 || value > 100) return 0;
  const normalized = percent || value > 1 ? value / 100 : value;
  return Math.max(0, Math.min(1, normalized));
}

function materialValue(input: unknown): Material {
  if (typeof input !== 'string') return 'unknown';
  const normalized = input.trim().toLowerCase().replace(/[ -]+/g, '_');
  if (MATERIALS.has(normalized as Material)) return normalized as Material;
  return MATERIAL_ALIASES[normalized] ?? 'unknown';
}

function materialFromDescription(description: string): Material {
  const value = description.toLowerCase();
  if (/\b(battery|batteries|lithium[- ]ion|electronic device|e-waste)\b/.test(value)) {
    return 'battery';
  }
  if (/\b(cardboard|corrugated|paperboard|shipping box|pizza box)\b/.test(value)) {
    return 'cardboard';
  }
  if (/\b(glass|jar)\b/.test(value)) return 'glass';
  if (/\b(paper|newspaper|envelope|leaflet)\b/.test(value)) return 'paper';
  if (/\b(plastic|pet bottle|hdpe)\b/.test(value)) return 'plastic_bottle';
  if (/\b(metal|aluminum|aluminium|steel|tin|can)\b/.test(value)) return 'metal';
  if (/\b(food|fruit|vegetable|leftover|scrap)\b/.test(value)) return 'food';
  return 'unknown';
}

function unstructuredResult(response: string): ModelWasteResult {
  const answer = response.trim().slice(0, 240);
  const echoesDefinition = /^\s*(?:cardboard|paper|plastic|glass|metal)\s+means\b/i.test(answer);
  const depictsAnItem = /\b(drawing of|picture of|illustration of|toy|craft)\b/i.test(answer);
  const material =
    depictsAnItem || echoesDefinition ? 'unknown' : materialFromDescription(answer);
  return {
    material,
    confidence: material === 'unknown' ? 0 : 0.65,
    description: answer,
    reasoning:
      material === 'unknown'
        ? echoesDefinition
          ? 'The model repeated a general definition instead of describing the photo.'
          : 'The model did not identify a material clearly enough to map it to disposal guidance.'
        : 'The material was mapped from the model’s plain-language description.',
  };
}

export function parseModelResponse(response: string): ModelWasteResult {
  const start = response.indexOf('{');
  const end = response.lastIndexOf('}');
  if (start < 0 || end <= start) {
    const materialLine = response.match(/(?:^|\n|;)\s*(?:material|category)\s*[:=]\s*([a-z_ -]+?)(?=\s*(?:;|\n|$))/im);
    const confidenceLine = response.match(
      /(?:^|\n|;)\s*confidence\s*[:=]\s*(\d+(?:\.\d+)?\s*%?)(?=\s*(?:;|\n|$))/im
    );
    const descriptionLine = response.match(/(?:^|\n|;)\s*description\s*[:=]\s*(.+?)(?=\s*(?:;|\n|$))/im);
    const reasoningLine = response.match(/(?:^|\n|;)\s*(?:reason|reasoning)\s*[:=]\s*(.+?)(?=\s*(?:;|\n|$))/im);

    if (!materialLine) return unstructuredResult(response);

    const description = text(descriptionLine?.[1]);
    const reasoning = text(reasoningLine?.[1]);
    const proposedMaterial = materialValue(materialLine[1]);
    const confidence = confidenceValue(confidenceLine?.[1]);
    const acceptedMaterial =
      proposedMaterial !== 'unknown' && confidence >= minimumConfidence(proposedMaterial)
        ? proposedMaterial
        : 'unknown';
    return {
      material: acceptedMaterial,
      confidence: acceptedMaterial === 'unknown' ? Math.min(confidence, 0.49) : confidence,
      description,
      reasoning,
    };
  }

  try {
    const parsed: unknown = JSON.parse(response.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid model response');
    const value = parsed as Record<string, unknown>;
    const confidence = confidenceValue(value.confidence);
    const description = text(value.description);
    const reasoning = text(value.reasoning);
    const material = materialValue(value.material);
    const acceptedMaterial =
      material !== 'unknown' && confidence >= minimumConfidence(material) ? material : 'unknown';

    return {
      material: acceptedMaterial,
      confidence: acceptedMaterial === 'unknown' ? Math.min(confidence, 0.49) : confidence,
      description,
      reasoning,
    };
  } catch {
    return unstructuredResult(response);
  }
}

function minimumConfidence(material: Material): number {
  return material === 'battery' ? 0.65 : 0.4;
}

export function detectSafetyAlert(_preds: Prediction[]): SafetyAlert | null {
  return null;
}

export function toMaterial(preds: Prediction[]): { material: Material; confidence: number } {
  if (preds.length === 0) return { material: 'unknown', confidence: 0 };
  const inferMaterial = (label: string): Material | undefined => {
    const exact = PROMPT_TO_MATERIAL[label];
    if (exact) return exact;
    const prefixed = Object.entries(PROMPT_TO_MATERIAL).find(([prompt]) => label.startsWith(`${prompt} —`));
    if (prefixed) return prefixed[1];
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
    const describesDepiction = /\b(drawing|illustration|printed picture|toy|craft|model)\b/.test(text);
    return (text.includes('unknown') || text.includes('unrecognized')) &&
      (!inferMaterial(text) || describesDepiction)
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
  if (ranked.length === 0) return { material: 'unknown', confidence: unknownScore };

  const top = ranked[0];
  const second = ranked[1]?.probability ?? 0;
  const margin = top.probability - second;
  if (
    unknownScore >= top.probability ||
    top.probability < minimumConfidence(top.material) ||
    margin < 0.12
  ) {
    return { material: 'unknown', confidence: top.probability };
  }

  return { material: top.material, confidence: top.probability };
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
