# Binsight

On-device waste sorting & local disposal guidance.

Binsight uses the compact `onnx-community/SmolVLM-256M-Instruct` vision-language model with 4-bit weights through Transformers.js. It examines the uploaded photo, explains its material choice, and applies the selected city or town's disposal rules. Model inference runs in the browser; model weights are downloaded and cached by the browser on first use, and photos are not sent to a service.

## Run locally

```bash
npm install
npm test
npm run dev
```

Open the local Vite URL, enter your city or town, upload a photo, and click **Check item**. The first run downloads the model; subsequent use can reuse the browser cache.

## Tests

```bash
npm test
```

Policy and model-response parsing tests cover confident classifications, uncertain battery guesses, malformed output, and safety-alert false positives.

## How it works

- Vite + React + TypeScript
- Transformers.js runs SmolVLM-256M-Instruct in-browser with q4 ONNX weights
- The model returns a material, confidence estimate, a short description, and reasoning; uncertain results become unknown
- `src/lib/rules.ts` + `src/data/rules.json` resolve city/town-specific disposal rules
- `src/lib/risk.ts` computes contamination risk from material, local rule, and model confidence
- Vitest checks policy decisions and model-response parsing

No backend, no API keys, and no photo uploads. A 256M model is intentionally small for browser memory; its confidence and explanations are estimates, not guarantees.
