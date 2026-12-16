"""Réserve un fichier de collecte pour la durée d’un passage."""

import hashlib
import sqlite3
from contextlib import contextmanager, closing
from pathlib import Path


@contextmanager
def reserver_sortie(chemin):
    dossier = Path(__file__).resolve().parents[2] / "work/verrous-collecte"
    dossier.mkdir(parents=True, exist_ok=True)
    cle = hashlib.sha256(str(chemin.resolve()).encode()).hexdigest()
    with closing(sqlite3.connect(dossier / (cle + ".sqlite"), timeout=0)) as db:
        try:
            db.execute("BEGIN EXCLUSIVE")
        except sqlite3.OperationalError as erreur:
            if "locked" not in str(erreur):
                raise
            raise SystemExit(f"Une collecte écrit déjà dans {chemin.name}.") from erreur
        yield
