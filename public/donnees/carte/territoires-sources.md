# Territoires des campagnes de Noël

Les contours identifient le ressort de la collectivité organisatrice. Ils ne permettent pas de conclure que des colis ont été remis dans chacune de ses communes. Les fiches de toutes les années utilisent le même fond géographique de 2026.

## Origine et licence

Les quatre géométries proviennent de [Contours administratifs, data.gouv.fr](https://www.data.gouv.fr/datasets/contours-administratifs), millésime 2026, mise à jour du 4 mai 2026, consulté le 13 décembre 2026. Elles sont issues d’ADMIN EXPRESS de l’IGN pour la métropole et des données des [contributeurs d’OpenStreetMap](https://www.openstreetmap.org/copyright) pour Saint-Martin.

L’extrait est diffusé sous [licence Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Les coordonnées des polygones d’origine sont conservées au niveau de généralisation de 100 mètres, en longitude et latitude WGS 84. Les codes du registre servent de clés.

## Sélection des géométries

Le [fichier des départements et collectivités](https://etalab-datasets.geo.data.gouv.fr/contours-administratifs/2026/geojson/departements-100m.geojson.gz) fournit les Bouches-du-Rhône (13, clé CD-13) et Saint-Martin (978, clé CT-978), uniquement dans sa partie française.

Le [fichier des intercommunalités](https://etalab-datasets.geo.data.gouv.fr/contours-administratifs/2026/geojson/epci-100m.geojson.gz) fournit le contour de la [vallée de Chamonix-Mont-Blanc](https://www.insee.fr/fr/metadonnees/geographie/commune/74056-chamonix-mont-blanc) (200023372, clé EPCI-200023372) et celui de [Cap Sizun – Pointe du Raz](https://www.insee.fr/fr/metadonnees/geographie/intercommunalite/242900629-cap-sizun---pointe-du-raz) (242900629, clé CIAS-262904113).

Pour le Cap Sizun, le périmètre est celui de la communauté de communes de rattachement du centre intercommunal d’action sociale, comme l’indique la [chambre régionale des comptes de Bretagne](https://www.ccomptes.fr/fr/publications/centre-intercommunal-daction-sociale-cias-du-cap-sizun-finistere). Les colis recensés pour le CIAS concernent les résidents d’établissements du territoire.

## Fond de Saint-Martin

Le fichier [978.geojson](978.geojson) montre aussi la partie néerlandaise de l’île pour situer la collectivité française. Sint Maarten reste un repère géographique, en dehors du périmètre des campagnes.

Le littoral provient des [contributeurs d’OpenStreetMap](https://www.openstreetmap.org/copyright), sous [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). L’[extrait de Sint Maarten diffusé par OpenStreetMap France](https://download.openstreetmap.fr/extracts/central-america/sint_maarten.osm.pbf) du 13 décembre 2026 a été consulté le 17 décembre 2026. Son empreinte MD5 est `c80c18500ac610dad37c5c47e73a0e3e`.

Les chemins `natural=coastline` sont assemblés en longitude et latitude WGS 84. Le contour extérieur relie les rives à l’entrée de la lagune de Simpson Bay et de l’étang aux Huîtres. Le tracé côtier est simplifié par l’algorithme de Douglas-Peucker avec une tolérance de 65 m sur l’île principale et de 25 m sur les deux îlots retenus au large. Les coordonnées sont arrondies à quatre décimales.

La frontière commune reprend sans simplification les 24 sommets du contour français CT-978 entre l’étang aux Huîtres et Cupecoy. Les géométries françaises restent inchangées. Ce fond sert à se repérer et ne délimite pas les droits territoriaux.
