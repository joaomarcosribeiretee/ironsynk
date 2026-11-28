// ─────────────────────────────────────────────────────────────────────────────
// Set volume — single source of truth for API (session totals + analytics) and
// mobile (live session analytics). Dependency-free on purpose so the mobile app
// can import it without pulling zod: `@ironsynk/shared/src/set-volume`.
//
// Product rules:
// - Only checked WORKING sets count toward volume (warmup/feeder are logged only).
// - Straight sets / fixed-load techniques: weight × reps.
// - Variable-load techniques (DROP_SET, MUSCLE_ROUND) sum each block's own load.
//   Max load × total reps would inflate the number. An incomplete block log is
//   treated as unmeasured (null) instead of guessed.
// ─────────────────────────────────────────────────────────────────────────────

export interface VolumeSet {
  setType: string
  technique: string
  isChecked: boolean
  repsCompleted: number | null
  weightKg: number | null
  techniqueConfig?: unknown
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

const validWeight = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

/** Volume of a single set in kg, or null when it cannot be measured reliably. */
export function setVolume(set: Omit<VolumeSet, 'setType' | 'isChecked'>): number | null {
  if (set.technique !== 'DROP_SET' && set.technique !== 'MUSCLE_ROUND') {
    return validWeight(set.weightKg) ? set.weightKg * (set.repsCompleted ?? 0) : null
  }
  const config = asRecord(set.techniqueConfig)
  if (!config) return null
  const blocks = set.technique === 'DROP_SET' ? config['execDrops'] : config['execBlocks']
  if (!Array.isArray(blocks) || blocks.length === 0) return null
  let volume = 0
  let repsTotal = 0
  for (const [index, raw] of blocks.entries()) {
    const block = asRecord(raw)
    if (!block) return null
    const reps = block['reps']
    const failedAt = config['failedAtBlock']
    const weight = set.technique === 'DROP_SET'
      ? block['weightKg']
      : typeof failedAt === 'number' && failedAt >= 0 && index > failedAt
        ? config['dropWeightKg']
        : config['mainWeightKg']
    if (typeof reps !== 'number' || !Number.isInteger(reps) || reps <= 0 || !validWeight(weight)) return null
    volume += reps * weight
    repsTotal += reps
  }
  return repsTotal === set.repsCompleted ? volume : null
}

/** True when a set counts toward volume / valid-set totals. */
export function countsTowardVolume(set: Pick<VolumeSet, 'setType' | 'isChecked'>): boolean {
  return set.isChecked && set.setType === 'WORKING'
}

export interface SessionTotals {
  totalSets: number
  totalValidSets: number
  totalVolume: number
}

export function computeSessionTotals(sets: VolumeSet[]): SessionTotals {
  let totalSets = 0
  let totalValidSets = 0
  let totalVolume = 0

  for (const s of sets) {
    totalSets++
    if (!countsTowardVolume(s)) continue
    totalValidSets++
    totalVolume += setVolume(s) ?? 0
  }

  return { totalSets, totalValidSets, totalVolume: Math.round(totalVolume * 100) / 100 }
}
