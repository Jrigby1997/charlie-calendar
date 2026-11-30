-- ============================================================================
-- Freeze-drying module
-- ----------------------------------------------------------------------------
-- A "Run" = one freeze-dry cycle (counts toward the pump oil change). A run has
-- one or more trays; each tray can be split into multiple Mylar bags. All
-- weights are stored in GRAMS (the UI converts to/from the user's chosen unit).
-- Tray/bag tare weights are SNAPSHOT onto each record so history stays accurate
-- even if the tare library is later edited; the library tables are just presets.
-- ============================================================================

-- Feature toggle (opt-in; this is a bespoke module)
ALTER TABLE app_settings
  ADD COLUMN IF NOT EXISTS show_freeze_dry BOOLEAN NOT NULL DEFAULT false;

-- Flags the Upkeep "uses" item that tracks freeze-dryer pump oil changes, so the
-- module can find/increment it and surface overdue oil changes on home + digest.
ALTER TABLE maintenance_items
  ADD COLUMN IF NOT EXISTS is_freeze_dry_oil BOOLEAN NOT NULL DEFAULT false;

-- Tare library: Mylar bag sizes
CREATE TABLE IF NOT EXISTS freeze_dry_bag_sizes (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tare_grams DOUBLE PRECISION NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tare library: trays (bare weight + optional lid weight)
CREATE TABLE IF NOT EXISTS freeze_dry_trays (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tare_grams DOUBLE PRECISION NOT NULL,       -- bare tray
  lid_grams DOUBLE PRECISION,                 -- lid alone (tray+lid = tare+lid); null = no lid
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A freeze-dry cycle
CREATE TABLE IF NOT EXISTS freeze_dry_runs (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  run_date DATE NOT NULL DEFAULT CURRENT_DATE,
  label TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A tray within a run (tare snapshot + gross pre/post weights)
CREATE TABLE IF NOT EXISTS freeze_dry_run_trays (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  run_id BIGINT NOT NULL REFERENCES freeze_dry_runs(id) ON DELETE CASCADE,
  food_label TEXT,
  tray_name TEXT,
  bare_tare_grams DOUBLE PRECISION NOT NULL DEFAULT 0,
  lid_tare_grams DOUBLE PRECISION,            -- lid alone; null = no lid available
  pre_grams DOUBLE PRECISION,                 -- gross weight going IN (wet)
  pre_with_lid BOOLEAN NOT NULL DEFAULT false,
  post_grams DOUBLE PRECISION,                -- gross weight coming OUT (dry)
  post_with_lid BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A Mylar bag a tray was divided into (tare snapshot + gross filled weight)
CREATE TABLE IF NOT EXISTS freeze_dry_bags (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  run_tray_id BIGINT NOT NULL REFERENCES freeze_dry_run_trays(id) ON DELETE CASCADE,
  bag_name TEXT,
  bag_tare_grams DOUBLE PRECISION NOT NULL DEFAULT 0,
  gross_grams DOUBLE PRECISION,               -- filled bag gross weight
  label TEXT,
  notes TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fd_bag_sizes_user ON freeze_dry_bag_sizes(user_id);
CREATE INDEX IF NOT EXISTS idx_fd_trays_user ON freeze_dry_trays(user_id);
CREATE INDEX IF NOT EXISTS idx_fd_runs_user ON freeze_dry_runs(user_id);
CREATE INDEX IF NOT EXISTS idx_fd_run_trays_run ON freeze_dry_run_trays(run_id);
CREATE INDEX IF NOT EXISTS idx_fd_bags_run_tray ON freeze_dry_bags(run_tray_id);

ALTER TABLE freeze_dry_bag_sizes ENABLE ROW LEVEL SECURITY;
ALTER TABLE freeze_dry_trays ENABLE ROW LEVEL SECURITY;
ALTER TABLE freeze_dry_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE freeze_dry_run_trays ENABLE ROW LEVEL SECURITY;
ALTER TABLE freeze_dry_bags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own fd_bag_sizes" ON freeze_dry_bag_sizes FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own fd_trays" ON freeze_dry_trays FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own fd_runs" ON freeze_dry_runs FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own fd_run_trays" ON freeze_dry_run_trays FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own fd_bags" ON freeze_dry_bags FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
