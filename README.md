# Binsight

On-device waste sorting & local disposal guidance.

Binsight runs a quantized zero-shot CLIP model (`Xenova/clip-vit-base-patch32`, `q8`) directly in your browser via Transformers.js and ONNX Runtime, then matches the detected material against city/town curbside disposal rules.

The app keeps the model local and uses the quantized `q8` weights to reduce browser memory use. Close or low-confidence waste matches are reported as unknown instead of guessing a potentially hazardous category such as a battery.

## Run locally

```bash
npm install
npm test
npm run dev
```

Open the local Vite URL, enter your city or town, upload a photo, and click **Check item**.

## Tests

```bash
npm test
```

Policy tests: **10/10 passed (100%)**.

## How it works

- Vite + React + TypeScript
- Transformers.js + CLIP (`Xenova/clip-vit-base-patch32`, `q8`) zero-shot image classification in-browser
- `src/lib/materials.ts` maps CLIP waste prompts to material categories and rejects ambiguous matches
- `src/lib/rules.ts` + `src/data/rules.json` resolve city/town-specific disposal rules
- `src/lib/risk.ts` computes contamination risk from material, local rule, and model confidence
- Vitest checks rule decisions against `src/data/testCases.json`

No backend, no API keys, or image uploads.
