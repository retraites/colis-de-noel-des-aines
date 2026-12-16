-- Un seul instantané. Le lot D1 remplace toutes les parties en une transaction.
-- Cent décisions au plus par partie pour borner la taille de chaque valeur.
CREATE TABLE instantane_marches (
  partie INTEGER PRIMARY KEY CHECK(partie BETWEEN 0 AND 9),
  contenu TEXT NOT NULL CHECK(
    length(contenu) <= 700000 AND json_valid(contenu)
    AND json_type(contenu) = 'array' AND json_array_length(contenu) BETWEEN 1 AND 100
  )
) STRICT;
