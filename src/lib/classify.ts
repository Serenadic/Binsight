import {
  AutoModelForVision2Seq,
  AutoProcessor,
  AutoTokenizer,
  RawImage,
  Tensor,
} from '@huggingface/transformers';
import type { Prediction } from './materials';
import { parseModelResponse } from './materials';

const MOBILE_DEVICE =
  typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const DEVICE_MEMORY_GB =
  typeof navigator !== 'undefined' && 'deviceMemory' in navigator
    ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    : undefined;

export const LOCAL_MODEL_ID =
  MOBILE_DEVICE || (DEVICE_MEMORY_GB !== undefined && DEVICE_MEMORY_GB < 8)
    ? 'HuggingFaceTB/SmolVLM-256M-Instruct'
    : 'HuggingFaceTB/SmolVLM-500M-Instruct';

export const WASTE_PROMPT = `You are a careful waste-sorting assistant. Inspect the photo and identify the main physical item only if it is clearly intended for disposal. A drawing, illustration, printed picture, toy, craft, or model is not waste just because it depicts an object or is made of paper. Never infer a battery or hazard from shape or color alone. Choose battery only when a real battery or electronic device is clearly visible. If it is not clearly disposable, choose unknown. Use only these categories: plastic_bottle, glass, cardboard, paper, metal, food, battery, unknown. Reply with exactly these four lines, with one value per line and no semicolons: MATERIAL: <one_category>\nCONFIDENCE: <number from 0 to 1>\nDESCRIPTION: <brief visible details>\nREASONING: <why it is or is not clearly disposable>. Do not add any other text.`;

const MODEL_OPTIONS = { dtype: 'q4' as const, subfolder: 'onnx' };

let modelPromise: Promise<{
  model: Awaited<ReturnType<typeof AutoModelForVision2Seq.from_pretrained>>;
  processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;
  tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
}> | null = null;

export async function loadModel() {
  if (!modelPromise) {
    modelPromise = Promise.all([
      AutoModelForVision2Seq.from_pretrained(LOCAL_MODEL_ID, MODEL_OPTIONS),
      AutoProcessor.from_pretrained(LOCAL_MODEL_ID),
      AutoTokenizer.from_pretrained(LOCAL_MODEL_ID),
    ])
      .then(([model, processor, tokenizer]) => ({ model, processor, tokenizer }))
      .catch((error: unknown) => {
        modelPromise = null;
        throw error;
      });
  }
  return modelPromise;
}

export type ClassificationResult = Prediction;

export async function classifyImage(imageUrl: string, topK = 5): Promise<ClassificationResult[]> {
  const { model, processor, tokenizer } = await loadModel();
  const image = await RawImage.fromURL(imageUrl);
  const messages = [
    {
      role: 'user',
      content: [{ type: 'image' }, { type: 'text', text: WASTE_PROMPT }],
    },
  ];
  const prompt = processor.apply_chat_template(messages, { add_generation_prompt: true });
  const inputs = await processor(prompt, image, { do_image_splitting: false });
  const output = await model.generate({ ...inputs, max_new_tokens: 120, do_sample: false });
  if (!(output instanceof Tensor)) {
    throw new Error('SmolVLM returned a non-token generation output');
  }
  const newTokens = output.slice(null, [inputs.input_ids.dims[1], null]);
  const answer = tokenizer.batch_decode(newTokens, { skip_special_tokens: true })[0] ?? '';
  const result = parseModelResponse(answer);
  const materialPrompts: Record<typeof result.material, string> = {
    plastic_bottle: 'a plastic bottle or plastic container',
    glass: 'a glass bottle or glass jar',
    cardboard: 'a cardboard box or pizza box',
    paper: 'paper, newspaper, or envelope',
    metal: 'a metal can or aluminum soda can',
    food: 'food waste, fruit, or leftovers',
    battery: 'a battery or electronic device',
    unknown: 'an unknown object or unrecognized waste',
  };
  const explanation = [result.description, result.reasoning].filter(Boolean).join(' — ');
  const prediction = {
    className: explanation ? `${materialPrompts[result.material]} — ${explanation}` : materialPrompts[result.material],
    probability: result.confidence,
  };
  const safeTopK = Number.isFinite(topK) ? Math.max(1, Math.floor(topK)) : 5;
  return [prediction].slice(0, safeTopK);
}

export async function checkSafety(_imageUrl: string): Promise<ClassificationResult[]> {
  return [];
}
