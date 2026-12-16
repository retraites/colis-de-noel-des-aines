-- Un seul bail par pièce. Le navigateur détient la clé de libération.
CREATE TABLE reservations (
  id TEXT PRIMARY KEY CHECK(length(id)=17 AND substr(id,1,1)='m' AND substr(id,2) NOT GLOB '*[^0-9a-f]*'),
  empreinte TEXT NOT NULL CHECK(length(empreinte)=64 AND empreinte NOT GLOB '*[^0-9a-f]*'),
  expiration INTEGER NOT NULL
) STRICT;
CREATE INDEX reservations_expiration ON reservations(expiration);
