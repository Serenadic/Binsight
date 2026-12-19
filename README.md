# Binsight

On-device waste sorting and local disposal guidance, built as an installable browser app for the hackathon.

Binsight uses Transformers.js to run a local vision-language model in the browser. It uses `HuggingFaceTB/SmolVLM-500M-Instruct` with q4 ONNX weights except on devices that report 2 GB or less, which use `HuggingFaceTB/SmolVLM-256M-Instruct` to reduce memory pressure. The prompt asks the model to identify visible material from surface and structure rather than guess an object's identity from its shape or markings; unclear answers get a material-focused second look. Model weights are downloaded and cached by the browser; photos are not sent to an inference service.

## Run locally

```bash
npm install
npm test
npm run dev
```

Open the local Vite URL, enter your city or town, upload a photo, and click **Check item**. The first run downloads the selected model; subsequent use can reuse the browser cache. Uploads are decoded by the browser and resized/converted to JPEG before analysis, which supports the image formats that the browser can open (including common JPEG, PNG, WebP, GIF, AVIF, BMP, and supported HEIC/TIFF files). Animated images use the first frame. If a browser cannot decode a format, save or export it as JPG or PNG first.

Use **Run AI on real photo** to send the bundled real cardboard photograph through the same local SmolVLM inference as an upload. The photo is from the [TrashNet dataset](https://github.com/garythung/trashnet), by Gary Thung and Mindy Yang; its repository is MIT-licensed and asks users to cite the dataset. The vision model is asked a short, open-ended caption question rather than being fed a long list of examples; the app maps plain-language descriptions or structured answers to supported material streams, and retries unclear captions. Photos cannot establish hidden contents or whether an item is empty. Aerosol cans are treated as metal with conditional guidance, not automatically hazardous. **Preview rules only** is a separate illustrative, no-inference example.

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

No backend, no API keys, and no photo uploads. Larger models use more storage, memory, and processing time; model confidence and explanations are estimates, not guarantees. Browser hardware support varies, so the app uses the smaller model only when the device reports 2 GB or less.
