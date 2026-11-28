import { create } from 'zustand'
import type { SessionRecord, ExecutionExerciseRecord, ExecutionSetLogRecord } from '../lib/api'

type SessionState = {
  sessionId: string | null
  session: SessionRecord | null
  isActive: boolean
  isPaused: boolean
  startedAt: Date | null
  elapsedSeconds: number
}

type SessionActions = {
  setSession: (session: SessionRecord) => void
  updateSet: (execExId: string, setId: string, updates: Partial<ExecutionSetLogRecord>) => void
  addExercise: (exercise: ExecutionExerciseRecord) => void
  removeExercise: (execExId: string) => void
  addSet: (execExId: string, set: ExecutionSetLogRecord) => void
  removeSet: (execExId: string, setId: string) => void
  updateExerciseNotes: (execExId: string, notes: string | null) => void
  startTimer: () => void
  pauseTimer: () => void
  resumeTimer: () => void
  stopTimer: () => void
  clearSession: () => void
}

let _timerInterval: ReturnType<typeof setInterval> | null = null
// Wall-clock bookkeeping for the elapsed timer. The display is always derived
// from timestamps instead of counting ticks: JS intervals are suspended while the
// app is in the background / phone locked, so a tick counter fell behind the real
// workout time (and behind the durationMin the API computes on finish).
let _pausedAt: number | null = null
let _pausedTotalMs = 0

function computeElapsed(startedAt: Date | null): number {
  if (!startedAt) return 0
  const now = _pausedAt ?? Date.now()
  return Math.max(0, Math.floor((now - startedAt.getTime() - _pausedTotalMs) / 1000))
}

function startTicking(set: (fn: (s: SessionState) => Partial<SessionState>) => void) {
  if (_timerInterval) clearInterval(_timerInterval)
  _timerInterval = setInterval(() => {
    set(s => ({ elapsedSeconds: computeElapsed(s.startedAt) }))
  }, 1000)
}

export const useSessionStore = create<SessionState & SessionActions>((set, get) => ({
  sessionId: null,
  session: null,
  isActive: false,
  isPaused: false,
  startedAt: null,
  elapsedSeconds: 0,

  setSession: (session) => {
    const startedAt = new Date(session.startedAt)
    // New session id → fresh pause bookkeeping. Same session (refresh) keeps it.
    if (get().sessionId !== session.id) { _pausedAt = null; _pausedTotalMs = 0 }
    set({ session, sessionId: session.id, isActive: true, startedAt, elapsedSeconds: computeElapsed(startedAt) })
  },

  updateSet: (execExId, setId, updates) => {
    const session = get().session
    if (!session) return
    set({
      session: {
        ...session,
        exercises: session.exercises.map(ex =>
          ex.id !== execExId ? ex : {
            ...ex,
            sets: ex.sets.map(s => s.id !== setId ? s : { ...s, ...updates }),
          }
        ),
      },
    })
  },

  addExercise: (exercise) => {
    const session = get().session
    if (!session) return
    set({ session: { ...session, exercises: [...session.exercises, exercise] } })
  },

  removeExercise: (execExId) => {
    const session = get().session
    if (!session) return
    set({ session: { ...session, exercises: session.exercises.filter(ex => ex.id !== execExId) } })
  },

  addSet: (execExId, newSet) => {
    const session = get().session
    if (!session) return
    set({
      session: {
        ...session,
        exercises: session.exercises.map(ex =>
          ex.id !== execExId ? ex : { ...ex, sets: [...ex.sets, newSet] }
        ),
      },
    })
  },

  removeSet: (execExId, setId) => {
    const session = get().session
    if (!session) return
    set({
      session: {
        ...session,
        exercises: session.exercises.map(ex =>
          ex.id !== execExId ? ex : { ...ex, sets: ex.sets.filter(s => s.id !== setId) }
        ),
      },
    })
  },

  updateExerciseNotes: (execExId, notes) => {
    const session = get().session
    if (!session) return
    set({
      session: {
        ...session,
        exercises: session.exercises.map(ex =>
          ex.id !== execExId ? ex : { ...ex, exerciseNotes: notes }
        ),
      },
    })
  },

  startTimer: () => {
    // Re-entering the screen while paused keeps the session paused.
    if (get().isPaused) { set(s => ({ elapsedSeconds: computeElapsed(s.startedAt) })); return }
    set(s => ({ elapsedSeconds: computeElapsed(s.startedAt) }))
    startTicking(set)
  },

  pauseTimer: () => {
    if (_timerInterval) { clearInterval(_timerInterval); _timerInterval = null }
    if (_pausedAt === null) _pausedAt = Date.now()
    set(s => ({ isPaused: true, elapsedSeconds: computeElapsed(s.startedAt) }))
  },

  resumeTimer: () => {
    if (_pausedAt !== null) { _pausedTotalMs += Date.now() - _pausedAt; _pausedAt = null }
    set(s => ({ isPaused: false, elapsedSeconds: computeElapsed(s.startedAt) }))
    startTicking(set)
  },

  stopTimer: () => {
    if (_timerInterval) { clearInterval(_timerInterval); _timerInterval = null }
  },

  clearSession: () => {
    if (_timerInterval) { clearInterval(_timerInterval); _timerInterval = null }
    _pausedAt = null
    _pausedTotalMs = 0
    set({ sessionId: null, session: null, isActive: false, isPaused: false, startedAt: null, elapsedSeconds: 0 })
  },
}))
