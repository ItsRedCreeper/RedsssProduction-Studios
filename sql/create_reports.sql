-- Canonical reports schema (see supabase/migrations/20261205240000_*.sql).
-- Owner = profiles.username exactly 'Red Creeper' via is_reports_owner().

-- Prefer applying the migration file above. This file documents the target shape.

-- public.reports: id, created_at, user_id, title, description, visibility
--   (public|private), status (open|in_progress|done|closed|wontfix), type (legacy nullable)
-- public.report_votes: (report_id, user_id) PK — public reports only
-- public.report_comments: id, report_id, user_id, body, created_at
