-- Migration additive. Les anciens Workers peuvent toujours écrire et les
-- dossiers historiques conservent leurs références, leur contenu et leurs votes.
ALTER TABLE propositions ADD COLUMN hote_document TEXT;
ALTER TABLE propositions ADD COLUMN document TEXT;
ALTER TABLE propositions ADD COLUMN preuve TEXT;
ALTER TABLE propositions ADD COLUMN precision_piece TEXT;

CREATE INDEX depots_recents ON propositions(cree);
CREATE INDEX depots_hote ON propositions(hote_document,cree);
CREATE INDEX depots_document ON propositions(document,cree);
CREATE INDEX depots_lieu ON propositions(COALESCE(code,fiche),cree,annee);
CREATE INDEX depots_anciens ON propositions(COALESCE(code,fiche),annee,source) WHERE preuve IS NULL;
CREATE INDEX depots_preuve ON propositions(preuve,cree);
CREATE UNIQUE INDEX depots_precision ON propositions(preuve,precision_piece);
