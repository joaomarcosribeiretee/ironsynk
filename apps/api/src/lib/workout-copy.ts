import { randomUUID } from 'crypto'
import type { Prisma } from '@prisma/client'
import type { DbClient } from './personal-records.js'

/**
 * Deep-copy the exercises of one workout into another: every TrainingExercise
 * with its prescription fields, technique and planned sets. Superset groups are
 * re-keyed so the copy never shares a group id with the original (otherwise
 * dissolving a superset in the copy would also dissolve it in the source).
 */
export async function copyWorkoutExercises(tx: DbClient, fromWorkoutId: string, toWorkoutId: string): Promise<number> {
  const source = await tx.trainingExercise.findMany({
    where: { workoutId: fromWorkoutId },
    orderBy: { order: 'asc' },
    include: { plannedSets: { orderBy: { order: 'asc' } } },
  })

  const groupMap = new Map<string, string>()
  for (const ex of source) {
    let supersetGroupId: string | null = null
    if (ex.supersetGroupId) {
      supersetGroupId = groupMap.get(ex.supersetGroupId) ?? randomUUID()
      groupMap.set(ex.supersetGroupId, supersetGroupId)
    }
    await tx.trainingExercise.create({
      data: {
        workoutId: toWorkoutId,
        exerciseId: ex.exerciseId,
        order: ex.order,
        targetSets: ex.targetSets,
        targetReps: ex.targetReps,
        targetRIR: ex.targetRIR,
        targetRPE: ex.targetRPE,
        restSeconds: ex.restSeconds,
        notes: ex.notes,
        technique: ex.technique,
        techniqueConfig: (ex.techniqueConfig ?? undefined) as Prisma.InputJsonValue | undefined,
        supersetGroupId,
        plannedSets: {
          create: ex.plannedSets.map((ps) => ({
            order: ps.order,
            setType: ps.setType,
            technique: ps.technique,
            techniqueConfig: (ps.techniqueConfig ?? undefined) as Prisma.InputJsonValue | undefined,
            targetReps: ps.targetReps,
            targetWeight: ps.targetWeight,
            restSeconds: ps.restSeconds,
          })),
        },
      },
    })
  }
  return source.length
}
