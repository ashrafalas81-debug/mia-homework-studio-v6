CREATE TABLE IF NOT EXISTS mia_ai_hourly_quota (
  actor TEXT PRIMARY KEY NOT NULL,
  window_start INTEGER NOT NULL,
  requests INTEGER NOT NULL
);
