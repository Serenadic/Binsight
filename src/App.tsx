import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import rulesJson from './data/rules.json';
import testCasesJson from './data/testCases.json';
import { searchCity, type CityResult } from './lib/citySearch';
import {
  checkSafety,
  classifyImage,
  loadModel,
  LOCAL_MODEL_ID,
  type ClassificationResult,
} from './lib/classify';
import {
  buildDisposalTip,
  detectSafetyAlert,
  toMaterial,
  type SafetyAlert,
} from './lib/materials';
import { contaminationRisk } from './lib/risk';
import {
  COUNTRY_CODE_TO_REGION,
  evaluate,
  isKnownLocation,
  normalizeLocation,
  refineItemRule,
  type Decision,
  type Material,
  type Rule,
} from './lib/rules';

const RULES = rulesJson as unknown as Rule[];
const TEST_CASES = testCasesJson as unknown as {
  material: Material;
  location: string;
  expected: string;
}[];

interface HistoryEntry {
  id: number;
  material: Material;
  city: string;
  decision: Decision;
  risk: number;
  time: string;
}

const HISTORY_KEY = 'binsight_history_v1';
const SAMPLE_PHOTO_URL = `${import.meta.env.BASE_URL}images/trashnet-cardboard.jpg`;
const MAX_IMAGE_DIMENSION = 1280;

async function normalizeImageFile(file: File): Promise<string> {
  const sourceUrl = URL.createObjectURL(file);
  let bitmap: ImageBitmap | null = null;

  try {
    let drawable: CanvasImageSource;
    let width: number;
    let height: number;

    try {
      if (typeof createImageBitmap !== 'function') {
        throw new Error('ImageBitmap decoding is unavailable');
      }
      bitmap = await createImageBitmap(file);
      drawable = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    } catch {
      const image = new Image();
      image.src = sourceUrl;
      await image.decode();
      drawable = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }

    if (!width || !height) {
      throw new Error('The selected file does not contain a decodable image.');
    }

    const scale = Math.min(1, MAX_IMAGE_DIMENSION / width, MAX_IMAGE_DIMENSION / height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser could not prepare this image.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(drawable, 0, 0, canvas.width, canvas.height);

    const jpeg = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(new Error('Your browser could not convert this image.')),
        'image/jpeg',
        0.9
      );
    });
    return URL.createObjectURL(jpeg);
  } finally {
    bitmap?.close();
    URL.revokeObjectURL(sourceUrl);
  }
}

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [demoPreview, setDemoPreview] = useState(false);
  const [samplePhoto, setSamplePhoto] = useState(false);
  const [preparingImage, setPreparingImage] = useState(false);
  const [predictions, setPredictions] = useState<ClassificationResult[]>([]);
  const [mapped, setMapped] = useState<{ material: Material; confidence: number } | null>(null);
  const [safetyAlert, setSafetyAlert] = useState<SafetyAlert | null>(null);
  const [override, setOverride] = useState<'auto' | Material>('auto');
  const [city, setCity] = useState('San Francisco');
  const [selectedCity, setSelectedCity] = useState<CityResult | null>(null);
  const [cityResults, setCityResults] = useState<CityResult[]>([]);
  const [citySearching, setCitySearching] = useState(false);
  const [cityNotFound, setCityNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scannerStatus, setScannerStatus] = useState('Loading scanner…');
  const [error, setError] = useState<string | null>(null);
  const [feedbackGiven, setFeedbackGiven] = useState<'up' | 'down' | null>(null);
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [testLog, setTestLog] = useState<string | null>(null);
  const previewObjectUrl = useRef<string | null>(null);
  const uploadSequence = useRef(0);

  useEffect(() => {
    loadModel()
      .then(() =>
        setScannerStatus(
          `On-device AI ready · SmolVLM ${LOCAL_MODEL_ID.includes('500M') ? '500M' : '256M'} q4`
        )
      )
      .catch((e) => {
        setScannerStatus('Scanner failed to load');
        setError(String(e));
      });
  }, []);

  useEffect(
    () => () => {
      if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
    },
    []
  );

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {}
  }, [history]);

  useEffect(() => {
    const q = city.trim();
    if (q.length < 2 || selectedCity?.name.toLowerCase() === q.toLowerCase()) {
      setCityResults([]);
      setCityNotFound(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setCitySearching(true);
      setCityNotFound(false);
      try {
        const results = await searchCity(q, controller.signal);
        setCityResults(results);
        if (results.length === 0) {
          setCityNotFound(!isKnownLocation(q));
        } else if (results[0].name.toLowerCase() === q.toLowerCase()) {
          setSelectedCity(results[0]);
          setCityResults([]);
        }
      } catch {
      } finally {
        setCitySearching(false);
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [city, selectedCity]);

  async function loadFile(file: File) {
    const sequence = ++uploadSequence.current;
    setPreparingImage(true);
    setError(null);
    try {
      const url = await normalizeImageFile(file);
      if (sequence !== uploadSequence.current) {
        URL.revokeObjectURL(url);
        return;
      }
      if (previewObjectUrl.current) URL.revokeObjectURL(previewObjectUrl.current);
      previewObjectUrl.current = url;
      setPreviewUrl(url);
      setDemoPreview(false);
      setSamplePhoto(false);
      setPredictions([]);
      setMapped(null);
      setSafetyAlert(null);
      setOverride('auto');
      setFeedbackGiven(null);
      setCopied(false);
    } catch (e) {
      if (sequence === uploadSequence.current) {
        setError(
          `Could not open this image in your browser. Try saving it as JPG or PNG. ${
            e instanceof Error ? e.message : String(e)
          }`
        );
      }
    } finally {
      if (sequence === uploadSequence.current) setPreparingImage(false);
    }
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.currentTarget.value = '';
    if (file) loadFile(file);
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadFile(file);
  }

  async function analyze(imageUrl = previewUrl) {
    if (!imageUrl) return;
    setDemoPreview(false);
    setBusy(true);
    setError(null);
    setFeedbackGiven(null);
    setCopied(false);
    try {
      const [preds, safetyPreds] = await Promise.all([
        classifyImage(imageUrl, 5),
        checkSafety(imageUrl),
      ]);
      const alert = detectSafetyAlert(safetyPreds);
      const m = toMaterial(preds);
      setPredictions(preds);
      setSafetyAlert(alert);
      setMapped(m);

      if (!alert && m.material !== 'unknown') {
        const evaluated = evaluate(m.material, city, RULES, selectedCity?.countryCode);
        const itemRisk = contaminationRisk(m.material, evaluated, m.confidence);
        setHistory((prev) =>
          [
            {
              id: Date.now(),
              material: m.material,
              city: selectedCity?.name ?? normalizeLocation(city),
              decision: evaluated.decision,
              risk: itemRisk,
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            },
            ...prev,
          ].slice(0, 8)
        );
      }
    } catch (e) {
      setError('Could not check image: ' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const activeMaterial: Material =
    override === 'auto' ? (mapped?.material ?? 'unknown') : override;
  const confidence = override === 'auto' ? (mapped?.confidence ?? 0) : 1;
  const explanation = predictions[0]?.className.split(' — ').slice(1).join(' — ');
  const aerosolDetected =
    !demoPreview &&
    override === 'auto' &&
    /\b(aerosol|spray can|pressurized can|pressurised can)\b/i.test(explanation ?? '') &&
    !/\bnot\s+(?:an?\s+)?(?:aerosol|spray can)\b/i.test(explanation ?? '');
  const rule = useMemo(
    () => {
      return refineItemRule(
        evaluate(activeMaterial, city, RULES, selectedCity?.countryCode),
        aerosolDetected ? explanation ?? '' : ''
      );
    },
    [activeMaterial, city, selectedCity, aerosolDetected, explanation]
  );
  const risk = contaminationRisk(activeMaterial, rule, confidence);
  const needsReview = activeMaterial === 'unknown';
  const hasResult = Boolean(mapped) || override !== 'auto' || demoPreview;
  const normalizedCity = normalizeLocation(city);
  const disposalTip = aerosolDetected
    ? 'Aerosol cans are recyclable in some programs when completely empty. This photo cannot confirm that; check local guidance and never puncture a can.'
    : buildDisposalTip(activeMaterial, confidence);
  const resolvedRegion = selectedCity
    ? COUNTRY_CODE_TO_REGION[selectedCity.countryCode.toLowerCase()] ?? rule.location
    : rule.location;

  function pickCity(item: CityResult) {
    setCity(item.name);
    setSelectedCity(item);
    setCityResults([]);
    setCityNotFound(false);
  }

  function copySummary() {
    const decision = needsReview ? 'NEEDS REVIEW' : rule.decision.toUpperCase();
    const instruction = needsReview
      ? 'Choose a material or check local guidance before disposing.'
      : rule.instruction;
    const text = `Binsight (${selectedCity?.name ?? normalizedCity}): ${activeMaterial.replace('_', ' ')} -> ${decision}. ${instruction}`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function showDemoPreview() {
    setSamplePhoto(false);
    setDemoPreview(true);
    setPredictions([
      {
        className:
          'paper, newspaper, or envelope — Example only: clean, dry paper packaging; check local acceptance rules.',
        probability: 0.92,
      },
    ]);
    setMapped({ material: 'paper', confidence: 0.92 });
    setSafetyAlert(null);
    setOverride('auto');
    setFeedbackGiven(null);
    setCopied(false);
    setError(null);
  }

  function runSamplePhoto() {
    if (previewObjectUrl.current) {
      URL.revokeObjectURL(previewObjectUrl.current);
      previewObjectUrl.current = null;
    }
    setPreviewUrl(SAMPLE_PHOTO_URL);
    setSamplePhoto(true);
    setDemoPreview(false);
    setPredictions([]);
    setMapped(null);
    setSafetyAlert(null);
    setOverride('auto');
    setFeedbackGiven(null);
    setCopied(false);
    setError(null);
    void analyze(SAMPLE_PHOTO_URL);
  }

  function runTests() {
    let passed = 0;
    let log = `Running ${TEST_CASES.length} policy tests...\n\n`;
    for (const tc of TEST_CASES) {
      const got = evaluate(tc.material, tc.location, RULES).decision;
      const ok = got === tc.expected;
      if (ok) passed++;
      log += `${ok ? 'PASS' : 'FAIL'} | ${tc.material} @ ${tc.location} -> ${got} (expected ${tc.expected})\n`;
    }
    const pct = Math.round((passed / TEST_CASES.length) * 100);
    log += `\nRESULT: ${passed}/${TEST_CASES.length} passed (${pct}%)`;
    setTestLog(log);
  }

  const recyclableCount = history.filter((h) => h.decision === 'recycle').length;
  const hazardousCount = history.filter((h) => h.decision === 'hazardous').length;

  return (
    <div className="wrap">
      <header className="app-header">
        <div>
          <h1>Binsight</h1>
          <p className="sub">A photo in. Clear, local disposal guidance out.</p>
        </div>
        <div className="local-note">
          Private on-device AI · SmolVLM {LOCAL_MODEL_ID.includes('500M') ? '500M' : '256M'} · q4
        </div>
      </header>
      <div className="grid">
        <div className="card">
          <label
            className={`drop ${dragOver ? 'drop-active' : ''}`}
            htmlFor="fileInput"
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            {previewUrl ? (
              <img src={previewUrl} alt="Selected item" />
            ) : (
              <div>
                <p className="drop-title">Drop a photo here or click to upload</p>
                <p className="drop-hint">Bottle, can, pizza box, battery, food scraps, etc.</p>
              </div>
            )}
          </label>
          <input
            id="fileInput"
            type="file"
            accept="image/*,.heic,.heif,.tif,.tiff,.bmp,.avif"
            onChange={onFile}
            disabled={busy || preparingImage}
          />
          <div className="controls">
            <label className="btn" htmlFor="fileInput">
              {preparingImage ? 'Preparing…' : 'Choose photo'}
            </label>
            <button
              className="primary"
              onClick={() => analyze()}
              disabled={!previewUrl || busy || preparingImage}
            >
              {busy ? 'Checking…' : 'Check item'}
            </button>
            <button type="button" onClick={runSamplePhoto} disabled={busy || preparingImage}>
              Run AI on real photo
            </button>
            <button type="button" onClick={showDemoPreview} disabled={busy || preparingImage}>
              Preview rules only
            </button>
          </div>
          {samplePhoto && (
            <div className="image-attribution">
              Real cardboard photo from the{' '}
              <a href="https://github.com/garythung/trashnet" target="_blank" rel="noreferrer">
                TrashNet dataset
              </a>{' '}
              (Gary Thung and Mindy Yang, MIT license).
            </div>
          )}
          <div className="status">{scannerStatus}</div>
          {preparingImage && <div className="status">Preparing image for on-device analysis…</div>}
          {error && <div className="status error">{error}</div>}

          {history.length > 0 && (
            <div className="history-section">
              <div className="history-head">
                <span>
                  Recent checks ({history.length}) · {recyclableCount} recycle · {hazardousCount} hazardous
                </span>
                <button
                  type="button"
                  className="clear-btn"
                  onClick={() => setHistory([])}
                >
                  Clear
                </button>
              </div>
              <ul className="history-list">
                {history.map((h) => (
                  <li key={h.id}>
                    <span className="hist-item">
                      {h.material.replace('_', ' ')} <small>in {h.city}</small>
                    </span>
                    <span className={`hist-badge d-${h.decision}`}>
                      {h.material === 'unknown' ? 'REVIEW' : h.decision.toUpperCase()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="card">
          <div className="row city-wrap">
            <label htmlFor="cityInput">Your city or town</label>
            <input
              id="cityInput"
              type="text"
              value={city}
              onChange={(e) => {
                setCity(e.target.value);
                setSelectedCity(null);
                setCityNotFound(false);
              }}
              placeholder="Type any city or town."
            />
            {cityResults.length > 0 && (
              <ul className="city-dropdown">
                {cityResults.map((item, idx) => (
                  <li key={`${item.displayName}-${idx}`}>
                    <button type="button" onClick={() => pickCity(item)}>
                      <strong>{item.name}</strong>
                      <span>{item.displayName}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className={`city-hint ${cityNotFound ? 'city-not-found' : ''}`}>
              {citySearching
                ? 'Searching city…'
                : cityNotFound
                  ? `City "${city.trim()}" not found — using general curbside rules.`
                  : selectedCity
                    ? `${selectedCity.displayName} · Rules: ${resolvedRegion}`
                    : rule.location === 'General' && normalizedCity !== 'General'
                      ? `Using general curbside rules for ${normalizedCity}`
                      : `Matched rules for ${rule.location}`}
            </div>
          </div>

          <div className="row">
            <label htmlFor="overrideSelect">Material</label>
            <select
              id="overrideSelect"
              value={override}
              onChange={(e) => {
                setOverride(e.target.value as 'auto' | Material);
                setSafetyAlert(null);
              }}
            >
              <option value="auto">Auto-detect</option>
              <option value="plastic_bottle">Plastic bottle</option>
              <option value="glass">Glass</option>
              <option value="cardboard">Cardboard</option>
              <option value="paper">Paper</option>
              <option value="metal">Metal</option>
              <option value="food">Food / organic</option>
              <option value="battery">Battery</option>
              <option value="unknown">Unknown</option>
            </select>
          </div>

          {safetyAlert ? (
            <div className={`safety-box s-${safetyAlert.type}`}>
              <div className="safety-title">{safetyAlert.title}</div>
              <p className="safety-msg">{safetyAlert.message}</p>
              <ul className="safety-list">
                {safetyAlert.resources.map((res) => (
                  <li key={res}>{res}</li>
                ))}
              </ul>
            </div>
          ) : (
            hasResult && (
              <div aria-live="polite">
                {demoPreview && (
                  <div className="demo-note">
                    Example preview · illustrative only, not analyzed from a photo
                  </div>
                )}
                <div className={`decision d-${needsReview ? 'conditional' : rule.decision}`}>
                  <span>{needsReview ? 'NEEDS REVIEW' : rule.decision.toUpperCase()}</span>
                  <span style={{ fontSize: '0.85rem' }}>
                    {needsReview ? 'No confirmed material' : `Contamination risk ${risk}/100`}
                  </span>
                </div>
                <div className="meta">
                  <strong>Detected:</strong>{' '}
                  {needsReview
                    ? 'unknown — choose a category to continue'
                    : `${activeMaterial.replace('_', ' ')} · estimated confidence ${Math.round(confidence * 100)}%`}
                  <br />
                  <strong>Reason:</strong>{' '}
                  {needsReview ? 'The image did not provide enough evidence to identify a physical waste item.' : rule.reason}
                </div>
                <div className="meta" style={{ marginTop: 6 }}>
                  <strong>Instruction:</strong>{' '}
                  {needsReview ? 'Select a material above or check your local council guidance before disposing.' : rule.instruction}
                </div>
                {!needsReview && (
                  <div className="risk-wrap">
                    <div className="risk-bar">
                      <div
                        className="risk-fill"
                        style={{
                          width: `${risk}%`,
                          background: risk < 35 ? '#2ea043' : risk < 65 ? '#d29922' : '#da3633',
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="tip-box">
                  <div className="tip-text">
                    <strong>Tip:</strong> {disposalTip}
                  </div>
                  <div className="feedback-actions">
                    <span>Was this right?</span>
                    <button
                      type="button"
                      className={feedbackGiven === 'up' ? 'fb-active' : ''}
                      onClick={() => setFeedbackGiven('up')}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      className={feedbackGiven === 'down' ? 'fb-active' : ''}
                      onClick={() => setFeedbackGiven('down')}
                    >
                      No
                    </button>
                    <button type="button" className="copy-btn" onClick={copySummary}>
                      {copied ? 'Copied' : 'Copy result'}
                    </button>
                  </div>
                  {feedbackGiven === 'up' && (
                    <div className="fb-note">Thanks — marked as accurate.</div>
                  )}
                  {feedbackGiven === 'down' && (
                    <div className="fb-note">
                      Got it — pick the right category in the Material dropdown above.
                    </div>
                  )}
                </div>

                {!demoPreview && override === 'auto' && explanation && (
                  <div className="labels">
                    <strong>{needsReview ? 'Unverified model notes:' : 'Model description:'}</strong>{' '}
                    {explanation}
                  </div>
                )}
              </div>
            )
          )}

          <div className="test-section">
            <button style={{ width: '100%' }} onClick={runTests}>
              Run Rule Tests ({TEST_CASES.length} cases)
            </button>
            {testLog && <div className="test-box">{testLog}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
