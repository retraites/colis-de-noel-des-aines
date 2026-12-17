-- Un seul lot de sites institutionnels et de documents publics.
-- Pas de relation avec les dossiers des contributeurs ni avec les publications.
CREATE TABLE veille_lot (
  id INTEGER PRIMARY KEY CHECK(id=1),
  lot TEXT NOT NULL UNIQUE CHECK(length(lot)=64),
  cree INTEGER NOT NULL,
  commande TEXT NOT NULL,
  recu TEXT
) STRICT;
CREATE TABLE veille_fragments (
  lot TEXT NOT NULL REFERENCES veille_lot(lot) ON DELETE CASCADE,
  partie INTEGER NOT NULL CHECK(partie BETWEEN 0 AND 24),
  contenu TEXT NOT NULL,
  PRIMARY KEY(lot,partie)
) STRICT;
