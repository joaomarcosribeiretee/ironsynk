import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { StartSessionSchema, SetTypeSchema, SetTechniqueSchema } from '@ironsynk/shared'
import { prisma } from '../../lib/prisma.js'
import { authMiddleware } from '../../middleware/auth.js'
import {
  estimate1RM,
  getExerciseHistory,
  detectSetPRs,
  buildExerciseReference,
  isEligibleForPR,
} from '../../lib/personal-records.js'
import { getProgramAccess } from '../../lib/program-access.js'
import { computeSessionTotals } from '../../lib/session-volume.js'

const EXERCISE_SELECT = {
  id: true, name: true, muscleGroup: true, equipment: true, gifUrl: true, videoUrl: true,
} as const

const SET_SELECT = {
  id: true, trainingLogId: true, executionExerciseId: true, exerciseId: true,
  setNumber: true, order: true, setType: true, technique: true, techniqueConfig: true,
  repsCompleted: true, weightKg: true, isChecked: true, checkedAt: true,
  isPersonalRecord: true, notes: true, plannedSetId: true,
} as const

const EXEC_EX_INCLUDE = {
  exercise: { select: EXERCISE_SELECT },
  setLogs: { select: SET_SELECT, orderBy: { order: 'asc' as const } },
} as const

// ─── Helpers ──────────────────────────────────────────────────────────────────

function initExecTechConfig(technique: string, cfg: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!cfg) return null
  switch (technique) {
    case 'REST_PAUSE': {
      const count = (cfg['failurePoints'] as number) ?? 3
      return {
        failurePoints: count,
        restBetweenSeconds: (cfg['restBetweenSeconds'] as number) ?? 15,
        // index 0 = main set, indices 1..count = failure blocks
        execPoints: Array.from({ length: count + 1 }, () => ({ reps: null, weightKg: null, checked: false })),
      }
    }
    case 'CLUSTER_SET': {
      const blocks = (cfg['blocks'] as number) ?? 4
      const repsPerBlock = (cfg['repsPerBlock'] as number) ?? 5
      return {
        blocks,
        repsPerBlock,
        restBetweenSeconds: (cfg['restBetweenSeconds'] as number) ?? 15,
        // weight is shared (setLog.weightKg); blocks only track reps
        execBlocks: Array.from({ length: blocks }, () => ({ reps: null, weightKg: null, checked: false })),
      }
    }
    case 'MUSCLE_ROUND': {
      const blocks = (cfg['blocks'] as number) ?? 6
      const repsPerBlock = (cfg['repsPerBlock'] as number) ?? 6
      return {
        blocks,
        repsPerBlock,
        restBetweenSeconds: (cfg['restBetweenSeconds'] as number) ?? 35,
        // drop weight seeded from planning config; main weight comes from setLog.weightKg
        dropWeightKg: (cfg['dropWeightKg'] as number | null) ?? null,
        failedAtBlock: null,
        execBlocks: Array.from({ length: blocks }, () => ({ reps: null, failed: false })),
      }
    }
    case 'MYOREP': {
      return {
        activationReps: (cfg['activationReps'] as number) ?? 6,
        activationRestSeconds: (cfg['activationRestSeconds'] as number) ?? 40,
        repsPerBlock: (cfg['repsPerBlock'] as number) ?? 2,
        restBetweenSeconds: (cfg['restBetweenSeconds'] as number) ?? 20,
        weightKg: (cfg['weightKg'] as number | null) ?? null,
        execActivationReps: null,
        execMiniBlocks: [],
      }
    }
    case 'DROP_SET': {
      // drops = additional drops; total blocks = main + drops. Weights are filled
      // during execution, so they start null (no planned weight values).
      const drops = (cfg['drops'] as number) ?? 2
      const totalBlocks = drops + 1
      return {
        drops,
        execDrops: Array.from({ length: totalBlocks }, () => ({
          weightKg: null,
          reps: null,
          checked: false,
        })),
      }
    }
    default:
      return null
  }
}

async function ownerCheck(sessionId: string, userId: string) {
  const log = await prisma.trainingLog.findUnique({ where: { id: sessionId }, select: { userId: true } })
  if (!log) return { ok: false as const, status: 404 }
  if (log.userId !== userId) return { ok: false as const, status: 403 }
  return { ok: true as const }
}

// Child-resource guards. The session owner check alone is not enough: without
// these, a user could pass their own session id with someone else's set or
// exercise id and edit/delete it. Anything not belonging to the session is 404.
async function setBelongsToSession(setId: string, sessionId: string): Promise<boolean> {
  const set = await prisma.setLog.findUnique({ where: { id: setId }, select: { trainingLogId: true } })
  return set?.trainingLogId === sessionId
}

async function execExBelongsToSession(execExId: string, sessionId: string): Promise<boolean> {
  const ee = await prisma.executionExercise.findUnique({ where: { id: execExId }, select: { trainingLogId: true } })
  return ee?.trainingLogId === sessionId
}

const NOT_IN_SESSION = { error: { code: 'NOT_FOUND', message: 'Not found in this session' } } as const

// ─── Routes ───────────────────────────────────────────────────────────────────

export async function sessionRoutes(fastify: FastifyInstance): Promise<void> {

  // POST /api/v1/sessions/start
  fastify.post('/start', { preHandler: authMiddleware }, async (request, reply) => {
    const body = StartSessionSchema.parse(request.body)
    const userId = request.authUser.id

    // AuthZ before creating a log: owner or assigned athlete only (same as workout read).
    if (body.workoutId) {
      const workoutMeta = await prisma.workout.findUnique({
        where: { id: body.workoutId },
        select: { programId: true },
      })
      if (!workoutMeta) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Workout not found' } })
      }
      if (!workoutMeta.programId) {
        return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Workout has no program' } })
      }
      const access = await getProgramAccess(workoutMeta.programId, userId)
      if (access === null) {
        return reply.status(403).send({ error: { code: 'FORBIDDEN' } })
      }
    }

    let session
    try {
      session = await prisma.$transaction(async (tx) => {
        if (body.workoutId) {
          const workout = await tx.workout.findUnique({
            where: { id: body.workoutId },
            include: {
              program: { select: { name: true } },
              exercises: {
                orderBy: { order: 'asc' },
                include: { plannedSets: { orderBy: { order: 'asc' } } },
              },
            },
          })
          if (!workout) throw new Error('WORKOUT_NOT_FOUND')

          const log = await tx.trainingLog.create({
            data: {
              userId,
              workoutId: body.workoutId,
              isFreeWorkout: false,
              workoutName: workout.name,
              programName: workout.program?.name ?? null,
              startedAt: new Date(),
            },
          })

          let exOrder = 0
          for (const te of workout.exercises) {
            const execEx = await tx.executionExercise.create({
              data: {
                trainingLogId: log.id,
                exerciseId: te.exerciseId,
                trainingExId: te.id,
                order: exOrder++,
                exerciseNotes: te.notes ?? null,
              },
            })

            if (te.plannedSets.length > 0) {
              const setsData = te.plannedSets.map((ps, idx) => {
                const techCfg = initExecTechConfig(
                  ps.technique,
                  ps.techniqueConfig as Record<string, unknown> | null,
                )
                return {
                  trainingLogId: log.id,
                  executionExerciseId: execEx.id,
                  trainingExerciseId: te.id,
                  exerciseId: te.exerciseId,
                  setNumber: idx + 1,
                  order: idx,
                  setType: ps.setType,
                  technique: ps.technique,
                  techniqueConfig: (techCfg ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
                  plannedSetId: ps.id,
                  repsCompleted: 0,
                  weightKg: ps.targetWeight ?? 0,
                }
              })
              await tx.setLog.createMany({ data: setsData })
            } else {
              await tx.setLog.create({
                data: {
                  trainingLogId: log.id,
                  executionExerciseId: execEx.id,
                  trainingExerciseId: te.id,
                  exerciseId: te.exerciseId,
                  setNumber: 1,
                  order: 0,
                  repsCompleted: 0,
                  weightKg: 0,
                },
              })
            }
          }

          return log
        }

        return tx.trainingLog.create({
          data: {
            userId,
            workoutId: null,
            isFreeWorkout: true,
            workoutName: null,
            programName: null,
            startedAt: new Date(),
          },
        })
      }, { timeout: 15000 })
    } catch (err) {
      if (err instanceof Error && err.message === 'WORKOUT_NOT_FOUND') {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Workout not found' } })
      }
      throw err
    }

    const full = await prisma.trainingLog.findUnique({
      where: { id: session.id },
      include: {
        executionExercises: {
          orderBy: { order: 'asc' },
          include: EXEC_EX_INCLUDE,
        },
      },
    })
    return reply.status(201).send({ data: { sessionId: full!.id, session: mapSession(full!) } })
  })

  // GET /api/v1/sessions/:id
  fastify.get('/:id', { preHandler: authMiddleware }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })

    const session = await prisma.trainingLog.findUnique({
      where: { id },
      include: {
        executionExercises: {
          orderBy: { order: 'asc' },
          include: EXEC_EX_INCLUDE,
        },
      },
    })
    return reply.send({ data: { session: mapSession(session!) } })
  })

  // GET /api/v1/sessions/:id/references — progressive-overload history per exercise.
  // Returns, for each exercise in the session, the previous performance the user
  // should try to beat (computed from sessions finished before this one started).
  fastify.get('/:id/references', { preHandler: authMiddleware }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })

    const session = await prisma.trainingLog.findUnique({
      where: { id },
      select: { startedAt: true, executionExercises: { select: { exerciseId: true } } },
    })
    if (!session) return reply.status(404).send({ error: { code: 'NOT_FOUND' } })

    const exerciseIds = [...new Set(session.executionExercises.map((ee) => ee.exerciseId))]
    const references: Record<string, Awaited<ReturnType<typeof buildReference>>> = {}
    await Promise.all(
      exerciseIds.map(async (exId) => {
        references[exId] = await buildReference(request.authUser.id, exId, session.startedAt, id)
      }),
    )

    return reply.send({ data: { references } })
  })

  // PUT /api/v1/sessions/:id/sets/:setId
  fastify.put('/:id/sets/:setId', { preHandler: authMiddleware }, async (request, reply) => {
    const { id, setId } = request.params as { id: string; setId: string }
    const body = z.object({
      repsCompleted: z.number().int().nullable().optional(),
      weightKg: z.number().nullable().optional(),
      isChecked: z.boolean().optional(),
      notes: z.string().nullable().optional(),
      techniqueConfig: z.record(z.string(), z.unknown()).nullable().optional(),
      setType: SetTypeSchema.optional(),
      technique: SetTechniqueSchema.optional(),
    }).parse(request.body)

    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })
    if (!(await setBelongsToSession(setId, id))) return reply.status(404).send(NOT_IN_SESSION)

    const updated = await prisma.setLog.update({
      where: { id: setId },
      select: SET_SELECT,
      data: {
        ...(body.repsCompleted !== undefined && { repsCompleted: body.repsCompleted }),
        ...(body.weightKg !== undefined && { weightKg: body.weightKg }),
        ...(body.isChecked !== undefined && {
          isChecked: body.isChecked,
          checkedAt: body.isChecked ? new Date() : null,
        }),
        ...(body.notes !== undefined && { notes: body.notes }),
        ...(body.techniqueConfig !== undefined && { techniqueConfig: body.techniqueConfig as unknown as Prisma.InputJsonValue | undefined }),
        ...(body.setType !== undefined && { setType: body.setType }),
        ...(body.technique !== undefined && { technique: body.technique }),
      },
    })

    // PR check on check action — compare ONLY against historical data (working
    // sets from sessions finished before THIS session started). Never against
    // other sets in this active session, and never the first-ever entry.
    let isPR = false
    let prTypes: string[] = []
    let previousBest: { weightKg: number; reps: number } | undefined
    let prDetail: ReturnType<typeof detectSetPRs>['previous'] | undefined
    const reps = updated.repsCompleted
    const weight = updated.weightKg
    const set = { weightKg: weight ?? 0, repsCompleted: reps ?? 0, setType: updated.setType, technique: updated.technique }

    if (body.isChecked && isEligibleForPR(set)) {
      const log = await prisma.trainingLog.findUnique({ where: { id }, select: { startedAt: true } })
      if (log) {
        const history = await getExerciseHistory(prisma, request.authUser.id, updated.exerciseId, log.startedAt, id)
        const result = detectSetPRs(set, history)
        isPR = result.isPR
        prTypes = result.prTypes
        prDetail = result.previous
        if (result.previousBest) previousBest = result.previousBest
        if (isPR && !updated.isPersonalRecord) {
          await prisma.setLog.update({ where: { id: setId }, data: { isPersonalRecord: true } })
          updated.isPersonalRecord = true
        } else if (!isPR && updated.isPersonalRecord) {
          // set was edited below its historical PR — clear the stale flag
          await prisma.setLog.update({ where: { id: setId }, data: { isPersonalRecord: false } })
          updated.isPersonalRecord = false
        }
      }
    }

    return reply.send({
      data: {
        set: updated,
        isPR,
        prTypes,
        ...(prDetail ? { previous: prDetail } : {}),
        ...(previousBest ? { previousBest } : {}),
      },
    })
  })

  // POST /api/v1/sessions/:id/exercises
  fastify.post('/:id/exercises', { preHandler: authMiddleware }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = z.object({ exerciseId: z.string(), setCount: z.number().int().min(0).default(0) }).parse(request.body)

    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })

    const exercise = await prisma.exercise.findUnique({ where: { id: body.exerciseId } })
    if (!exercise) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Exercise not found' } })

    const agg = await prisma.executionExercise.aggregate({ where: { trainingLogId: id }, _max: { order: true } })
    const order = (agg._max.order ?? -1) + 1

    const execEx = await prisma.$transaction(async (tx) => {
      const ee = await tx.executionExercise.create({
        data: { trainingLogId: id, exerciseId: body.exerciseId, order },
        include: EXEC_EX_INCLUDE,
      })
      for (let i = 0; i < body.setCount; i++) {
        await tx.setLog.create({
          data: {
            trainingLogId: id,
            executionExerciseId: ee.id,
            exerciseId: body.exerciseId,
            setNumber: i + 1,
            order: i,
            repsCompleted: 0,
            weightKg: 0,
          },
        })
      }
      await tx.trainingLog.update({ where: { id }, data: { hasChanges: true } })
      return ee
    })

    // reload with sets
    const full = await prisma.executionExercise.findUnique({
      where: { id: execEx.id },
      include: EXEC_EX_INCLUDE,
    })
    return reply.status(201).send({ data: { exercise: mapExecEx(full!) } })
  })

  // DELETE /api/v1/sessions/:id/exercises/:execExId
  fastify.delete('/:id/exercises/:execExId', { preHandler: authMiddleware }, async (request, reply) => {
    const { id, execExId } = request.params as { id: string; execExId: string }

    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })
    if (!(await execExBelongsToSession(execExId, id))) return reply.status(404).send(NOT_IN_SESSION)

    await prisma.$transaction([
      prisma.setLog.deleteMany({ where: { executionExerciseId: execExId } }),
      prisma.executionExercise.delete({ where: { id: execExId } }),
      prisma.trainingLog.update({ where: { id }, data: { hasChanges: true } }),
    ])
    return reply.send({ data: { success: true } })
  })

  // POST /api/v1/sessions/:id/exercises/:execExId/sets
  fastify.post('/:id/exercises/:execExId/sets', { preHandler: authMiddleware }, async (request, reply) => {
    const { id, execExId } = request.params as { id: string; execExId: string }

    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })

    const execEx = await prisma.executionExercise.findUnique({ where: { id: execExId } })
    if (!execEx || execEx.trainingLogId !== id) return reply.status(404).send(NOT_IN_SESSION)

    const agg = await prisma.setLog.aggregate({ where: { executionExerciseId: execExId }, _max: { order: true }, _count: true })
    const newOrder = (agg._max.order ?? -1) + 1

    const set = await prisma.setLog.create({
      select: SET_SELECT,
      data: {
        trainingLogId: id,
        executionExerciseId: execExId,
        exerciseId: execEx.exerciseId,
        setNumber: agg._count + 1,
        order: newOrder,
        repsCompleted: 0,
        weightKg: 0,
      },
    })
    return reply.status(201).send({ data: { set } })
  })

  // DELETE /api/v1/sessions/:id/sets/:setId
  fastify.delete('/:id/sets/:setId', { preHandler: authMiddleware }, async (request, reply) => {
    const { id, setId } = request.params as { id: string; setId: string }

    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })
    if (!(await setBelongsToSession(setId, id))) return reply.status(404).send(NOT_IN_SESSION)

    await prisma.setLog.delete({ where: { id: setId } })
    return reply.send({ data: { success: true } })
  })

  // PUT /api/v1/sessions/:id/exercises/:execExId/notes
  fastify.put('/:id/exercises/:execExId/notes', { preHandler: authMiddleware }, async (request, reply) => {
    const { id, execExId } = request.params as { id: string; execExId: string }
    const { notes } = z.object({ notes: z.string() }).parse(request.body)

    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })
    if (!(await execExBelongsToSession(execExId, id))) return reply.status(404).send(NOT_IN_SESSION)

    await prisma.executionExercise.update({ where: { id: execExId }, data: { exerciseNotes: notes || null } })
    return reply.send({ data: { success: true } })
  })

  // POST /api/v1/sessions/:id/finish
  fastify.post('/:id/finish', { preHandler: authMiddleware }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const { applyChanges } = z.object({ applyChanges: z.boolean().default(false) }).parse(request.body)

    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })

    const session = await prisma.trainingLog.findUnique({
      where: { id },
      include: {
        executionExercises: {
          include: { setLogs: { select: SET_SELECT } },
        },
      },
    })
    if (!session) return reply.status(404).send({ error: { code: 'NOT_FOUND' } })

    const now = new Date()
    // Re-finishing a session (athlete went "back to workout" from the post screen
    // to fix a set) must not stretch the workout: keep the original finish time
    // and duration; only totals and PRs are recomputed from the edited sets.
    const finishedAt = session.finishedAt ?? now
    const durationMin = session.finishedAt && session.durationMin != null
      ? session.durationMin
      : Math.round((now.getTime() - session.startedAt.getTime()) / 60000)
    const { totalVolume, totalSets, totalValidSets } = computeSessionTotals(
      session.executionExercises.flatMap((ee) => ee.setLogs),
    )

    // Authoritative PR pass — compare each checked working set against the frozen
    // historical baseline (sessions finished before this one started). This is the
    // source of truth for SetLog.isPersonalRecord and updates the PersonalRecord
    // cache used as future baselines. Intra-session sets are never compared.
    const exerciseIds = [...new Set(session.executionExercises.map((ee) => ee.exerciseId))]
    const histByExercise = new Map<string, Awaited<ReturnType<typeof getExerciseHistory>>>()
    await Promise.all(
      exerciseIds.map(async (exId) => {
        histByExercise.set(exId, await getExerciseHistory(prisma, request.authUser.id, exId, session.startedAt, id))
      }),
    )

    const prs: Array<{ setId: string; exerciseId: string; prTypes: string[] }> = []
    // best e1RM eligible set in this session per exercise, for PersonalRecord cache
    const sessionBest = new Map<string, { weightKg: number; reps: number; e1rm: number }>()

    for (const ee of session.executionExercises) {
      const history = histByExercise.get(ee.exerciseId)!
      for (const s of ee.setLogs) {
        const set = {
          weightKg: s.weightKg ?? 0,
          repsCompleted: s.repsCompleted ?? 0,
          setType: s.setType,
          technique: s.technique,
        }
        const eligible = s.isChecked && isEligibleForPR(set)
        const result = eligible ? detectSetPRs(set, history) : null

        if (result?.isPR) prs.push({ setId: s.id, exerciseId: ee.exerciseId, prTypes: result.prTypes })

        // keep SetLog.isPersonalRecord consistent with the authoritative result
        if (result?.isPR && !s.isPersonalRecord) {
          await prisma.setLog.update({ where: { id: s.id }, data: { isPersonalRecord: true } })
        } else if (!result?.isPR && s.isPersonalRecord) {
          await prisma.setLog.update({ where: { id: s.id }, data: { isPersonalRecord: false } })
        }

        if (eligible) {
          const e1rm = estimate1RM(set.weightKg, set.repsCompleted)
          const prev = sessionBest.get(ee.exerciseId)
          if (!prev || e1rm > prev.e1rm) {
            sessionBest.set(ee.exerciseId, { weightKg: set.weightKg, reps: set.repsCompleted, e1rm })
          }
        }
      }
    }

    // Update the PersonalRecord all-time cache when this session's best beats history.
    for (const [exId, best] of sessionBest) {
      const history = histByExercise.get(exId)!
      if (best.e1rm > history.best1RM) {
        await prisma.personalRecord.upsert({
          where: { userId_exerciseId: { userId: request.authUser.id, exerciseId: exId } },
          create: { userId: request.authUser.id, exerciseId: exId, weightKg: best.weightKg, reps: best.reps, estimated1RM: best.e1rm, achievedAt: finishedAt },
          update: { weightKg: best.weightKg, reps: best.reps, estimated1RM: best.e1rm, achievedAt: finishedAt },
        })
      }
    }

    const updated = await prisma.trainingLog.update({
      where: { id },
      data: { finishedAt, durationMin, totalVolume, totalSets, totalValidSets, hasChanges: false },
      include: {
        executionExercises: {
          orderBy: { order: 'asc' },
          include: EXEC_EX_INCLUDE,
        },
      },
    })

    if (applyChanges && session.workoutId) {
      // Only the workout owner may rewrite the plan. An athlete running a program
      // prescribed by their trainer keeps the session but never mutates the plan.
      const workout = await prisma.workout.findUnique({
        where: { id: session.workoutId },
        select: { program: { select: { createdById: true } } },
      })
      if (workout?.program?.createdById === request.authUser.id) {
        await syncWorkoutFromSession(session.workoutId, id)
      }
    }

    return reply.send({ data: { session: mapSession(updated), hasChanges: session.hasChanges, prs } })
  })

  // DELETE /api/v1/sessions/:id (cancel)
  fastify.delete('/:id', { preHandler: authMiddleware }, async (request, reply) => {
    const { id } = request.params as { id: string }

    const check = await ownerCheck(id, request.authUser.id)
    if (!check.ok) return reply.status(check.status).send({ error: { code: check.status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } })

    // Cancel is for in-progress sessions only. A finished session is workout
    // history (PRs, analytics, maybe a post) and must never be wiped by cancel.
    const log = await prisma.trainingLog.findUnique({ where: { id }, select: { finishedAt: true } })
    if (log?.finishedAt) {
      return reply.status(409).send({ error: { code: 'SESSION_FINISHED', message: 'A finished workout cannot be cancelled' } })
    }

    await prisma.$transaction([
      prisma.setLog.deleteMany({ where: { trainingLogId: id } }),
      prisma.executionExercise.deleteMany({ where: { trainingLogId: id } }),
      prisma.trainingLog.delete({ where: { id } }),
    ])
    return reply.send({ data: { success: true } })
  })
}

// ─── Sync workout from session ────────────────────────────────────────────────

async function syncWorkoutFromSession(workoutId: string, sessionId: string): Promise<void> {
  const session = await prisma.trainingLog.findUnique({
    where: { id: sessionId },
    include: {
      executionExercises: {
        orderBy: { order: 'asc' },
        include: { setLogs: { orderBy: { order: 'asc' } } },
      },
    },
  })
  if (!session) return

  // Rebuild the plan from the session, but carry over everything the session
  // does not know about (target reps/weight, rest, notes, RIR/RPE, superset
  // grouping) for exercises and sets that came from the plan. Previously all of
  // it was wiped, so "save changes" after adding one exercise erased the plan.
  const existing = await prisma.trainingExercise.findMany({
    where: { workoutId },
    include: { plannedSets: true },
  })
  const teById = new Map(existing.map((te) => [te.id, te]))
  const psById = new Map(existing.flatMap((te) => te.plannedSets.map((ps) => [ps.id, ps] as const)))

  await prisma.$transaction(async (tx) => {
    // PlannedSets cascade; SetLog.trainingExerciseId is SET NULL so history stays.
    await tx.trainingExercise.deleteMany({ where: { workoutId } })

    let order = 1
    for (const ee of session.executionExercises) {
      const prev = ee.trainingExId ? teById.get(ee.trainingExId) : undefined
      const sets = ee.setLogs
      const te = await tx.trainingExercise.create({
        data: {
          workoutId,
          exerciseId: ee.exerciseId,
          order: order++,
          targetSets: sets.filter((s) => s.setType === 'WORKING').length || sets.length || 1,
          targetReps: prev?.targetReps ?? '',
          targetRIR: prev?.targetRIR ?? null,
          targetRPE: prev?.targetRPE ?? null,
          restSeconds: prev?.restSeconds ?? null,
          notes: prev?.notes ?? null,
          technique: prev?.technique ?? 'NONE',
          techniqueConfig: (prev?.techniqueConfig ?? undefined) as Prisma.InputJsonValue | undefined,
          supersetGroupId: prev?.supersetGroupId ?? null,
        },
      })
      let psOrder = 0
      for (const s of sets) {
        const prevSet = s.plannedSetId ? psById.get(s.plannedSetId) : undefined
        // Same technique as planned → keep the planned config (execution data
        // like execDrops must not leak into the plan). Changed → session config.
        const sameTechnique = prevSet && prevSet.technique === s.technique
        const techniqueConfig = sameTechnique ? prevSet.techniqueConfig : s.techniqueConfig
        const ps = await tx.plannedSet.create({
          data: {
            trainingExId: te.id,
            order: psOrder++,
            setType: s.setType,
            technique: s.technique,
            techniqueConfig: (techniqueConfig ?? undefined) as Prisma.InputJsonValue | undefined,
            targetReps: prevSet?.targetReps ?? null,
            targetWeight: prevSet?.targetWeight ?? null,
            restSeconds: prevSet?.restSeconds ?? null,
          },
        })
        // Re-point this session at the rebuilt plan so a later re-finish (or
        // history lookups) still match the plan rows.
        await tx.setLog.update({ where: { id: s.id }, data: { plannedSetId: ps.id, trainingExerciseId: te.id } })
      }
      await tx.executionExercise.update({ where: { id: ee.id }, data: { trainingExId: te.id } })
    }

    // A superset needs 2+ members; dissolve groups left with a single exercise.
    const groups = await tx.trainingExercise.groupBy({
      by: ['supersetGroupId'],
      where: { workoutId, supersetGroupId: { not: null } },
      _count: { _all: true },
    })
    const orphanGroups = groups.filter((g) => g._count._all < 2).map((g) => g.supersetGroupId!)
    if (orphanGroups.length > 0) {
      await tx.trainingExercise.updateMany({
        where: { workoutId, supersetGroupId: { in: orphanGroups } },
        data: { supersetGroupId: null, technique: 'NONE' },
      })
    }
  }, { timeout: 15000 })
}

// ─── Progressive overload references ──────────────────────────────────────────

async function buildReference(userId: string, exerciseId: string, beforeStartedAt: Date, excludeLogId: string) {
  const history = await getExerciseHistory(prisma, userId, exerciseId, beforeStartedAt, excludeLogId)
  return buildExerciseReference(exerciseId, history)
}

// ─── Mappers ──────────────────────────────────────────────────────────────────

function mapExecEx(ee: any) {
  const { setLogs, ...rest } = ee
  return { ...rest, sets: setLogs }
}

function mapSession(s: any) {
  const { executionExercises, ...rest } = s
  return { ...rest, exercises: (executionExercises ?? []).map(mapExecEx) }
}
