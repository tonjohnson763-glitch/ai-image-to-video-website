-- mail_jobs.provider_id: Resend message id, so admin can trace delivery
-- (sent vs bounced/spam) when a customer says the verify mail never came.
ALTER TABLE mail_jobs ADD COLUMN provider_id TEXT;
