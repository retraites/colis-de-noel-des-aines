-- Le canal d'édition ne contient ni texte de la proposition, ni numéro d'issue,
-- ni référence d'un compte. La correspondance avec D1 occupe une table distincte.
CREATE TABLE file_edition (
  ref TEXT PRIMARY KEY CHECK(length(ref)=36 AND ref NOT GLOB '*[^0-9a-f-]*'),
  empreinte TEXT NOT NULL UNIQUE CHECK(length(empreinte)=64 AND empreinte NOT GLOB '*[^0-9a-f]*'),
  code TEXT NOT NULL CHECK(code GLOB '[0-9][0-9][0-9][0-9][0-9]' OR code GLOB '2[AB][0-9][0-9][0-9]'),
  annee INTEGER NOT NULL,
  fiche TEXT NOT NULL CHECK(length(fiche) BETWEEN 1 AND 250 AND fiche NOT GLOB '*[^a-zA-Z0-9_-]*'),
  centimes INTEGER NOT NULL CHECK(centimes BETWEEN 100 AND 50000000),
  taxe TEXT CHECK(taxe IN ('HT','TTC')),
  source TEXT NOT NULL CHECK(length(source) BETWEEN 8 AND 2048 AND source GLOB 'https://*' AND instr(source,'#')=0),
  page INTEGER NOT NULL CHECK(page BETWEEN 1 AND 150),
  statut TEXT NOT NULL DEFAULT 'attente' CHECK(statut IN ('attente','publie','conflit')),
  cree INTEGER NOT NULL
) STRICT;
CREATE INDEX edition_a_traiter ON file_edition(cree,ref) WHERE statut='attente';

CREATE TABLE correspondance_edition (
  proposition TEXT PRIMARY KEY REFERENCES file_automate(proposition) ON DELETE CASCADE,
  ref TEXT NOT NULL REFERENCES file_edition(ref)
) STRICT;
CREATE INDEX edition_depuis_ref ON correspondance_edition(ref);
