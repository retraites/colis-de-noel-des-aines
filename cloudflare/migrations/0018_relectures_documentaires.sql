-- Un dossier individuel signé peut reprendre une pièce du ticket commun.
-- Ne recopier ni lien, ni empreinte, ni texte de la pièce dans ce suivi.
CREATE TABLE relectures_documentaires (
  proposition TEXT PRIMARY KEY REFERENCES file_automate(proposition) ON DELETE CASCADE,
  issue INTEGER NOT NULL UNIQUE CHECK(issue > 4),
  statut TEXT NOT NULL CHECK(statut IN ('en_relecture','a_recouper','classee')),
  cree INTEGER NOT NULL,
  modifie INTEGER NOT NULL
) STRICT;
CREATE INDEX automate_numero ON file_automate(issue,cree,proposition) WHERE issue IS NOT NULL;
