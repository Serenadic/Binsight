import { describe, expect, it } from 'vitest';
import rulesJson from '../data/rules.json';
import testCasesJson from '../data/testCases.json';
import { detectSafetyAlert, toMaterial } from './materials';
import { contaminationRisk } from './risk';
import { evaluate, isKnownLocation, normalizeLocation, type Material, type Rule } from './rules';

const rules = rulesJson as unknown as Rule[];
const testCases = testCasesJson as unknown as {
  material: Material;
  location: string;
  expected: string;
}[];

describe('policy rule engine', () => {
  it.each(testCases)('$material @ $location => $expected', (tc) => {
    const result = evaluate(tc.material, tc.location, rules);
    expect(result.decision).toBe(tc.expected);
  });

  it('normalizes city names and country aliases', () => {
    expect(normalizeLocation('  NYC, NY  ')).toBe('New York');
    expect(normalizeLocation('Seattle, Washington')).toBe('Seattle');
    expect(normalizeLocation('London, UK')).toBe('United Kingdom');
    expect(isKnownLocation('san francisco, ca')).toBe(true);
  });

  it('falls back to local general rules and handles unknown material', () => {
    expect(evaluate('glass', 'Sydney, Australia', rules).decision).toBe('recycle');
    expect(evaluate('unknown', 'Remote Town', rules).decision).toBe('landfill');
  });

  it('maps confident labels and rejects ambiguous waste', () => {
    expect(
      toMaterial([
        { className: 'an unknown object or unrecognized waste', probability: 0.6 },
        { className: 'a plastic bottle or plastic container', probability: 0.35 },
      ])
    ).toEqual({ material: 'unknown', confidence: 0.35 });
    expect(
      toMaterial([{ className: 'cardboard box or pizza box', probability: 0.78 }])
    ).toEqual({ material: 'cardboard', confidence: 0.78 });
    expect(
      toMaterial([{ className: 'glass bottle or glass jar', probability: 0.81 }])
    ).toEqual({ material: 'glass', confidence: 0.81 });
    expect(
      toMaterial([
        { className: 'a battery or electronic device', probability: 0.42 },
        { className: 'paper, newspaper, or envelope', probability: 0.34 },
      ])
    ).toEqual({ material: 'unknown', confidence: 0.42 });
  });

  it('ignores mental-health text in image classification', () => {
    expect(
      detectSafetyAlert([
        { className: 'self-harm, suicide, or person in distress', probability: 0.99 },
        { className: 'a normal household object or trash', probability: 0.01 },
      ])
    ).toBeNull();
  });

  it('raises safety alerts only above the normal-object baseline', () => {
    expect(
      detectSafetyAlert([
        { className: 'a weapon, explosive device, or bomb', probability: 0.72 },
        { className: 'a normal household object or trash', probability: 0.28 },
      ])?.type
    ).toBe('weapon');
    expect(
      detectSafetyAlert([
        { className: 'a weapon, explosive device, or bomb', probability: 0.3 },
        { className: 'a normal household object or trash', probability: 0.7 },
      ])
    ).toBeNull();
  });

  it('caps confidence-adjusted contamination risk', () => {
    const battery = rules.find((rule) => rule.material === 'battery' && rule.location === 'General');
    expect(battery).toBeDefined();
    expect(contaminationRisk('battery', battery as Rule, 0.2)).toBe(100);
  });
});
