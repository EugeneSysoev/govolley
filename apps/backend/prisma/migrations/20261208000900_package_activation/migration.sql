-- One immutable initial credit and its receipt per package. No legacy backfill.
CREATE TABLE "PackageActivation" (
    "id" SERIAL PRIMARY KEY,
    "studentId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "actorId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "requestId" UUID NOT NULL,
    "sessions" INTEGER NOT NULL,
    "paidBaht" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (("sessions" = 5 AND "paidBaht" = 2200) OR ("sessions" = 10 AND "paidBaht" = 4000)),
    UNIQUE ("actorId", "requestId")
);
CREATE INDEX "PackageActivation_studentId_id_idx" ON "PackageActivation"("studentId", "id");
