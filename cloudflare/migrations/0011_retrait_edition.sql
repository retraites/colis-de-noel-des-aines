-- Un retrait peut précéder l'approbation. Conserver la décision en privé
-- même si l'attente disparaît. Ni la proposition ni ses votes ne changent.
CREATE TABLE retraits_edition (
  proposition TEXT PRIMARY KEY REFERENCES file_automate(proposition) ON DELETE CASCADE,
  ref TEXT CHECK (length(ref)=36 AND ref NOT GLOB '*[^0-9a-f-]*'),
  cree INTEGER NOT NULL
) STRICT;
