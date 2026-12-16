"""Join the published evidence to the communes which exist on 1 January of each year."""
from collections import Counter
import csv
import json


def build_coverage(data_directory, public_directory, campaigns, markets):
    current_list = json.loads((public_directory / "communes.json").read_text())
    deltas = json.loads((public_directory / "variations-communes.json").read_text())
    references = json.loads((public_directory / "millesimes-communes.json").read_text())
    years = sorted((int(k) for k in references), reverse=True)
    reference_year = years[0]
    assert years == list(range(reference_year, years[-1] - 1, -1))
    current = {row[0]: row for row in current_list}
    assert len(current) == len(current_list), "Duplicate INSEE code in the main directory"

    def snapshot(directory, observations, notices):
        observations = list(observations)
        campaigns_count = Counter(r["code"] for r in observations if r.get("code") in directory)
        handed_out = Counter(r["code"] for r in observations if r.get("code") in directory and r["stage"] == "distribue")
        market_count = Counter(r["code"] for r in notices if r.get("code") in directory)
        found = set(campaigns_count) | set(market_count)
        traces = {code: [campaigns_count[code], handed_out[code], market_count[code]] for code in sorted(found)}
        summary = {
            "communes": len(directory),
            "remise": len(handed_out),
            "campagne": len(campaigns_count) - len(handed_out),
            "marche": len(set(market_count) - set(campaigns_count)),
            "inconnue": len(directory) - len(found),
        }
        assert sum(summary[k] for k in ["remise", "campagne", "marche", "inconnue"]) == len(directory)
        return {"bilan": summary, "codes": traces}

    by_year = {"toutes": snapshot(current, campaigns, markets)}
    for year in years:
        if year < reference_year:
            change = deltas[str(year)]
            for code in change["supprimer"]:
                del current[code]
            for row in change["inscrire"]:
                current[row[0]] = row
        assert len(current) == references[str(year)]["total"], f"COG denominator mismatch for {year}"
        by_year[str(year)] = snapshot(
            current, (r for r in campaigns if r["year"] == year),
            (r for r in markets if r["year"] == year),
        )
    (data_directory / "couverture-communes.json").write_text(json.dumps(by_year, ensure_ascii=False, separators=(",", ":"))+"\n")
    with (public_directory / "couverture-communes.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream, delimiter=";")
        writer.writerow(["annee", "communes_au_1er_janvier", "remise_documentee", "campagne_sans_remise_confirmee", "marche_seul", "sans_piece_rattachee", "source_geographique"])
        for year in years:
            key = str(year)
            s = by_year[key]["bilan"]
            writer.writerow([year, s["communes"], s["remise"], s["campagne"], s["marche"], s["inconnue"], references[key]["source"]])

