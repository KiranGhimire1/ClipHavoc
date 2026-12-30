-- One recorded receipt may fund one campaign only. Reconcile any historical
-- duplicate receipts manually before applying this migration.
CREATE UNIQUE INDEX campaign_funding_reference_unique ON campaign_funding(reference COLLATE NOCASE);
