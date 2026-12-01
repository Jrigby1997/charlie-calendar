-- ============================================================================
-- Freeze-dry v2: TRAY-based model (safe to re-run)
-- ----------------------------------------------------------------------------
-- A tray is the main record: named, with a required tray type, one weight going
-- in and one coming out (each "with lid" or not). Trays can exist before they're
-- loaded; a run is an optional grouping (and still drives the pump-oil counter).
-- Containers (Mylar bags, jars…) can be filled from ONE OR MORE trays.
--
-- Reuses the v1 library tables:
--   freeze_dry_trays      = tray TYPES      (tare_grams, lid_grams)
--   freeze_dry_bag_sizes  = container TYPES (tare_grams)
--   freeze_dry_runs       = runs
-- All weights are stored in grams.
-- ============================================================================

CREATE TABLE IF NOT EXISTS freeze_dry_tray_entries (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tray_type_id BIGINT NOT NULL REFERENCES freeze_dry_trays(id) ON DELETE RESTRICT,
  in_grams DOUBLE PRECISION,
  in_with_lid BOOLEAN NOT NULL DEFAULT false,
  out_grams DOUBLE PRECISION,
  out_with_lid BOOLEAN NOT NULL DEFAULT false,
  run_id BIGINT REFERENCES freeze_dry_runs(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS freeze_dry_containers (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT,
  container_type_id BIGINT NOT NULL REFERENCES freeze_dry_bag_sizes(id) ON DELETE RESTRICT,
  gross_grams DOUBLE PRECISION,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Which tray(s) a container was filled from (many-to-many)
CREATE TABLE IF NOT EXISTS freeze_dry_container_sources (
  container_id BIGINT NOT NULL REFERENCES freeze_dry_containers(id) ON DELETE CASCADE,
  tray_entry_id BIGINT NOT NULL REFERENCES freeze_dry_tray_entries(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (container_id, tray_entry_id)
);

CREATE INDEX IF NOT EXISTS idx_fd_tray_entries_user ON freeze_dry_tray_entries(user_id);
CREATE INDEX IF NOT EXISTS idx_fd_tray_entries_run ON freeze_dry_tray_entries(run_id);
CREATE INDEX IF NOT EXISTS idx_fd_containers_user ON freeze_dry_containers(user_id);
CREATE INDEX IF NOT EXISTS idx_fd_container_sources_tray ON freeze_dry_container_sources(tray_entry_id);

ALTER TABLE freeze_dry_tray_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE freeze_dry_containers ENABLE ROW LEVEL SECURITY;
ALTER TABLE freeze_dry_container_sources ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own fd_tray_entries" ON freeze_dry_tray_entries;
CREATE POLICY "own fd_tray_entries" ON freeze_dry_tray_entries FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "own fd_containers" ON freeze_dry_containers;
CREATE POLICY "own fd_containers" ON freeze_dry_containers FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "own fd_container_sources" ON freeze_dry_container_sources;
CREATE POLICY "own fd_container_sources" ON freeze_dry_container_sources FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- The v1 tables freeze_dry_run_trays and freeze_dry_bags are no longer used.
-- Optional cleanup (permanently deletes any v1 test entries) — uncomment to run:
-- DROP TABLE IF EXISTS freeze_dry_bags;
-- DROP TABLE IF EXISTS freeze_dry_run_trays;
