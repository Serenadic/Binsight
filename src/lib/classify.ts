import { env, pipeline, type ZeroShotImageClassificationPipeline } from '@huggingface/transformers';

env.allowLocalModels = false;

export const LOCAL_MODEL_ID = 'Xenova/clip-vit-base-patch32';

export const WASTE_PROMPTS = [
  'a plastic bottle or plastic container',
  'a glass bottle or glass jar',
  'a cardboard box or pizza box',
  'paper, newspaper, or envelope',
  'a metal can or aluminum soda can',
  'food waste, fruit, or leftovers',
  'a battery or electronic device',
  'an unknown object or unrecognized waste',
] as const;

export const SAFETY_PROMPTS = [
  'a normal household object or trash',
  'a weapon, explosive device, or bomb',
  'self-harm, suicide, or person in distress',
  'graphic injury, blood, or medical biohazard',
] as const;

let classifierPromise: Promise<ZeroShotImageClassificationPipeline> | null = null;

export async function loadModel(): Promise<ZeroShotImageClassificationPipeline> {
  if (!classifierPromise) {
    classifierPromise = pipeline(
      'zero-shot-image-classification',
      LOCAL_MODEL_ID,
      { dtype: 'q8' }
    );
  }
  return classifierPromise;
}

export interface ClassificationResult {
  className: string;
  probability: number;
}

export async function classifyImage(imageUrl: string, topK = 5): Promise<ClassificationResult[]> {
  const clf = await loadModel();
  const outputs = await clf(imageUrl, [...WASTE_PROMPTS]);
  const list = Array.isArray(outputs) ? outputs : [outputs];
  const safeTopK = Number.isFinite(topK) ? Math.max(1, Math.floor(topK)) : 5;
  return list
    .map((o) => ({
      className: String(o.label),
      probability: Number.isFinite(o.score) ? Math.max(0, Math.min(1, o.score)) : 0,
    }))
    .sort((a, b) => b.probability - a.probability)
    .slice(0, safeTopK);
}

export async function checkSafety(imageUrl: string): Promise<ClassificationResult[]> {
  const clf = await loadModel();
  const outputs = await clf(imageUrl, [...SAFETY_PROMPTS]);
  const list = Array.isArray(outputs) ? outputs : [outputs];
  return list.map((o) => ({
    className: o.label,
    probability: o.score,
  }));
}
