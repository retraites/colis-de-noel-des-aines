-- Dernier instantané des seuls paiements validés. Une transaction D1 pour toutes
-- les parties, indépendamment des propositions et des décisions sur les marchés.
CREATE TABLE instantane_paiements (
  partie INTEGER PRIMARY KEY CHECK(partie BETWEEN 0 AND 19),
  contenu TEXT NOT NULL CHECK(
    length(contenu) <= 700000 AND json_valid(contenu)
    AND json_type(contenu) = 'array' AND json_array_length(contenu) BETWEEN 1 AND 50
  )
) STRICT;
