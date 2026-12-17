import type { Material, Rule } from './rules';

const MATERIAL_RISK: Record<Material, number> = {
  plastic_bottle: 15,
  glass: 10,
  cardboard: 20,
  paper: 25,
  metal: 10,
  food: 35,
  battery: 80,
  unknown: 60,
};

export function contaminationRisk(material: Material, rule: Rule, confidence: number): number {
  const safeConfidence = Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0;
  const decisionPenalty =
    rule.decision === 'hazardous' ? 10 : rule.decision === 'conditional' ? 5 : 0;
  const confPenalty =
    safeConfidence >= 0.8
      ? 0
      : safeConfidence >= 0.7
        ? 5
        : safeConfidence >= 0.5
          ? 10
          : safeConfidence >= 0.35
            ? 15
            : 25;
  const baseRisk = Number.isFinite(rule.baseRisk) ? Math.max(0, rule.baseRisk) : 60;
  return Math.min(100, Math.round(MATERIAL_RISK[material] + baseRisk + decisionPenalty + confPenalty));
}
