-- Une même preuve dédoublonnée ne peut occuper plusieurs missions.
CREATE TABLE missions_proposees (
  proposition TEXT PRIMARY KEY REFERENCES propositions(id) ON DELETE CASCADE,
  mission TEXT NOT NULL CHECK(length(mission)=17 AND substr(mission,1,1)='m' AND substr(mission,2) NOT GLOB '*[^0-9a-f]*')
) STRICT;
CREATE INDEX missions_proposees_mission ON missions_proposees(mission);
