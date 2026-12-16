-- Un instantané territorial sans montant, accès de rédaction ni lien de dossier.
-- Les parties sont remplacées ensemble dans le même lot transactionnel D1.
CREATE TABLE instantane_territoires (
  partie INTEGER PRIMARY KEY CHECK(partie BETWEEN 0 AND 9),
  contenu TEXT NOT NULL CHECK(
    length(contenu) <= 250000 AND json_valid(contenu)
    AND json_type(contenu) = 'array' AND json_array_length(contenu) BETWEEN 1 AND 100
  )
) STRICT;
