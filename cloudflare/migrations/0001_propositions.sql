-- L'accès en lecture et la modération sont réservés au compte Cloudflare.
CREATE TABLE propositions (
  id TEXT PRIMARY KEY,
  empreinte TEXT NOT NULL UNIQUE,
  code TEXT,
  commune TEXT NOT NULL,
  annee INTEGER NOT NULL,
  organisme TEXT NOT NULL,
  source TEXT NOT NULL,
  observations TEXT NOT NULL,
  fiche TEXT,
  etat TEXT NOT NULL DEFAULT 'a_verifier'
    CHECK (etat IN ('a_verifier','retenue','integree','classee')),
  cree INTEGER NOT NULL
) STRICT;
CREATE INDEX propositions_file ON propositions(etat, cree);
