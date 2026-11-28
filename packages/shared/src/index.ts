import { z } from 'zod'
export * from './workout-analytics.js'
export * from './set-volume.js'

// ─────────────────────────────────────────────
// ENUMS
// ─────────────────────────────────────────────

export const RoleSchema = z.enum(['ATHLETE', 'TRAINER', 'ADMIN'])
export type Role = z.infer<typeof RoleSchema>

export const TrainingGoalSchema = z.enum([
  'HYPERTROPHY',
  'STRENGTH',
  'FAT_LOSS',
  'ENDURANCE',
  'HEALTH',
  'PERFORMANCE',
])
export type TrainingGoal = z.infer<typeof TrainingGoalSchema>

export const SetTypeSchema = z.enum(['WORKING', 'WARMUP', 'FEEDER'])
export type SetType = z.infer<typeof SetTypeSchema>

export const SetTechniqueSchema = z.enum([
  'NONE',
  'DROP_SET',
  'BACK_OFF',
  'REST_PAUSE',
  'CLUSTER_SET',
  'MUSCLE_ROUND',
  'MYOREP',
  'WARMUP',
  'FEEDER',
  'BISET',
  'SUPERSET',
])
export type SetTechnique = z.infer<typeof SetTechniqueSchema>

export const MuscleGroupSchema = z.enum([
  'CHEST',
  'BACK',
  'SHOULDERS',
  'BICEPS',
  'TRICEPS',
  'FOREARMS',
  'QUADS',
  'HAMSTRINGS',
  'GLUTES',
  'CALVES',
  'ABS',
  'FULL_BODY',
  'OTHER',
])
export type MuscleGroup = z.infer<typeof MuscleGroupSchema>

export const DietGoalSchema = z.enum(['BULK', 'CUT', 'MAINTENANCE', 'RECOMP', 'HEALTH'])
export type DietGoal = z.infer<typeof DietGoalSchema>

// ─────────────────────────────────────────────
// USER
// ─────────────────────────────────────────────

export const UserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  role: RoleSchema,
  isActive: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type User = z.infer<typeof UserSchema>

export const CreateUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).optional(),
  role: RoleSchema.default('ATHLETE'),
})
export type CreateUserInput = z.infer<typeof CreateUserSchema>

// ─────────────────────────────────────────────
// PROFILE
// ─────────────────────────────────────────────

export const ProfileSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  name: z.string().min(1),
  avatar: z.string().url().nullable(),
  bio: z.string().nullable(),
  birthDate: z.coerce.date().nullable(),
  sex: z.enum(['male', 'female', 'other']).nullable(),
  weightKg: z.number().positive().nullable(),
  heightCm: z.number().positive().nullable(),
  goal: TrainingGoalSchema.nullable(),
  experience: z.enum(['beginner', 'intermediate', 'advanced']).nullable(),
  daysPerWeek: z.number().int().min(1).max(7).nullable(),
  isPrivate: z.boolean(),
  gymName: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type Profile = z.infer<typeof ProfileSchema>

export const CreateProfileSchema = z.object({
  name: z.string().min(1),
  birthDate: z.coerce.date().optional(),
  sex: z.enum(['male', 'female', 'other']).optional(),
  weightKg: z.number().positive().optional(),
  heightCm: z.number().positive().optional(),
  goal: TrainingGoalSchema.optional(),
  experience: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
  daysPerWeek: z.number().int().min(1).max(7).optional(),
})
export type CreateProfileInput = z.infer<typeof CreateProfileSchema>

// ─────────────────────────────────────────────
// POST MEDIA (workout post carousel)
// ─────────────────────────────────────────────

export const POST_MEDIA_MAX_ITEMS = 5
export const POST_VIDEO_MAX_DURATION_SEC = 60
export const POST_CONTENT_MAX_CHARS = 500

export const PostMediaTypeSchema = z.enum(['IMAGE', 'VIDEO'])
export type PostMediaType = z.infer<typeof PostMediaTypeSchema>

export const PostMediaItemSchema = z
  .object({
    type: PostMediaTypeSchema,
    url: z.string().url(),
    thumbnailUrl: z.string().url().optional(),
    durationSec: z.number().positive().optional(),
    order: z.number().int().min(0),
  })
  .superRefine((item, ctx) => {
    if (item.type === 'VIDEO') {
      if (item.durationSec === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['durationSec'],
          message: 'durationSec is required for VIDEO',
        })
      } else if (item.durationSec > POST_VIDEO_MAX_DURATION_SEC) {
        ctx.addIssue({
          code: 'custom',
          path: ['durationSec'],
          message: `Video must be ${POST_VIDEO_MAX_DURATION_SEC}s or shorter`,
        })
      }
    }
  })
export type PostMediaItem = z.infer<typeof PostMediaItemSchema>

export const CreatePostFromTrainingLogSchema = z.object({
  trainingLogId: z.string().min(1),
  content: z.string().max(POST_CONTENT_MAX_CHARS).optional(),
  media: z.array(PostMediaItemSchema).max(POST_MEDIA_MAX_ITEMS).optional(),
})
export type CreatePostFromTrainingLogInput = z.infer<typeof CreatePostFromTrainingLogSchema>

// Signed upload URL request for post media
export const PostMediaUploadFileTypeSchema = z.enum([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/quicktime',
])
export type PostMediaUploadFileType = z.infer<typeof PostMediaUploadFileTypeSchema>

export const POST_MEDIA_MAX_IMAGE_BYTES = 10 * 1024 * 1024 // 10MB
export const POST_MEDIA_MAX_VIDEO_BYTES = 120 * 1024 * 1024 // 120MB

export const PostMediaSignedUrlSchema = z.object({
  fileName: z.string().min(1).max(255),
  fileType: PostMediaUploadFileTypeSchema,
  postDraftId: z.string().min(1).max(64).optional(),
})
export type PostMediaSignedUrlInput = z.infer<typeof PostMediaSignedUrlSchema>

// ─────────────────────────────────────────────
// PERSONAL RECORDS (workout execution)
// ─────────────────────────────────────────────

export const PRTypeSchema = z.enum([
  'MAX_WEIGHT',
  'MAX_VOLUME',
  'BEST_1RM',
  'BEST_WEIGHT_FOR_REPS',
])
export type PRType = z.infer<typeof PRTypeSchema>

// Result returned when a working set is checked during execution.
export const SetPRResultSchema = z.object({
  isPR: z.boolean(),
  prTypes: z.array(PRTypeSchema),
  previous: z
    .object({
      maxWeightKg: z.number().nullable(),
      maxVolume: z.number().nullable(),
      best1RM: z.number().nullable(),
      bestWeightForReps: z.number().nullable(),
    })
    .optional(),
  previousBest: z.object({ weightKg: z.number(), reps: z.number() }).optional(),
})
export type SetPRResult = z.infer<typeof SetPRResultSchema>

// Per-exercise progressive-overload reference for the execution screen.
const PrevSetRefSchema = z
  .object({
    weightKg: z.number(),
    reps: z.number(),
    estimated1RM: z.number(),
  })
  .nullable()

export const ExerciseReferenceSchema = z.object({
  exerciseId: z.string(),
  hasHistory: z.boolean(),
  lastSet: PrevSetRefSchema,
  bestSet: PrevSetRefSchema,
  best1RM: z.number().nullable(),
  maxWeightKg: z.number().nullable(),
  bestWeightByReps: z.record(z.string(), z.number()),
})
export type ExerciseReference = z.infer<typeof ExerciseReferenceSchema>

/** Start a free workout (no workoutId) or a program workout session. */
export const StartSessionSchema = z.object({
  workoutId: z.string().min(1).optional(),
})
export type StartSessionInput = z.infer<typeof StartSessionSchema>

// ─────────────────────────────────────────────
// NUTRITION
// ─────────────────────────────────────────────

// Macro payload shared by foods, meal foods and daily totals. All values are
// non-negative numbers; fiber is optional/nullable because many sources omit it.
export const MacrosSchema = z.object({
  calories: z.number().nonnegative(),
  proteinG: z.number().nonnegative(),
  carbsG: z.number().nonnegative(),
  fatG: z.number().nonnegative(),
  fiberG: z.number().nonnegative().nullable(),
})
export type Macros = z.infer<typeof MacrosSchema>

// ── Food ──────────────────────────────────────

// What the per-100 macros of a food refer to. Sources publish either weight or
// volume; we never convert between the two.
export const BaseUnitSchema = z.enum(['g', 'ml'])
export type BaseUnit = z.infer<typeof BaseUnitSchema>

// How a portion was entered. 'serving' means "N times the serving the source
// published for this food" — it is only valid when the food has servingSizeG.
export const ServingUnitSchema = z.enum(['g', 'ml', 'serving'])
export type ServingUnit = z.infer<typeof ServingUnitSchema>

export const FoodSchema = z.object({
  id: z.string(),
  name: z.string(),
  brand: z.string().nullable(),
  calories: z.number(),
  proteinG: z.number(),
  carbsG: z.number(),
  fatG: z.number(),
  fiberG: z.number().nullable(),
  isCustom: z.boolean(),
  createdById: z.string().nullable(),
  sourceId: z.string().nullable(),
  // Serving published by the data source. All nullable: a food without a
  // stated serving can only be logged by weight/volume.
  baseUnit: BaseUnitSchema.nullable(),
  servingSizeG: z.number().nullable(),
  servingLabel: z.string().nullable(),
})
export type Food = z.infer<typeof FoodSchema>

// Manual custom food. Macros are always per 100g (project convention).
export const CreateFoodSchema = z.object({
  name: z.string().min(1).max(120),
  brand: z.string().max(120).optional(),
  calories: z.number().nonnegative(),
  proteinG: z.number().nonnegative(),
  carbsG: z.number().nonnegative(),
  fatG: z.number().nonnegative(),
  fiberG: z.number().nonnegative().optional(),
})
export type CreateFoodInput = z.infer<typeof CreateFoodSchema>

// A search result may come from the local DB (has an id) or from Open Food
// Facts (source = 'off', identified by sourceId, not yet persisted).
export const FoodSearchResultSchema = FoodSchema.extend({
  source: z.enum(['local', 'off']),
})
export type FoodSearchResult = z.infer<typeof FoodSearchResultSchema>

// Persist an Open Food Facts product into the local Food table.
export const CacheOffFoodSchema = z.object({
  sourceId: z.string().min(1),
})
export type CacheOffFoodInput = z.infer<typeof CacheOffFoodSchema>

// ── Nutrition plan ────────────────────────────
export const NutritionPlanSchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  goal: DietGoalSchema.nullable(),
  targetCalories: z.number().nullable(),
  targetProteinG: z.number().nullable(),
  targetCarbsG: z.number().nullable(),
  targetFatG: z.number().nullable(),
  targetWaterMl: z.number().nullable(),
  notes: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type NutritionPlan = z.infer<typeof NutritionPlanSchema>

export const CreateNutritionPlanSchema = z.object({
  name: z.string().min(1).max(120),
  goal: DietGoalSchema.optional(),
  targetCalories: z.number().nonnegative().optional(),
  targetProteinG: z.number().nonnegative().optional(),
  targetCarbsG: z.number().nonnegative().optional(),
  targetFatG: z.number().nonnegative().optional(),
  targetWaterMl: z.number().int().nonnegative().optional(),
  notes: z.string().max(1000).optional(),
})
export type CreateNutritionPlanInput = z.infer<typeof CreateNutritionPlanSchema>

export const UpdateNutritionPlanSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  goal: DietGoalSchema.nullable().optional(),
  targetCalories: z.number().nonnegative().nullable().optional(),
  targetProteinG: z.number().nonnegative().nullable().optional(),
  targetCarbsG: z.number().nonnegative().nullable().optional(),
  targetFatG: z.number().nonnegative().nullable().optional(),
  targetWaterMl: z.number().int().nonnegative().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
})
export type UpdateNutritionPlanInput = z.infer<typeof UpdateNutritionPlanSchema>

// ── Meal ──────────────────────────────────────
export const MealSchema = z.object({
  id: z.string(),
  nutritionPlanId: z.string(),
  name: z.string(),
  order: z.number().int(),
  targetTimeHour: z.number().int().nullable(),
})
export type Meal = z.infer<typeof MealSchema>

export const CreateMealSchema = z.object({
  name: z.string().min(1).max(80),
  targetTimeHour: z.number().int().min(0).max(23).optional(),
})
export type CreateMealInput = z.infer<typeof CreateMealSchema>

export const UpdateMealSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  targetTimeHour: z.number().int().min(0).max(23).nullable().optional(),
})
export type UpdateMealInput = z.infer<typeof UpdateMealSchema>

// Full ordered list of meal ids in their new order.
export const ReorderMealsSchema = z.object({
  mealIds: z.array(z.string().min(1)).min(1),
})
export type ReorderMealsInput = z.infer<typeof ReorderMealsSchema>

// ── Meal food ─────────────────────────────────
// Serving fields always travel as a pair — a unit without a count (or the
// reverse) cannot be rendered back to the user. Omitting both keeps the
// original gram-only behaviour.
const bothOrNeitherServing = (v: { servingUnit?: unknown; servingQuantity?: unknown }): boolean =>
  (v.servingUnit === undefined) === (v.servingQuantity === undefined)
const servingPairMessage = { message: 'servingUnit and servingQuantity must be sent together' }

export const AddMealFoodSchema = z.object({
  foodId: z.string().min(1),
  quantityG: z.number().positive(),
  isCooked: z.boolean().optional(),
  servingUnit: ServingUnitSchema.optional(),
  servingQuantity: z.number().positive().optional(),
}).refine(bothOrNeitherServing, servingPairMessage)
export type AddMealFoodInput = z.infer<typeof AddMealFoodSchema>

export const UpdateMealFoodSchema = z.object({
  quantityG: z.number().positive().optional(),
  isCooked: z.boolean().optional(),
  servingUnit: ServingUnitSchema.optional(),
  servingQuantity: z.number().positive().optional(),
}).refine(bothOrNeitherServing, servingPairMessage)
export type UpdateMealFoodInput = z.infer<typeof UpdateMealFoodSchema>

// A meal food resolved with the food record and macros for the logged quantity.
export const MealFoodSchema = z.object({
  id: z.string(),
  mealId: z.string(),
  foodId: z.string(),
  quantityG: z.number(),
  isCooked: z.boolean(),
  // How the portion was entered. null on rows logged before serving units
  // existed — those read as plain grams.
  servingUnit: ServingUnitSchema.nullable(),
  servingQuantity: z.number().nullable(),
  food: FoodSchema,
  macros: MacrosSchema,
})
export type MealFood = z.infer<typeof MealFoodSchema>

// ── Daily execution ───────────────────────────
export const DailyMealSchema = z.object({
  mealId: z.string(),
  name: z.string(),
  order: z.number().int(),
  targetTimeHour: z.number().int().nullable(),
  isCompleted: z.boolean(),
  completedAt: z.coerce.date().nullable(),
  foods: z.array(MealFoodSchema),
  plannedMacros: MacrosSchema,
})
export type DailyMeal = z.infer<typeof DailyMealSchema>

export const DailyTotalsSchema = z.object({
  targetCalories: z.number().nullable(),
  consumedCalories: z.number(),
  targetProteinG: z.number().nullable(),
  consumedProteinG: z.number(),
  targetCarbsG: z.number().nullable(),
  consumedCarbsG: z.number(),
  targetFatG: z.number().nullable(),
  consumedFatG: z.number(),
  completedMeals: z.number().int(),
  totalMeals: z.number().int(),
  adherencePercent: z.number(),
})
export type DailyTotals = z.infer<typeof DailyTotalsSchema>

export const DailyExecutionSchema = z.object({
  date: z.string(), // YYYY-MM-DD
  plan: NutritionPlanSchema.nullable(),
  meals: z.array(DailyMealSchema),
  totals: DailyTotalsSchema,
})
export type DailyExecution = z.infer<typeof DailyExecutionSchema>

// ── Free logging ──────────────────────────────
// Meals logged straight onto a day, with no plan behind them. These never
// touch adherence: DailyTotals above answers "did I follow the plan", the
// totals below answer "what did I eat".

export const LoggedMealSourceSchema = z.enum(['MANUAL', 'FROM_PLAN', 'BARCODE', 'SUGGESTION'])
export type LoggedMealSource = z.infer<typeof LoggedMealSourceSchema>

// YYYY-MM-DD. Day selection is explicit everywhere so back-filling yesterday
// is the same call as logging today.
export const DateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')

export const CreateLoggedMealSchema = z.object({
  date: DateOnlySchema.optional(), // defaults to today
  name: z.string().min(1).max(80),
  timeMinutes: z.number().int().min(0).max(1439).optional(),
  isCheat: z.boolean().optional(),
  notes: z.string().max(1000).optional(),
})
export type CreateLoggedMealInput = z.infer<typeof CreateLoggedMealSchema>

export const UpdateLoggedMealSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  timeMinutes: z.number().int().min(0).max(1439).nullable().optional(),
  isCheat: z.boolean().optional(),
  notes: z.string().max(1000).nullable().optional(),
})
export type UpdateLoggedMealInput = z.infer<typeof UpdateLoggedMealSchema>

export const AddLoggedMealFoodSchema = z.object({
  foodId: z.string().min(1),
  quantityG: z.number().positive(),
  isCooked: z.boolean().optional(),
  servingUnit: ServingUnitSchema.optional(),
  servingQuantity: z.number().positive().optional(),
}).refine(bothOrNeitherServing, servingPairMessage)
export type AddLoggedMealFoodInput = z.infer<typeof AddLoggedMealFoodSchema>

export const UpdateLoggedMealFoodSchema = z.object({
  quantityG: z.number().positive().optional(),
  isCooked: z.boolean().optional(),
  servingUnit: ServingUnitSchema.optional(),
  servingQuantity: z.number().positive().optional(),
}).refine(bothOrNeitherServing, servingPairMessage)
export type UpdateLoggedMealFoodInput = z.infer<typeof UpdateLoggedMealFoodSchema>

export const LoggedMealFoodSchema = z.object({
  id: z.string(),
  loggedMealId: z.string(),
  foodId: z.string(),
  quantityG: z.number(),
  isCooked: z.boolean(),
  servingUnit: ServingUnitSchema.nullable(),
  servingQuantity: z.number().nullable(),
  food: FoodSchema,
  macros: MacrosSchema,
})
export type LoggedMealFood = z.infer<typeof LoggedMealFoodSchema>

export const LoggedMealSchema = z.object({
  id: z.string(),
  name: z.string(),
  order: z.number().int(),
  timeMinutes: z.number().int().nullable(),
  source: LoggedMealSourceSchema,
  sourceMealId: z.string().nullable(),
  isCheat: z.boolean(),
  notes: z.string().nullable(),
  foods: z.array(LoggedMealFoodSchema),
  macros: MacrosSchema,
})
export type LoggedMeal = z.infer<typeof LoggedMealSchema>

// What was eaten on a day, independent of any plan.
export const FreeLogTotalsSchema = z.object({
  calories: z.number(),
  proteinG: z.number(),
  carbsG: z.number(),
  fatG: z.number(),
  fiberG: z.number().nullable(),
  totalMeals: z.number().int(),
  totalFoods: z.number().int(),
})
export type FreeLogTotals = z.infer<typeof FreeLogTotalsSchema>

export const DailyFreeLogSchema = z.object({
  date: z.string(), // YYYY-MM-DD
  meals: z.array(LoggedMealSchema),
  totals: FreeLogTotalsSchema,
})
export type DailyFreeLog = z.infer<typeof DailyFreeLogSchema>

// ─────────────────────────────────────────────
// API RESPONSES
// ─────────────────────────────────────────────

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
})
export type ApiError = z.infer<typeof ApiErrorSchema>

// ─────────────────────────────────────────────
// SOCIAL (feed, likes, comments, follows, notifications)
// ─────────────────────────────────────────────

export const COMMENT_MAX_CHARS = 500
export const FEED_PAGE_SIZE = 10
export const FEED_MAX_PAGE_SIZE = 30

/** Which slice of the feed to read. `following` is the default social feed. */
export const FeedScopeSchema = z.enum(['following', 'discover'])
export type FeedScope = z.infer<typeof FeedScopeSchema>

/**
 * Keyset pagination: `cursor` is the id of the last post of the previous page.
 * Keyset (not offset) so a post published mid-scroll can't shift the window and
 * duplicate or skip rows.
 */
export const FeedQuerySchema = z.object({
  scope: FeedScopeSchema.default('following'),
  limit: z.coerce.number().int().min(1).max(FEED_MAX_PAGE_SIZE).default(FEED_PAGE_SIZE),
  cursor: z.string().min(1).optional(),
})
export type FeedQuery = z.infer<typeof FeedQuerySchema>

export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).optional(),
})
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>

export const UserSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(60),
  limit: z.coerce.number().int().min(1).max(30).default(20),
})
export type UserSearchQuery = z.infer<typeof UserSearchQuerySchema>

export const CreateCommentSchema = z.object({
  content: z.string().trim().min(1).max(COMMENT_MAX_CHARS),
})
export type CreateCommentInput = z.infer<typeof CreateCommentSchema>

export const SocialUserSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  avatar: z.string().nullable(),
  role: RoleSchema,
})
export type SocialUser = z.infer<typeof SocialUserSchema>

/** Counters + the viewer's own relationship to the post, resolved server-side. */
export const PostSocialSchema = z.object({
  likeCount: z.number().int(),
  commentCount: z.number().int(),
  isLiked: z.boolean(),
  isMine: z.boolean(),
})
export type PostSocial = z.infer<typeof PostSocialSchema>

export const CommentSchema = z.object({
  id: z.string(),
  postId: z.string(),
  content: z.string(),
  createdAt: z.string(),
  user: SocialUserSchema,
  isMine: z.boolean(),
})
export type Comment = z.infer<typeof CommentSchema>

export const SocialProfileSchema = z.object({
  id: z.string(),
  role: RoleSchema,
  name: z.string().nullable(),
  avatar: z.string().nullable(),
  bio: z.string().nullable(),
  gymName: z.string().nullable(),
  isPrivate: z.boolean(),
  isMe: z.boolean(),
  isFollowing: z.boolean(),
  followsMe: z.boolean(),
  /** False when a private profile is viewed by someone who does not follow it. */
  canViewPosts: z.boolean(),
  counts: z.object({
    posts: z.number().int(),
    followers: z.number().int(),
    following: z.number().int(),
  }),
})
export type SocialProfile = z.infer<typeof SocialProfileSchema>

export const NotificationTypeSchema = z.enum(['like', 'comment', 'follow'])
export type NotificationType = z.infer<typeof NotificationTypeSchema>

export const SocialNotificationSchema = z.object({
  id: z.string(),
  type: NotificationTypeSchema,
  isRead: z.boolean(),
  createdAt: z.string(),
  actor: SocialUserSchema.nullable(),
  postId: z.string().nullable(),
  preview: z.string().nullable(),
})
export type SocialNotification = z.infer<typeof SocialNotificationSchema>
