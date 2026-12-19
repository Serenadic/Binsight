import { describe, expect, it } from 'vitest';
import rulesJson from '../data/rules.json';
import testCasesJson from '../data/testCases.json';
import { detectSafetyAlert, parseModelResponse, toMaterial } from './materials';
import { contaminationRisk } from './risk';
import {
  evaluate,
  isKnownLocation,
  normalizeLocation,
  refineItemRule,
  type Material,
  type Rule,
} from './rules';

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

  it('maps confident model labels and rejects ambiguous classifications', () => {
    expect(
      toMaterial([
        { className: 'an unknown object or unrecognized waste — unclear photo', probability: 0.49 },
        { className: 'a plastic bottle or plastic container', probability: 0.35 },
      ])
    ).toEqual({ material: 'unknown', confidence: 0.35 });
    expect(
      toMaterial([{ className: 'an unknown object or unrecognized waste — unclear photo', probability: 0.42 }])
    ).toEqual({ material: 'unknown', confidence: 0.42 });
    expect(
      toMaterial([{ className: 'a cardboard box or pizza box — a greasy box', probability: 0.78 }])
    ).toEqual({ material: 'cardboard', confidence: 0.78 });
    expect(
      toMaterial([{ className: 'a glass bottle or glass jar', probability: 0.81 }])
    ).toEqual({ material: 'glass', confidence: 0.81 });
    expect(
      toMaterial([
        { className: 'a battery or electronic device', probability: 0.42 },
        { className: 'paper, newspaper, or envelope', probability: 0.34 },
      ])
    ).toEqual({ material: 'unknown', confidence: 0.42 });
    const describedCardboard = parseModelResponse(
      'MATERIAL: unknown\nCONFIDENCE: 0.9\nDESCRIPTION: A brown corrugated cardboard box, photographed close up.\nREASONING: Cardboard texture and folded edge are visible.'
    );
    expect(
      toMaterial([
        {
          className: `an unknown object or unrecognized waste — ${describedCardboard.description} — ${describedCardboard.reasoning}`,
          probability: describedCardboard.confidence,
        },
      ])
    ).toEqual({ material: 'cardboard', confidence: 0.49 });
    expect(
      toMaterial([
        {
          className: 'an unknown object or unrecognized waste — a drawing of a cardboard box',
          probability: 0.49,
        },
      ])
    ).toEqual({ material: 'unknown', confidence: 0.49 });
  });

  it('accepts a clear SLM classification and its explanation', () => {
    expect(
      parseModelResponse(
        '{"material":"paper","confidence":0.91,"description":"A printed leaflet is held in the foreground.","reasoning":"It is visibly paper, not a battery or weapon."}'
      )
    ).toEqual({
      material: 'paper',
      confidence: 0.91,
      description: 'A printed leaflet is held in the foreground.',
      reasoning: 'It is visibly paper, not a battery or weapon.',
    });
  });

  it('accepts the compact line format and enforces the confidence threshold', () => {
    expect(
      parseModelResponse(
        'MATERIAL: paper\nCONFIDENCE: 0.86\nDESCRIPTION: A clean paper leaflet.\nREASONING: It is a disposable paper item.'
      )
    ).toEqual({
      material: 'paper',
      confidence: 0.86,
      description: 'A clean paper leaflet.',
      reasoning: 'It is a disposable paper item.',
    });
    expect(
      parseModelResponse('MATERIAL: battery\nCONFIDENCE: 0.42\nDESCRIPTION: A pink circle.\nREASONING: Unclear.')
    ).toMatchObject({ material: 'unknown', confidence: 0.42 });
  });

  it('accepts percentage confidence from model responses', () => {
    expect(
      parseModelResponse(
        'MATERIAL: cardboard\nCONFIDENCE: 82%\nDESCRIPTION: A flat cardboard box.\nREASONING: Corrugated cardboard is visible.'
      )
    ).toEqual({
      material: 'cardboard',
      confidence: 0.82,
      description: 'A flat cardboard box.',
      reasoning: 'Corrugated cardboard is visible.',
    });
  });

  it('normalizes common object names to supported material categories', () => {
    expect(
      parseModelResponse(
        'MATERIAL: corrugated cardboard\nCONFIDENCE: 0.88\nDESCRIPTION: A shipping box.\nREASONING: Corrugated layers are visible.'
      )
    ).toMatchObject({ material: 'cardboard', confidence: 0.88 });
    expect(
      parseModelResponse(
        '{"material":"aluminum can","confidence":0.9,"description":"A metal drink can.","reasoning":"Metal surface and shape are visible."}'
      )
    ).toMatchObject({ material: 'metal', confidence: 0.9 });
    expect(
      parseModelResponse(
        '{"material":"food scraps","confidence":0.84,"description":"Vegetable peels.","reasoning":"Food scraps are visible."}'
      )
    ).toMatchObject({ material: 'food', confidence: 0.84 });
  });

  it('classifies aerosol cans as metal without claiming they are always hazardous', () => {
    expect(
      parseModelResponse(
        'MATERIAL: aerosol can\nCONFIDENCE: 0.82\nDESCRIPTION: A metal aerosol can.\nREASONING: The spray nozzle is visible; contents cannot be confirmed.'
      )
    ).toMatchObject({ material: 'metal', confidence: 0.82 });
    expect(evaluate('metal', 'General', rules).decision).toBe('recycle');
    expect(
      refineItemRule(
        evaluate('metal', 'General', rules),
        'A metal aerosol can; contents cannot be confirmed.'
      )
    ).toMatchObject({ decision: 'conditional' });
    expect(
      refineItemRule(
        evaluate('metal', 'General', rules),
        'A metal can, not an aerosol spray can.'
      ).decision
    ).toBe('recycle');
  });

  it('maps plain-language visual descriptions when the model skips the schema', () => {
    expect(parseModelResponse('A brown corrugated cardboard box with a folded edge.')).toEqual({
      material: 'cardboard',
      confidence: 0.65,
      description: 'A brown corrugated cardboard box with a folded edge.',
      reasoning: 'The material was mapped from the model’s plain-language description.',
    });
    expect(parseModelResponse('Cardboard')).toMatchObject({
      material: 'cardboard',
      confidence: 0.65,
    });
  });

  it('does not classify a repeated definition or an unrecognized free-text answer', () => {
    expect(
      parseModelResponse(
        'Cardboard means corrugated boxes and flat cardboard sheets, even when clean or photographed close up.'
      )
    ).toMatchObject({
      material: 'unknown',
      confidence: 0,
    });
    expect(parseModelResponse('I cannot tell what the image shows.')).toMatchObject({
      material: 'unknown',
      confidence: 0,
    });
  });

  it('leaves uncertain battery guesses unknown', () => {
    expect(
      parseModelResponse(
        '{"material":"battery","confidence":0.42,"description":"A pink round object","reasoning":"The item is unclear."}'
      )
    ).toEqual({
      material: 'unknown',
      confidence: 0.42,
      description: 'A pink round object',
      reasoning: 'The item is unclear.',
    });
  });

  it('uses unknown when the model response is malformed or names an unsupported material', () => {
    expect(parseModelResponse('not JSON')).toMatchObject({ material: 'unknown', confidence: 0 });
    expect(
      parseModelResponse('{"material":"weapon","confidence":0.99,"description":"A toy","reasoning":"Unclear"}')
    ).toMatchObject({ material: 'unknown', confidence: 0.49 });
  });

  it('never raises weapon or biohazard alerts from image labels', () => {
    expect(
      detectSafetyAlert([
        { className: 'a weapon, explosive device, or bomb', probability: 0.99 },
        { className: 'a normal household object or trash', probability: 0.01 },
      ])
    ).toBeNull();
  });

  it('caps confidence-adjusted contamination risk', () => {
    const battery = rules.find((rule) => rule.material === 'battery' && rule.location === 'General');
    expect(battery).toBeDefined();
    expect(contaminationRisk('battery', battery as Rule, 0.2)).toBe(100);
  });
});
