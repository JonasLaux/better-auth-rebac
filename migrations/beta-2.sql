-- Only for a beta.0/1 table belonging to ONE tenant. Stop old writers first.
-- In this session, SET relations.legacy_tenant = 'your-tenant-id';
BEGIN;
ALTER TABLE "authRelation" ADD COLUMN "tenantId" text;
UPDATE "authRelation" SET "tenantId" = NULLIF(current_setting('relations.legacy_tenant'), '');
ALTER TABLE "authRelation" ALTER COLUMN "tenantId" SET NOT NULL;
CREATE UNIQUE INDEX "authRelation_tenantId_resource_objectId_role_subj_ab6867b3_uidx"
  ON "authRelation" ("tenantId", resource, "objectId", role, "subjectType", "subjectId", "subjectRole");
CREATE INDEX "authRelation_tenantId_subjectType_subjectId_idx"
  ON "authRelation" ("tenantId", "subjectType", "subjectId");
DROP INDEX "authRelation_resource_objectId_role_subjectType_s_05669be5_uidx";
COMMIT;
