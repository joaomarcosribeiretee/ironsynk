/**
 * Lightweight verification for session volume rules.
 * Run: npx tsx apps/api/src/lib/session-volume.verify.ts
 */
import assert from 'node:assert/strict'
import { computeSessionTotals } from './session-volume.js'

let passed = 0
function check(name: string, fn: () => void): void {
  fn()
  passed++
  console.log(`  ok  ${name}`)
}

const set = (
  setType: string,
  opts: { isChecked?: boolean; reps?: number; weight?: number; technique?: string; techniqueConfig?: unknown } = {},
) => ({
  setType,
  technique: opts.technique ?? 'NONE',
  techniqueConfig: opts.techniqueConfig,
  isChecked: opts.isChecked ?? true,
  repsCompleted: opts.reps ?? 10,
  weightKg: opts.weight ?? 100,
})

console.log('computeSessionTotals')
check('WORKING checked counts toward volume and valid sets', () => {
  const t = computeSessionTotals([set('WORKING')])
  assert.equal(t.totalSets, 1)
  assert.equal(t.totalValidSets, 1)
  assert.equal(t.totalVolume, 1000)
})
check('WARMUP excluded from volume and valid sets', () => {
  const t = computeSessionTotals([set('WARMUP'), set('WORKING', { reps: 8, weight: 50 })])
  assert.equal(t.totalSets, 2)
  assert.equal(t.totalValidSets, 1)
  assert.equal(t.totalVolume, 400)
})
check('FEEDER excluded from volume and valid sets', () => {
  const t = computeSessionTotals([set('FEEDER', { reps: 12, weight: 40 }), set('WORKING')])
  assert.equal(t.totalValidSets, 1)
  assert.equal(t.totalVolume, 1000)
})
check('unchecked WORKING excluded from volume and valid sets', () => {
  const t = computeSessionTotals([set('WORKING', { isChecked: false })])
  assert.equal(t.totalValidSets, 0)
  assert.equal(t.totalVolume, 0)
  assert.equal(t.totalSets, 1)
})
check('zero reps or weight do not add volume but count as valid if checked WORKING', () => {
  const t = computeSessionTotals([
    set('WORKING', { reps: 0, weight: 100 }),
    set('WORKING', { reps: 5, weight: 0 }),
  ])
  assert.equal(t.totalValidSets, 2)
  assert.equal(t.totalVolume, 0)
})

check('DROP_SET sums each drop load instead of max load × total reps', () => {
  const t = computeSessionTotals([
    set('WORKING', {
      technique: 'DROP_SET', reps: 20, weight: 100,
      techniqueConfig: { execDrops: [{ reps: 8, weightKg: 100 }, { reps: 6, weightKg: 80 }, { reps: 6, weightKg: 60 }] },
    }),
  ])
  // 800 + 480 + 360 — the old max × reps rule reported 2000
  assert.equal(t.totalVolume, 1640)
})
check('MUSCLE_ROUND uses drop weight after the failure block', () => {
  const t = computeSessionTotals([
    set('WORKING', {
      technique: 'MUSCLE_ROUND', reps: 12, weight: 50,
      techniqueConfig: { mainWeightKg: 50, dropWeightKg: 40, failedAtBlock: 0, execBlocks: [{ reps: 6 }, { reps: 6 }] },
    }),
  ])
  assert.equal(t.totalVolume, 540)
})

console.log(`\n${passed} checks passed`)
