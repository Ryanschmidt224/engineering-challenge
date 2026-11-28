export const workshopValuePolicyMigration = [
  "ALTER TABLE workshop_fields ADD COLUMN numeric_only INTEGER NOT NULL DEFAULT 0 CHECK(numeric_only IN (0,1))",
  "ALTER TABLE workshop_products ADD COLUMN unit_price REAL CHECK(unit_price IS NULL OR (typeof(unit_price) IN ('integer','real') AND unit_price>=0))",
  "ALTER TABLE workshop_products ADD COLUMN part_source TEXT NOT NULL DEFAULT 'purchased' CHECK(part_source IN ('purchased','made'))",
  // Existing historical price/pack fields are actual inputs to projectCosts.
  "UPDATE workshop_fields SET numeric_only=1 WHERE type='number' AND ((unit='USD' AND label IN ('Historical individual price','Historical part price','Unit price','Historical package price','Package price')) OR label IN ('Historical package quantity','Package quantity'))",
  `CREATE TRIGGER workshop_numeric_only_contract BEFORE UPDATE OF numeric_only ON workshop_fields
   WHEN NEW.numeric_only=1 AND OLD.numeric_only=0 BEGIN
   SELECT RAISE(ABORT,'POPULATED_NUMERIC_ONLY') WHERE EXISTS(
    SELECT 1 FROM workshop_products WHERE family_id=OLD.family_id AND json_type(field_values,'$.'||OLD.id)='text' AND json_extract(field_values,'$.'||OLD.id)<>''
    UNION ALL SELECT 1 FROM workshop_uses WHERE family_id=OLD.family_id AND json_type(field_values,'$.'||OLD.id)='text' AND json_extract(field_values,'$.'||OLD.id)<>''); END`,
];
