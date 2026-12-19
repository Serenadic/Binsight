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

export const WASTE_PROMPT = `Describe the main physical item in the photo in ordinary words, then identify the closest material for disposal guidance. The known material streams are plastic bottle/container, glass, cardboard, paper, ordinary metal, food, battery/electronics, or unknown. Do not force unusual items into a standard stream: describe their specific item type in DESCRIPTION and say what material it appears to be. If the photo contains multiple objects or materials, describe each visible one and identify the dominant material; do not guess the whole scene from a tiny crop. Cardboard means corrugated boxes and flat cardboard sheets, even when clean or photographed close up. For aerosol/spray cans, identify the object as an aerosol can and its metal material; do not assume whether it is empty, recyclable, or hazardous from appearance alone. State that contents/emptiness cannot be confirmed visually when unclear. A drawing or printed picture is not the physical object it depicts. Reply exactly: MATERIAL: <one_category>\nCONFIDENCE: <number from 0 to 1>\nDESCRIPTION: <specific object, material, and any visible condition>\nREASONING: <visual evidence and limitations>.`;
const RECHECK_PROMPT = `Look at the whole visible item and describe what it is and what material it is made from. Categories: plastic_bottle, glass, cardboard, paper, metal, food, battery, unknown. Use the closest material but name any unusual object specifically in DESCRIPTION. A flat or close-up cardboard box is cardboard. An aerosol can is metal, but its contents or emptiness cannot be confirmed from appearance alone. For several items, name each one. Reply exactly: MATERIAL: <one_category>\nCONFIDENCE: <number from 0 to 1>\nDESCRIPTION: <specific object and material>\nREASONING: <visual evidence and uncertainty>.`;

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

  let result = parseModelResponse(await ask(WASTE_PROMPT, 120));
  if (result.material === 'unknown') {
    const rechecked = parseModelResponse(await ask(RECHECK_PROMPT, 96));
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
