CREATE TABLE "SkillLevelChange" (
    "id" SERIAL PRIMARY KEY,
    "learnerId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "actorId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "requestId" UUID NOT NULL,
    "oldLevel" "SkillLevel" NOT NULL,
    "newLevel" "SkillLevel" NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SkillLevelChange_actorId_requestId_key" ON "SkillLevelChange"("actorId", "requestId");
CREATE INDEX "SkillLevelChange_learnerId_id_idx" ON "SkillLevelChange"("learnerId", "id");
