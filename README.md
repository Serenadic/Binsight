# Binsight

On-device waste sorting and local disposal guidance, built as an installable browser app for the hackathon.

Binsight uses Transformers.js to run a local vision-language model in the browser. Higher-memory devices use `HuggingFaceTB/SmolVLM-500M-Instruct` with q4 ONNX weights; phones and devices reporting under 8 GB use `HuggingFaceTB/SmolVLM-256M-Instruct`. The app chooses automatically to reduce crashes on limited-memory devices. Model weights are downloaded and cached by the browser; photos are not sent to an inference service.

## Run locally

```bash
npm install
npm test
npm run dev
```

Open the local Vite URL, enter your city or town, upload a photo, and click **Check item**. The first run downloads the selected model; subsequent use can reuse the browser cache.

Use **Preview example** to demo the local-rule flow instantly without a photo or model inference. The sample is labeled as illustrative and is never added to your history.

## Install on your device

The deployed site is an installable web app. Use **Install app** in a supported desktop browser, **Add to Home Screen** in iOS Safari, or **Install** in Android Chrome. The service worker keeps the app shell available offline after the first visit; model weights must first be downloaded and cached while online. Inference still runs on-device.

## Tests

```bash
npm test
```

Policy and model-response parsing tests cover confident classifications, uncertain battery guesses, malformed output, and safety-alert false positives.

## How it works

- Vite + React + TypeScript
- Transformers.js loads the selected SmolVLM ONNX model from its `onnx/` folder in q4; processor and tokenizer files load from the model repository root
- The model returns a material, confidence estimate, a short description, and reasoning; uncertain results become unknown
- Unknown classifications are presented as **Needs review**, not as a disposal decision or contamination score
- `src/lib/rules.ts` + `src/data/rules.json` resolve city/town-specific disposal rules
- `src/lib/risk.ts` computes contamination risk from material, local rule, and model confidence
- Vitest checks policy decisions and model-response parsing

No backend, no API keys, and no photo uploads. Larger models use more storage, memory, and processing time; model confidence and explanations are estimates, not guarantees. Browser hardware support varies, so the app uses the smaller model on mobile and known low-memory devices.
