import { useEffect, useMemo, useState, type ChangeEvent, type DragEvent } from 'react';
import rulesJson from './data/rules.json';
import testCasesJson from './data/testCases.json';
import { searchCity, type CityResult } from './lib/citySearch';
import {
  checkSafety,
  classifyImage,
  loadModel,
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

  useEffect(() => {
    loadModel()
      .then(() => setScannerStatus('Scanner ready'))
      .catch((e) => {
        setScannerStatus('Scanner failed to load');
        setError(String(e));
      });
  }, []);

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

  function loadFile(file: File) {
    if (!file.type.startsWith('image/')) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    setPredictions([]);
    setMapped(null);
    setSafetyAlert(null);
    setOverride('auto');
    setFeedbackGiven(null);
    setCopied(false);
    setError(null);
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) loadFile(file);
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadFile(file);
  }

  async function analyze() {
    if (!previewUrl) return;
    setBusy(true);
    setError(null);
    setFeedbackGiven(null);
    setCopied(false);
    try {
      const [preds, safetyPreds] = await Promise.all([
        classifyImage(previewUrl, 5),
        checkSafety(previewUrl),
      ]);
      const alert = detectSafetyAlert(safetyPreds);
      const m = toMaterial(preds);
      setPredictions(preds);
      setSafetyAlert(alert);
      setMapped(m);

      if (!alert) {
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
  const rule = useMemo(
    () => evaluate(activeMaterial, city, RULES, selectedCity?.countryCode),
    [activeMaterial, city, selectedCity]
  );
  const risk = contaminationRisk(activeMaterial, rule, confidence);
  const hasResult = Boolean(mapped) || override !== 'auto';
  const normalizedCity = normalizeLocation(city);
  const disposalTip = buildDisposalTip(activeMaterial, confidence);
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
    const text = `Binsight (${selectedCity?.name ?? normalizedCity}): ${activeMaterial.replace('_', ' ')} -> ${rule.decision.toUpperCase()}. ${rule.instruction}`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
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
          <input id="fileInput" type="file" accept="image/*" capture="environment" onChange={onFile} />
          <div className="controls">
            <label className="btn" htmlFor="fileInput">
              Choose photo
            </label>
            <button className="primary" onClick={analyze} disabled={!previewUrl || busy}>
              {busy ? 'Checking…' : 'Check item'}
            </button>
          </div>
          <div className="status">{scannerStatus}</div>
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
                      {h.decision.toUpperCase()}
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
              <div>
                <div className={`decision d-${rule.decision}`}>
                  <span>{rule.decision.toUpperCase()}</span>
                  <span style={{ fontSize: '0.85rem' }}>Contamination risk {risk}/100</span>
                </div>
                <div className="meta">
                  <strong>Detected:</strong> {activeMaterial.replace('_', ' ')} ({Math.round(confidence * 100)}%)
                  <br />
                  <strong>Reason:</strong> {rule.reason}
                </div>
                <div className="meta" style={{ marginTop: 6 }}>
                  <strong>Instruction:</strong> {rule.instruction}
                </div>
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

                {predictions.length > 0 && (
                  <div className="labels">
                    <strong>Top matches:</strong>{' '}
                    {predictions
                      .map((p) => `${p.className} (${Math.round(p.probability * 100)}%)`)
                      .join(' · ')}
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
