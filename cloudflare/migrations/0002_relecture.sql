-- Les comptes sont créés par la rédaction dans D1. Les clés personnelles ne
-- transitent jamais dans les données publiques ni dans le journal de relecture.
CREATE TABLE relecteurs (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) BETWEEN 1 AND 80),
  empreinte TEXT NOT NULL UNIQUE CHECK (length(empreinte)=64 AND empreinte NOT GLOB '*[^0-9a-f]*'),
  role TEXT NOT NULL CHECK (role IN ('admin','relecteur')),
  actif INTEGER NOT NULL DEFAULT 1 CHECK (actif IN (0,1)),
  cree INTEGER NOT NULL
) STRICT;

-- Les anciens dépôts gardent leur état sans attribution de votes fictifs.
ALTER TABLE propositions ADD COLUMN tour INTEGER NOT NULL DEFAULT 1 CHECK (tour>0);
ALTER TABLE propositions ADD COLUMN pour INTEGER NOT NULL DEFAULT 0 CHECK (pour BETWEEN 0 AND 2);
ALTER TABLE propositions ADD COLUMN contre INTEGER NOT NULL DEFAULT 0 CHECK (contre BETWEEN 0 AND 2 AND pour + contre <= 3);

CREATE TABLE journal_relecture (
  id TEXT PRIMARY KEY,
  proposition TEXT NOT NULL REFERENCES propositions(id),
  tour INTEGER NOT NULL CHECK (tour>0),
  relecteur TEXT NOT NULL REFERENCES relecteurs(id),
  decision TEXT NOT NULL CHECK (decision IN ('retenir','ecarter','integrer','rouvrir')),
  motif TEXT,
  assiste INTEGER NOT NULL DEFAULT 0 CHECK (assiste IN (0,1)),
  avant TEXT NOT NULL,
  fiche TEXT,
  cree INTEGER NOT NULL,
  CHECK (
    (decision='integrer' AND fiche IS NOT NULL AND assiste=0)
    OR (decision<>'integrer' AND motif IS NOT NULL AND length(trim(motif)) BETWEEN 10 AND 1200)
  )
) STRICT;
CREATE INDEX journal_dossier ON journal_relecture(proposition,tour,cree);
CREATE UNIQUE INDEX un_vote_par_tour ON journal_relecture(proposition,tour,relecteur)
  WHERE decision IN ('retenir','ecarter');
