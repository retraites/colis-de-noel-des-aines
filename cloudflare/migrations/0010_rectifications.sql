CREATE TABLE instantane_rectifications (
  partie INTEGER PRIMARY KEY CHECK(partie BETWEEN 0 AND 19),
  contenu TEXT NOT NULL CHECK(
    length(contenu) <= 180000 AND json_valid(contenu)
    AND json_type(contenu) = 'array' AND json_array_length(contenu) BETWEEN 1 AND 50
  )
) STRICT;
