-- AccessAuditLog must be append-only. A trigger (not just an app-code
-- convention) rejects UPDATE/DELETE regardless of which service method is
-- eventually written against this table.
--
-- Caveat: if the role that runs migrations is the same role the app connects
-- as at runtime, that role owns this table and could in principle
-- ALTER TABLE ... DISABLE TRIGGER on itself. Real defense against a fully
-- compromised app credential requires provisioning a separate, lower-
-- privileged runtime DB role that does NOT own this table (migrations run as
-- a distinct "migrator" role). That role split is an infra follow-up
-- (main.tf currently provisions one app user per environment) — tracked in
-- ARCHITECTURE.md §7. This trigger still defends against the actual
-- near-term threat: a future engineer adding an update()/delete() call
-- against this model by mistake.

CREATE OR REPLACE FUNCTION reject_access_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'AccessAuditLog is append-only: % is not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER access_audit_log_no_update
  BEFORE UPDATE ON "AccessAuditLog"
  FOR EACH ROW EXECUTE FUNCTION reject_access_audit_log_mutation();

CREATE TRIGGER access_audit_log_no_delete
  BEFORE DELETE ON "AccessAuditLog"
  FOR EACH ROW EXECUTE FUNCTION reject_access_audit_log_mutation();

REVOKE UPDATE, DELETE ON "AccessAuditLog" FROM PUBLIC;
