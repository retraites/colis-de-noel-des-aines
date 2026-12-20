"""Repérer les pages à relire parmi les pièces publiques.

Nécessite poppler-utils, tesseract-ocr et tesseract-ocr-fra. À lancer dans
une étape sans secrets. Aucun texte lu n'est consigné, même en cas d'erreur.
Une cooccurrence de mots ne prouve ni la date, ni le paiement ni le montant.

Entrée JSON par document, `code` et `url`, avec éventuellement `pages`,
de 1 à 4 numéros de pages PDF distincts, dans l'ordre souhaité (1 à 250).
Sortie limitée à `code`, `url`, `page`, `statut` et `indices`. Une citation
oriente la lecture, jamais le contenu renvoyé. Appeler `borner_lot` avant
de sérialiser l'entrée avec json.dumps et les réglages par défaut.
"""
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
from urllib.parse import unquote

# Le mode Python isolé ne charge pas le répertoire courant. Importer le module
# de confiance voisin du script, jamais un fichier du répertoire des PDF.
if __name__ == "__main__" and sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
if __package__:
    from . import controle_piece as piece
else:
    import controle_piece as piece


MAX_DOCUMENTS = 192
MAX_LECTEURS = 4
DELAI_LOT = 6 * 60
MAX_PDF = 36 * 1024**2
MAX_ENTREE = 256 * 1024
MAX_PAGES = 250
MAX_CITATIONS = 4
MAX_OCR = 8
MAX_IMAGE = 1800
MAX_SORTIE = 4 * 1024**2
DELAI = 45
ENV = {**piece.ENV, "OMP_THREAD_LIMIT": "1", "OMP_NUM_THREADS": "1"}
STATUTS = ("indice", "texte", "ocr", "illisible", "indisponible")
MOTS = {
    "colis": r"colis|paniers?|coffrets?|corbeilles?|ballotins?|valisettes?|mallettes?|cabas"
             r"|(?:sacs?|boites?|pochettes?|cadeaux?) (?:garnie?s?|gourmande?s?|de (?:noel|chocolats?|friandises|douceurs))",
    "Noël": r"noel|fin d[' ]annee|fetes de fin d[' ]annee",
    "aînés": r"aine(?:e|s|es)?|seniors?|retraites?|anciens|personnes? agees?|(?:troisieme|3e|3eme) age|octogenaires?"
             r"|(?:plus de|a partir de|des|au moins|ages? de) [6-9][0-9] ans|[6-9][0-9] ans (?:et|ou) plus",
    "dépense": r"depenses?|depensees?|couts?|montants?",
    "paiement": r"paiements?|payees?|payes?|reglees?|regles?|acquittees?|acquittes?",
    "facture": r"factures?",
    "mandat": r"mandats?|mandatements?|mandatees?|mandates?",
    "CCAS": r"c[. ]*c[. ]*a[. ]*s|centre communal d[' ]action sociale",
}
LEXIQUE = {mot: re.compile(r"\b(?:" + motif + r")\b") for mot, motif in MOTS.items()}
FINANCES = {"dépense", "paiement", "facture", "mandat"}
REGLEMENT = re.compile(r"\b(?:payee?s?|reglee?s?|acquittee?s?|paiement (?:effectue|realise))\b")
RESERVE = re.compile(r"\b(?:non|pas|sans|aucun|aucune|jamais|partiel\w*|acompte\w*|solde\w*|impaye\w*"
                     r"|budget\w*|plafond\w*|estim\w*|previ\w*|unitaire\w*|par colis|enfants?|personnel"
                     r"|sera|serait|doit|devra|pourrait|annul\w*)\b|\?")


def _adresse(source):
    url = piece._adresse(source)
    if not url or not url.path.lower().endswith(".pdf"):
        return None
    clair = unquote(source)
    if re.search(r"[?#@\\%]|token|secret|signature|password|authorization|api[_-]?key|github_pat_|gh[pousr]_", clair, re.I):
        return None
    return url


def _resultat(statut, page=None, indices=()):
    return {"statut": statut, "page": page, "indices": list(indices)}


def _citations(entree):
    if "pages" not in entree:
        return ()
    pages = entree["pages"]
    if (not isinstance(pages, list) or not 1 <= len(pages) <= MAX_CITATIONS
            or any(type(n) is not int or not 1 <= n <= MAX_PAGES for n in pages)
            or len(set(pages)) != len(pages)):
        raise ValueError("Repères de pages invalides")
    return tuple(pages)


def borner_lot(entrees):
    """Conserver un préfixe du lot qui tient dans le fichier d'entrée borné."""
    resultat, taille = [], 2
    for ligne in entrees:
        taille += len(json.dumps(ligne)) + (2 if resultat else 0)
        if taille > MAX_ENTREE:
            break
        resultat.append(ligne)
        if len(resultat) == MAX_DOCUMENTS:
            break
    return resultat


def _bonus_paiement(texte):
    # Un paiement du chauffage ailleurs sur la page, une prévision ou une
    # négation ne donnent pas de bonus. Ne jamais en déduire une validation.
    for phrase in re.split(r"(?<=[.!?])\s+", texte):
        if (len(phrase) <= 360 and REGLEMENT.search(phrase) and not RESERVE.search(phrase)
                and re.search(r"\b2025\b", phrase) and not re.search(r"\b20(?!25)\d\d\b", phrase)
                and LEXIQUE["colis"].search(phrase)
                and (LEXIQUE["Noël"].search(phrase) or LEXIQUE["aînés"].search(phrase))):
            return 10 if re.search(r"\btotal(?:e|es)?\b", phrase) else 5
    return 0


def _plat(texte):
    texte = piece._normaliser(texte)
    return " ".join(re.sub(r"(?<=[a-z])-\s*\n\s*(?=[a-z])", "", texte).split())


def parle_du_colis(texte):
    """Un colis, les aînés et Noël dans un même passage. L'année et le niveau s'établissent ailleurs."""
    texte = _plat(texte)
    return any(LEXIQUE["aînés"].search(texte, max(0, c.start() - 400), c.end() + 400)
               and LEXIQUE["Noël"].search(texte, max(0, c.start() - 830), c.end() + 410)
               for c in LEXIQUE["colis"].finditer(texte))


def _evaluer(texte):
    """Privilégier les mentions réunies sur une page, sans extraire de sommes."""
    texte = _plat(texte[:65536])
    indices = [mot for mot, motif in LEXIQUE.items() if motif.search(texte)]
    saison, public = "Noël" in indices, "aînés" in indices
    finances = len(FINANCES.intersection(indices))
    fort = "colis" in indices and (saison or public or finances > 0)
    # Une mention isolée de l'année ne suffit pas à sélectionner une page.
    poids = (10 * ("colis" in indices) + 7 * saison + 5 * public + ("CCAS" in indices)
             + 4 * bool(finances) + finances
             + 4 * bool(re.search(r"\b2025\b", texte)))
    if fort and "paiement" in indices and (saison or public):
        poids += _bonus_paiement(texte)
    return (fort, poids), indices


def _outil(commande, donnees, secondes):
    # La sortie est bornée par RLIMIT_FSIZE dans le processus isolé. Le
    # descripteur Linux anonyme disparaît à la fermeture, sans fichier de pièce.
    try:
        with os.fdopen(os.memfd_create("lecture"), "w+b") as sortie:
            execution = subprocess.run(
                commande, input=donnees, stdout=sortie, stderr=subprocess.DEVNULL,
                timeout=secondes, cwd="/", env=ENV, check=False, shell=False,
            )
            if execution.returncode or os.fstat(sortie.fileno()).st_size > MAX_SORTIE:
                return b""
            sortie.seek(0)
            return sortie.read(MAX_SORTIE)
    except (OSError, subprocess.TimeoutExpired):
        return b""


def _ocr(pdf, page):
    # Aucun nom de fichier, argument de programme ou lien issu du PDF.
    numero = str(page)
    image = _outil(["/usr/bin/pdftoppm", "-f", numero, "-l", numero, "-singlefile",
                    "-scale-to", str(MAX_IMAGE), "-gray", "-"], pdf, 3)
    # Tesseract ne doit recevoir qu'une image PGM, jamais une liste de fichiers.
    entete = re.match(rb"P5\n([1-9]\d{0,3}) ([1-9]\d{0,3})\n255\n", image)
    if not entete:
        return ""
    largeur, hauteur = map(int, entete.groups())
    if max(largeur, hauteur) > MAX_IMAGE or len(image) != entete.end() + largeur * hauteur:
        return ""
    brut = _outil(["/usr/bin/tesseract", "stdin", "stdout", "-l", "fra"], image, 5)
    return brut.decode("utf-8", "replace")


def _pages_ocr(pages, citations=()):
    debut = [n for n in citations if n in pages]
    pages = [n for n in pages if n not in debut]
    places = MAX_OCR - len(debut)
    if len(pages) <= places:
        return debut + pages
    # Sur un long scan, répartir le travail au-delà de la seule couverture.
    return debut + [pages[round(i * (len(pages) - 1) / (places - 1))] for i in range(places)]


def _texte(pdf, debut, fin, colonnes=True, secondes=7):
    return _outil(["/usr/bin/pdftotext", *(["-layout"] if colonnes else []), "-f", str(debut), "-l", str(fin),
                   "-enc", "UTF-8", "-", "-"], pdf, secondes)


def _analyser(pdf, limite, citations=()):
    brut = _texte(pdf, 1, MAX_PAGES)
    # Poppler termine chaque page, y compris un scan vide, par un saut de
    # page. Un dernier fragment incomplet ne prouve pas qu'on a lu la page.
    pages = dict(enumerate(brut.split(b"\f", MAX_PAGES)[:-1], 1))
    if not brut.endswith(b"\f") or len(brut) >= MAX_SORTIE:
        # Si la conversion globale a échoué, relire les seules pages citées
        # dans le PDF déjà en mémoire. Aucune seconde requête au serveur.
        for n in citations:
            if n not in pages and time.monotonic() + 8 < limite:
                page = _texte(pdf, n, n)
                if page.endswith(b"\f") and page.count(b"\f") == 1:
                    pages[n] = page[:-1]
    priorites = {n: MAX_CITATIONS - i for i, n in enumerate(citations)}
    a_lire = []
    meilleur = (False, 0, 0)
    resultat = _resultat("illisible")

    def examiner(numero, texte, mode):
        nonlocal resultat, meilleur
        poids, indices = _evaluer(texte)
        lettres = sum(c.isalpha() for c in texte[:512])
        rang = (*poids, priorites.get(numero, 0))
        if indices and rang > meilleur:
            meilleur = rang
            resultat = _resultat("indice" if poids[0] else mode, numero, indices)
        elif lettres >= 8 and resultat["statut"] == "illisible":
            resultat = _resultat(mode)
        # Certains scans ne contiennent que le folio ou le nom du bulletin.
        return lettres < 45 and not poids[0]

    for numero in dict.fromkeys((*citations, *pages)):
        if numero not in pages:
            continue
        page = pages[numero]
        if examiner(numero, page[:131072].decode("utf-8", "replace"), "texte"):
            a_lire.append(numero)
    for numero in _pages_ocr(a_lire, citations):
        if time.monotonic() + 8 >= limite:
            break
        examiner(numero, _ocr(pdf, numero), "ocr")
    return resultat


def _reperer(pdf):
    """Première page qui parle du colis, zéro si aucune. Les images numérisées ne sont pas lues ici."""
    # L'ordre de lecture garde entières les colonnes d'un bulletin. La mise en
    # page rattrape ensuite un titre ou un encadré séparé de son article.
    for colonnes in (False, True):
        brut = _texte(pdf, 1, MAX_PAGES, colonnes, 20)
        if not brut:
            return None
        pages = [p[:131072].decode("utf-8", "replace") for p in brut.split(b"\f")[:MAX_PAGES]]
        for n, page in enumerate(pages, 1):
            if parle_du_colis(page):
                return n
        if not any(LEXIQUE["colis"].search(_plat(page)) for page in pages):
            break
    return 0


def _isole(mode="--document"):
    """Un processus par document, y compris pour le DNS et les transferts lents."""
    import resource
    for cle, valeur in ((resource.RLIMIT_AS, 768 * 1024**2), (resource.RLIMIT_CPU, 16),
                        (resource.RLIMIT_CORE, 0), (resource.RLIMIT_FSIZE, MAX_SORTIE)):
        resource.setrlimit(cle, (valeur, valeur))
    fin = time.monotonic() + DELAI - 2
    resultat, citations = _resultat("indisponible") if mode == "--document" else None, ()
    if mode == "--recu":
        pdf = sys.stdin.buffer.read(MAX_PDF + 1)
        pdf = pdf if len(pdf) <= MAX_PDF and pdf.startswith(b"%PDF-") else None
    else:
        entree = json.loads(sys.stdin.buffer.read(2150))
        adresse, citations = _adresse(entree["url"]), _citations(entree)
        # Relèvement propre à ce processus éphémère pour les bulletins illustrés.
        piece.MAX_PDF = MAX_PDF
        pdf = piece._telecharger(adresse) if adresse else None
    if pdf:
        resultat = _analyser(pdf, fin, citations) if mode == "--document" else _reperer(pdf)
    sys.stdout.buffer.write(json.dumps(resultat, ensure_ascii=True).encode("ascii"))


def _lancer(entree, mode):
    # L'enfant reçoit un environnement minimal, sans variable d'authentification.
    enfant = subprocess.Popen(
        [sys.executable, "-I", "-B", str(Path(__file__).resolve()), mode],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        env=ENV, cwd="/", start_new_session=True, shell=False,
    )
    try:
        brut, _ = enfant.communicate(entree, timeout=DELAI)
    except subprocess.TimeoutExpired:
        # Le groupe englobe aussi le lecteur PDF ou l'OCR éventuellement en cours.
        try:
            os.killpg(enfant.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        enfant.wait()
        enfant.stdin.close()
        enfant.stdout.close()
        return _resultat("indisponible")
    if enfant.returncode or len(brut) > 1024:
        return _resultat("indisponible")
    return json.loads(brut)


def _lire(source, pages=(), mode="--document"):
    entree = {"url": source}
    if pages:
        entree["pages"] = pages
    return _lancer(json.dumps(entree).encode("ascii"), mode)


def _page(lire):
    try:
        page = lire()
        return page if type(page) is int and 0 <= page <= MAX_PAGES else None
    except Exception:
        # Un échec du DNS, de TLS ou d'un outil ne doit pas annuler le lot.
        return None


def reperer(source):
    """Page d'un bulletin qui parle du colis, zéro si aucune, None s'il n'a pas pu être lu."""
    return _page(lambda: _lire(source, mode="--bulletin") if _adresse(source) else None)


def reperer_recu(pdf):
    """Même lecture d'un bulletin déjà téléchargé."""
    return _page(lambda: _lancer(pdf, "--recu"))


def _traiter(entree):
    # Reconstituer uniquement les champs et les mots admis, même si le lecteur
    # renvoie une réponse inattendue. Ne jamais recopier un message d'erreur.
    resultat = _resultat("indisponible")
    try:
        citations = _citations(entree)
        lecture = _lire(entree["url"], citations) if citations else _lire(entree["url"])
        statut, page, indices = lecture["statut"], lecture["page"], lecture["indices"]
        if (statut in STATUTS and isinstance(indices, list)
                and indices == [mot for mot in MOTS if mot in indices]
                and ((page is None and not indices and statut != "indice") or
                     (type(page) is int and 1 <= page <= MAX_PAGES and indices
                      and statut in ("indice", "texte", "ocr")))):
            resultat = _resultat(statut, page, indices)
    except Exception:
        # Un échec du DNS, de TLS ou d'un outil ne doit pas annuler le lot.
        pass
    return {"code": entree["code"], "url": entree["url"], **resultat}


def lire_lot(entrees):
    if not isinstance(entrees, list):
        raise ValueError("Lot invalide")
    dernier_depart = time.monotonic() + DELAI_LOT - DELAI
    uniques = {}
    for ligne in entrees:
        if (isinstance(ligne, dict) and set(ligne) in ({"code", "url"}, {"code", "url", "pages"})
                and isinstance(ligne["code"], str) and re.fullmatch(r"(?:[0-9]{5}|2[AB][0-9]{3})", ligne["code"])
                and (url := _adresse(ligne["url"]))):
            try:
                _citations(ligne)
            except ValueError:
                continue
            # Sérialiser aussi les sous-domaines apparentés, comme lors de la
            # veille des actes. Garder l'ordre du lot pour la restitution.
            domaine = tuple(url.hostname.split(".")[-2:])
            uniques.setdefault(ligne["url"], (domaine, ligne))
        if len(uniques) == MAX_DOCUMENTS:
            break

    def lancer(ligne):
        # Vérifier aussi au démarrage effectif du thread. Une pièce différée
        # ne produit aucun état et sera de nouveau éligible au prochain lot.
        if time.monotonic() < dernier_depart:
            return _traiter(ligne)
        return None

    # Ne pas précharger une file dans l'exécuteur. Chaque lecteur dispose
    # encore de ses 45 secondes et aucun portail ne reçoit deux accès à la fois.
    attente = list(uniques.values())
    actifs, traites = {}, {}
    with ThreadPoolExecutor(max_workers=MAX_LECTEURS) as pool:
        while attente or actifs:
            while len(actifs) < MAX_LECTEURS and time.monotonic() < dernier_depart:
                indice = next((i for i, (h, _) in enumerate(attente) if h not in actifs.values()), None)
                if indice is None:
                    break
                hote, ligne = attente.pop(indice)
                actifs[pool.submit(lancer, ligne)] = hote
            if not actifs:
                break
            termines, _ = wait(actifs, return_when=FIRST_COMPLETED)
            for tache in termines:
                del actifs[tache]
                resultat = tache.result()
                if resultat is not None:
                    traites[resultat["url"]] = resultat
    return [traites[url] for url in uniques if url in traites]


if __name__ == "__main__":
    if sys.argv[1:] not in (["--document"], ["--bulletin"], ["--recu"]) or not sys.flags.isolated:
        sys.exit(2)
    try:
        _isole(sys.argv[1])
    except Exception:
        sys.exit(1)
