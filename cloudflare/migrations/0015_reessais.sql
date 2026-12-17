-- Aucun contenu ni détail d'erreur. Seuls le rang et la prochaine échéance
-- de la vérification technique sont nécessaires à la reprise.
ALTER TABLE file_automate ADD COLUMN reessais INTEGER NOT NULL DEFAULT 0 CHECK(reessais BETWEEN 0 AND 2);
ALTER TABLE file_automate ADD COLUMN reprendre_apres INTEGER NOT NULL DEFAULT 0 CHECK(reprendre_apres>=0);
CREATE INDEX automate_disponible ON file_automate(MAX(cree,reprendre_apres),proposition) WHERE issue IS NULL;
