import assert from 'node:assert/strict';
import test from 'node:test';
import { listRuleCatalog } from '../server/detections.ts';
import { getFindingGuidance } from '../src/features/workspace/finding-guidance.ts';

test('every starter finding has a plain-language explanation and actionable review steps', () => {
  for (const rule of listRuleCatalog()) {
    const guide = getFindingGuidance(rule.id);
    assert.ok(guide, `${rule.id} is missing plain-language guidance`);
    assert.ok(guide.meaning.length > 20);
    assert.ok(guide.whyItMatters.length > 20);
    assert.ok(guide.nextSteps.length >= 2);
    assert.ok(guide.benignReasons.length > 0);
  }
});

test('unknown or legacy rules have no invented explanation', () => {
  assert.equal(getFindingGuidance('VC-999'), null);
  assert.equal(getFindingGuidance('unknown'), null);
});
