-- Canonical reports schema (see supabase/migrations/20261205240000_*.sql
-- and 20261205250000_reports_author_edit_delete.sql).
-- Owner = profiles.username exactly 'Red Creeper' via is_reports_owner().

-- Prefer applying the migration files above. This file documents the target shape.

-- public.reports: id, created_at, user_id, title, description, visibility
--   (public|private), status (open|in_progress|done|closed|wontfix), type (legacy nullable)
-- Update/delete: author of the row OR reports owner (full moderation).
-- Status changes: owner only (enforced by reports_guard_author_update trigger).
-- public.report_votes: (report_id, user_id) PK — public reports only
-- public.report_comments: id, report_id, user_id, body, created_at
