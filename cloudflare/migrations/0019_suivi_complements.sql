-- Un état par relecture. Le numéro d'issue reste celui du dossier signé.
-- Les anciens dossiers à recouper sont visibles sans écriture rétroactive.
CREATE TABLE suivi_complements (
  proposition TEXT PRIMARY KEY REFERENCES relectures_documentaires(proposition) ON DELETE CASCADE,
  statut TEXT NOT NULL CHECK(statut IN ('recherche','a_recouper','seconde_lecture','publiee')),
  modifie INTEGER NOT NULL
) STRICT;
