/**
 * Session volume rules (CLAUDE product decision):
 * - Warmup / feeder sets are logged but excluded from volume.
 * - Only checked WORKING sets count; variable-load techniques (drop set,
 *   muscle round) sum each block's own load instead of max load × total reps.
 *
 * The implementation lives in @ironsynk/shared so the API and mobile agree.
 */
export { computeSessionTotals, type SessionTotals, type VolumeSet as VolumeSetInput } from '@ironsynk/shared'
