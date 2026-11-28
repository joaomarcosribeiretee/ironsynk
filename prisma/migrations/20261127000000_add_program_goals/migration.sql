-- Program.goals existed in schema.prisma but never had a migration (it was
-- applied with `db push`). A fresh database built from migrations failed on
-- every program create/list with P2022 "column goals does not exist".
-- IF NOT EXISTS keeps this a no-op on databases that already have the column.
ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "goals" "TrainingGoal"[];
