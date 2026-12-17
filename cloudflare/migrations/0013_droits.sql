-- Boîte indépendante des contributions, des votes et des files du robot.
-- Une demande en attente n'a pas d'échéance de suppression.
CREATE TABLE demandes_droits (
  id TEXT PRIMARY KEY,
  empreinte TEXT NOT NULL UNIQUE CHECK(length(empreinte)=64 AND empreinte NOT GLOB '*[^0-9a-f]*'),
  motif TEXT NOT NULL CHECK(motif IN ('acces','rectification','effacement','opposition','limitation','autre')),
  message TEXT NOT NULL CHECK(length(message) BETWEEN 10 AND 1200),
  cree INTEGER NOT NULL,
  reponse TEXT,
  expiration INTEGER NOT NULL DEFAULT 0,
  CHECK((reponse IS NULL AND expiration=0) OR
        (reponse IS NOT NULL AND length(reponse) BETWEEN 10 AND 1200 AND expiration>cree))
) STRICT;
CREATE INDEX droits_recents ON demandes_droits(cree);
CREATE INDEX droits_expiration ON demandes_droits(expiration) WHERE expiration>0;
CREATE INDEX droits_ordre ON demandes_droits((reponse IS NOT NULL),cree,id);
