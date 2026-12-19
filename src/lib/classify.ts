import {
  AutoModelForVision2Seq,
  AutoProcessor,
  AutoTokenizer,
  RawImage,
  Tensor,
} from '@huggingface/transformers';
import type { Prediction } from './materials';
import { parseModelResponse } from './materials';

const DEVICE_MEMORY_GB =
  typeof navigator !== 'undefined' && 'deviceMemory' in navigator
    ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    : undefined;

export const LOCAL_MODEL_ID =
  DEVICE_MEMORY_GB !== undefined && DEVICE_MEMORY_GB <= 2
    ? 'HuggingFaceTB/SmolVLM-256M-Instruct'
    : 'HuggingFaceTB/SmolVLM-500M-Instruct';

export const WASTE_PROMPT =
  'Describe the main discarded item and the material visibly making it up. Base the material on surface and structure, not the item name, logo, printed marks, or outline. If you cannot see enough evidence to identify the material, say so. Use one short sentence; do not give disposal advice.';
const RECHECK_PROMPT =
  'Look closely at the largest visible surface. What physical material does its texture and structure show? Ignore logos, printed marks, and guesses about the object’s function. If the material is not visually distinguishable, say so. Answer in one short sentence.';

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
  async function ask(promptText: string, maxNewTokens: number): Promise<string> {
    const messages = [
      {
        role: 'user',
        content: [{ type: 'image' }, { type: 'text', text: promptText }],
      },
    ];
    const prompt = processor.apply_chat_template(messages, { add_generation_prompt: true });
    const inputs = await processor(prompt, image, { do_image_splitting: false });
    const output = await model.generate({
      ...inputs,
      max_new_tokens: maxNewTokens,
      do_sample: false,
    });
    if (!(output instanceof Tensor)) {
      throw new Error('SmolVLM returned a non-token generation output');
    }
    const newTokens = output.slice(null, [inputs.input_ids.dims[1], null]);
    return tokenizer.batch_decode(newTokens, { skip_special_tokens: true })[0] ?? '';
  }

  let result = parseModelResponse(await ask(WASTE_PROMPT, 48));
  if (result.material === 'unknown') {
    const rechecked = parseModelResponse(await ask(RECHECK_PROMPT, 48));
    if (rechecked.material !== 'unknown') result = rechecked;
  }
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
