-- Un numéro technique par ticket commun, sans document ni identifiant de personne.
CREATE TABLE tickets_documentaires (
  issue INTEGER PRIMARY KEY CHECK(issue>4)
) STRICT;
