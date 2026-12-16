-- Table initialement vide. Ne jamais importer les dossiers déjà présents.
CREATE TABLE file_automate (
  proposition TEXT PRIMARY KEY REFERENCES propositions(id) ON DELETE CASCADE,
  cree INTEGER NOT NULL,
  issue INTEGER CHECK(issue > 0),
  prise_en_charge INTEGER,
  CHECK((issue IS NULL) = (prise_en_charge IS NULL))
) STRICT;
CREATE INDEX automate_a_traiter ON file_automate(cree,proposition) WHERE issue IS NULL;
