"""Indice postal issu du découpage Etalab, limité au référentiel communal du site."""
import json
import re
import sys
from pathlib import Path
from collections import defaultdict

root = Path(__file__).resolve().parents[1]
annuaire = {c[0] for c in json.loads((root / "public/donnees/communes.json").read_text())}
index = defaultdict(set)
for commune in json.loads(Path(sys.argv[1]).read_text()):
    if commune["type"] != "commune-actuelle" or commune["code"] not in annuaire:
        continue
    for cp in commune.get("codesPostaux", []):
        assert re.fullmatch(r"[0-9]{5}", cp), cp
        index[cp].add(commune["code"])
absents = annuaire - set().union(*index.values())
assert not absents, sorted(absents)
dest = root / "data/codes-postaux.json"
dest.write_text(json.dumps({cp: sorted(index[cp]) for cp in sorted(index)}, separators=(",",":"))+"\n")
print(f"{len(index)} codes postaux, {len(annuaire)} communes")
