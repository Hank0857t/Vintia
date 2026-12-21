-- Identidad visual por local: logo y color de marca (white-label en app del cliente).
ALTER TABLE "LocalSettings"
  ADD COLUMN "logoUrl" TEXT,
  ADD COLUMN "primaryColor" TEXT NOT NULL DEFAULT '#f59e0b';
