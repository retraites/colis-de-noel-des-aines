-- Aucun contenu modifié par la migration. Les lots sont traités à l'usage.
ALTER TABLE propositions ADD COLUMN minimise INTEGER;
CREATE INDEX propositions_a_minimiser ON propositions(cree,id) WHERE minimise IS NULL;
CREATE INDEX journal_activite ON journal_relecture(proposition,cree);
CREATE INDEX droits_en_attente ON demandes_droits(cree) WHERE reponse IS NULL;
