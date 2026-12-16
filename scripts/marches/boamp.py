"""Rejouer les décisions documentées du 16 décembre 2026 à partir des exports BOAMP.

Par défaut, lit seulement les téléchargements du dossier source.
--telecharger récupère les sources de la DILA sans modifier le registre ni le site.
Le contrôle historique par lots se reproduit avec scripts/collecte/boamp.py.
Appliquer chaque décision par identifiant de registre, y compris si elle est déjà intégrée.
Ce relevé daté ne valide pas automatiquement les publications ultérieures.
"""
import argparse
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import urlopen


RACINE = Path(__file__).resolve().parents[2]
API = 'https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp'
DATE = '2026-12-16'
AVANT = '2026-12-07'
EMPREINTE = 'b49dd445a99a1ad6a98c771106728ed66408799c01d6c718a058b41f78538f1e'
OBJETS = 'colis paniers panier coffret coffrets corbeille corbeilles ballotin ballotins cabas'.split()
CHAMPS = ('idweb,objet,nomacheteur,dateparution,code_departement,titulaire,nature_libelle,'
          'sousnature_libelle,annonce_lie,annonces_anterieures,url_avis,contractfolderid')
ECARTS = {
    '26-121278': 'Affranchissement et expédition du courrier de la MDPH des Bouches-du-Rhône.',
    '26-120279': 'Impression et colisage des ouvrages de Santé publique France.',
    '26-119916': 'Paniers alimentaires biologiques destinés aux femmes enceintes de Pau.',
    '26-118889': 'Repas chauds et boissons pour les personnes retenues administrativement en Guadeloupe.',
    '26-119345': 'Travaux de réhabilitation et d’extension d’une cabane pastorale à Rougon.',
    '26-119447': 'Services postaux pour la mairie de Saint-Herblain.',
    '26-118155': 'Transport de matériel pour les concours agronomiques et vétérinaires d’AgroParisTech.',
}
PIECES = {
    '26-105101': (1, 'Sections 3 et 4, estimation des quantités et attribution'),
    '26-71050': (1, 'Section 4, attribution'),
    '26-33873': (1, 'Rectification de l’avis 26-33769'),
    '26-82580': (2, 'Section 4, détail des plafonds par lot'),
    '26-72114': (1, 'Caractéristiques principales et durée du marché'),
    '26-66420': (2, 'Section 4, forme des cadeaux et durée'),
    '26-32877': (2, 'Section 4, destinataires et estimation'),
    '26-116127': (1, 'Section 4, attribution à Sinergy'),
    '26-88652': (2, 'Référence 983.5.26 et estimation hors TVA'),
    '26-114440': (2, 'Section 4, description des services annexes'),
}
AVIS_INITIAUX = {
    '26-105101': '26-70390',
    '26-71050': '26-42189',
    '26-33873': '26-33769',
}


def lire(fichier):
    return json.loads(fichier.read_text(encoding='utf-8-sig'))


def ecrire(fichier, objet):
    fichier.write_text(json.dumps(objet, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def empreinte(fichier):
    return hashlib.sha256(fichier.read_bytes()).hexdigest()


def recherche(champ, mots=OBJETS):
    return '(' + ' OR '.join(f'search({champ},"{mot}")' for mot in mots) + ')'


def periode(debut, fin=DATE):
    return f"dateparution >= date'{debut}' AND dateparution <= date'{fin}'"


def exports():
    def requete(filtre, entier=True, ancien=False):
        select = CHAMPS + (',donnees' if entier else '')
        if ancien:
            select = 'idweb,objet,nomacheteur,dateparution,code_departement,nature_libelle,url_avis,donnees'
        options = {} if ancien else {'quote_via': quote, 'safe': '()'}
        return API + '/exports/json?' + urlencode(dict(where=filtre, select=select, limit=-1), **options)

    an, mois = periode('2026-01-01'), periode('2026-12-01')
    objet, texte = recherche('objet') + ' AND ', recherche('donnees') + ' AND '
    indice = recherche('donnees', ('seniors', 'aînés', 'noël', 'retraités', "fin d'année"))
    return {
        'meta.json': API,
        'max.json': API + '/records?order_by=dateparution%20desc&limit=1&select=idweb,objet,dateparution',
        'annuel.json': requete(objet + an),
        'decembre.json': requete(mois, False),
        'historique.json': requete(objet + periode('2008-01-01'), False),
        'avant.json': requete(objet + periode('2026-01-01', AVANT), ancien=True),
        'integral.json': requete(texte + mois),
        'elargie.json': requete(texte + an + ' AND ' + indice),
    }


def telecharger(fichier, url):
    with urlopen(url, timeout=100) as response:
        contenu = response.read()
    if fichier.suffix == '.json':
        json.loads(contenu)
    elif not contenu.startswith(b'%PDF'):
        raise ValueError(f'PDF invalide pour {fichier.name}')
    fichier.write_bytes(contenu)


def verifier_avis(avis):
    for numero, initial in AVIS_INITIAUX.items():
        if initial not in (avis[numero].get('annonce_lie') or []):
            raise ValueError(f'Le lien du BOAMP {numero} avec {initial} doit être vérifié.')
    for numero in PIECES:
        nature = 'Avis de marché'
        if numero in ('26-105101', '26-71050', '26-116127'):
            nature = 'Résultat de marché'
        elif numero == '26-33873':
            nature = 'Rectificatif'
        if avis[numero]['nature_libelle'] != nature:
            raise ValueError(f'La nature du BOAMP {numero} doit être vérifiée.')


def preparer(dossier, charger):
    src = dossier / 'source'
    src.mkdir(parents=True, exist_ok=True)
    urls = exports()
    if charger:
        for fichier, url in urls.items():
            telecharger(src / fichier, url)
    donnees = {Path(nom).stem: lire(src / nom) for nom in urls}
    avis = {a['idweb']: a for lot in ['annuel', 'integral', 'elargie'] for a in donnees[lot]}
    verifier_avis(avis)
    sources = {}
    for numero, (page, section) in PIECES.items():
        date = avis[numero]['dateparution']
        fichier = numero + '.pdf'
        url = f'https://www.boamp.fr/telechargements/FILES/PDF/{date[:4]}/{date[5:7]}/{fichier}'
        urls[fichier] = url
        if charger:
            telecharger(src / fichier, url)
        sources[numero] = dict(url=f'{url}#page={page}', title=f'Avis BOAMP n° {numero}',
                                publisher='DILA · BOAMP', date=date, locator=f'Page {page} · {section}')
    return urls, donnees, avis, sources


def ajouts(sources):
    communes = {code: (nom, dept) for code, nom, dept in lire(RACINE / 'public/donnees/communes.json')}
    departements = lire(RACINE / 'data/departements.json')

    def consultation(numero, code, org, title, note, duree=None, montant=None, nature=None):
        ville, dep = communes[code]
        source = sources[numero]
        return dict(id='boamp-' + numero, city=ville, code=code, dept=dep, region=departements[dep][1],
                    org=org, title=title, year=int(source['date'][:4]), date=source['date'],
                    stage='consultation', amount=montant, amountKind=nature, tax='HT' if montant else None,
                    q=None, unit=None, period=duree, supplier=None, note=note, sources=[source])

    return [
        consultation('26-32877', '26198', 'Ville de Montélimar',
                     'Colis de Noël pour les aînés de 70 ans et plus de Montélimar',
                     'La Ville consulte pour des valisettes garnies à livrer pour les fêtes de fin d’année 2026. '
                     'Les 114 000 € HT correspondent à la borne haute de l’estimation.',
                     montant=114000, nature='Borne haute de l’estimation'),
        consultation('26-66420', '93048', 'Mairie de Montreuil',
                     'Coffrets gourmands individuels de fin d’année pour les seniors de Montreuil',
                     'La distribution des coffrets est prévue entre décembre et janvier. '
                     'L’avis ne chiffre pas la valeur du marché.', duree='48 mois'),
        consultation('26-72114', '59526', 'CCAS de Saint-Amand-les-Eaux',
                     'Produits festifs pour confectionner les colis de Noël des personnes âgées',
                     'Les caractéristiques principales précisent la destination des produits. '
                     'La consultation porte la référence COLISDESAINES2026.', duree='8 mois'),
        consultation('26-82580', '93066', 'CCAS de la commune nouvelle de Saint-Denis',
                     'Coffrets de fin d’année pour les seniors de Saint-Denis, lot 1 de coffrets gourmets et douceurs',
                     'Malgré une mention générale contradictoire sur les plafonds, le détail du lot alimentaire '
                     'indique un maximum de 100 000 € HT. Le lot 2 de coffrets bien-être est exclu. '
                     'Le montant des commandes reste inconnu.',
                     montant=100000, nature='Plafond du lot indiqué dans la consultation'),
    ]


def corrections(registre, sources):
    def enrichir(cle, numero, note, **changements):
        original = registre[cle]
        source = sources[numero]
        autres = [s for s in original['sources'] if s['url'] != source['url']]
        if changements:
            changements.update(date=source['date'], stage='attribution', tax='HT', supplier='Valette Foie Gras')
            pieces = [source, *autres]
        else:
            pieces = [*autres, source]
            if note not in original['note']:
                note = original['note'] + ' ' + note
            else:
                note = original['note']
        return dict(original, note=note, sources=pieces, **changements)

    return [
        enrichir('boamp-26-70390', '26-105101',
                 'L’avis du 28 octobre annonce l’attribution du 16 octobre 2026 du marché 26F0060000. '
                 'La prévision comprend 2 450 colis pour couples (21 à 23 € HT) et 3 050 colis individuels '
                 '(12 à 14 € HT). L’accord-cadre s’exécute par bons de commande. Les quantités livrées '
                 'et la dépense effective restent inconnues.',
                 amount=110000, amountKind='Montant attribué de l’accord-cadre', q=5500, unit='colis estimés'),
        enrichir('boamp-26-42189', '26-71050',
                 'L’avis d’attribution du marché 2026006 mentionne 50 000 € HT. '
                 'La consultation estimait le besoin à 200 000 € HT, reconductions comprises. '
                 'Les prix sont fixés par marché subséquent. La saison de distribution reste inconnue.',
                 amount=50000, amountKind='Montant publié à l’attribution'),
        enrichir('boamp-26-33769', '26-33873',
                 'Le rectificatif du 2 avril ne modifie que l’identité de la présidence du CCAS. '
                 'Les conditions financières sont inchangées.'),
        enrichir('decp-216703009000112026F00028_15897300', '26-116127',
                 'Le BOAMP confirme le fournisseur et la date du 13 novembre 2026, mais indique 34 € HT '
                 'sans préciser la portée de cette valeur. Les 1 500 € HT déclarés dans les données '
                 'essentielles sont conservés dans l’attente d’une clarification.'),
        enrichir('decp-266204130000552026983526fx_15897300', '26-88652',
                 'La consultation du CCAS de Harnes, référence 983.5.26, estimait le besoin à 41 000 € HT. '
                 'Le montant notifié est identique. Les deux publications concernent le même achat.'),
    ]



def bilan(dossier, urls, lots, avis, sources, registre, ajoutes, modifies):
    src = dossier / 'source'
    precedents = lots['avant']
    annee = lots['annuel']
    mois = lots['decembre']
    nouveaux = {v['idweb']: v for v in annee if v['dateparution'] > AVANT}
    if set(nouveaux) != set(ECARTS) or empreinte(src / 'avant.json') != EMPREINTE:
        raise ValueError('Le relevé des objets a changé. Vérifier les nouvelles références avant réutilisation.')
    if {r['idweb'] for r in precedents} != {r['idweb'] for r in annee if r['dateparution'] <= AVANT}:
        raise ValueError('Décalage des exports annuels, vérifier les avis antérieurs au 8 décembre.')
    recentes = [a for a in mois if a['dateparution'] > AVANT]
    categories = {}
    for ligne in recentes:
        nature = ligne['nature_libelle']
        categories[nature] = categories.get(nature, 0) + 1
    refs = set(re.findall(r'(?:idweb:|/|boamp-)([0-9]{2}-[0-9]+)', json.dumps(list(registre.values()))))
    lies = []
    for ligne in mois:
        champs = [ligne['annonce_lie'], ligne['annonces_anterieures']]
        anterieures = refs.intersection(re.findall(r'\b[0-9]{2}-[0-9]+\b', json.dumps(champs)))
        if anterieures:
            lies.append(dict(avis=ligne['idweb'], anterieurs=sorted(anterieures)))

    controle = {}
    releve = dossier / 'boamp.json'
    if releve.exists():
        historique = lire(releve)
        controle['collecte'] = historique['bilan']
        controle['requetes'] = historique['requetes']
        if historique['bilan']['lots_en_echec'] != 0:
            raise ValueError('Le relevé segmenté comporte des échecs.')
        initial = lire(RACINE / 'public/donnees/collecte/boamp.json')
        if initial['requetes'][-1]['fin'] == AVANT:
            anciens = {(r['debut'], r['fin']): r['sha256'] for r in initial['requetes']}
            actuels = {(r['debut'], r['fin']): r['sha256'] for r in historique['requetes']}
            actuels['2026-01-01', AVANT] = empreinte(src / 'avant.json')
            controle['lots_anterieurs_identiques'] = sum(actuels.get(k) == v for k, v in anciens.items())
            controle['lots_anterieurs'] = len(anciens)
            controle['pistes_identiques'] = historique['pistes'] == initial['pistes']

    def decrire(numero):
        ligne = avis[numero]
        return dict(id=numero, date=ligne['dateparution'], objet=ligne['objet'],
                    nature=ligne['nature_libelle'], url='https://www.boamp.fr/pages/avis/?q=idweb:' + numero)

    return {
        'releve': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'source': 'DILA · BOAMP',
        'documentation': 'https://www.boamp.fr/pages/donnees-ouvertes-et-api/',
        'borne_precedente': AVANT, 'jusquau': DATE,
        'traitement_dila': lots['meta']['metas']['default']['data_processed'],
        'derniere_date_observee': lots['max']['results'][0]['dateparution'],
        'sources': {nom: dict(url=url, sha256=empreinte(src / nom)) for nom, url in urls.items()},
        'controles': {
            'objets_2008_au_16_decembre_2026': len(lots['historique']),
            'objets_2026_au_7_decembre': len(precedents),
            'objets_2026_au_16_decembre': len(annee),
            'objets_nouveaux': len(nouveaux),
            'tous_avis_du_1er_au_16_decembre': len(mois),
            'tous_avis_du_8_au_16_decembre': len(recentes),
            'par_nature_du_8_au_16_decembre': categories,
            'references_au_registre_dans_annonce_lie_ou_annonces_anterieures_en_decembre': lies,
            'recherche_dans_les_descriptions_en_decembre': len(lots['integral']),
            'recherche_dans_les_descriptions_avec_public_ou_saison_en_2026': len(lots['elargie']),
            'avis_supplementaires_par_les_descriptions': len(set(avis) - {a['idweb'] for a in annee}),
            **controle,
        },
        'avis_hors_sujet': [dict(decrire(n), motif=raison) for n, raison in ECARTS.items()],
        'ajouts': [dict(decrire(m['id'][6:]), registre=m['id'], commune=m['city'], note=m['note'])
                   for m in ajoutes],
        'corrections': [dict(registre=m['id'], commune=m['city'], note=m['note'],
                            sources=[s['url'] for s in m['sources'] if s['publisher'] == 'DILA · BOAMP'])
                        for m in modifies],
        'pistes_non_integrees': [
            dict(decrire('26-114440'), piece=sources['26-114440']['url'], commune='Dammarie-lès-Lys',
                 motif='Le portage de repas comprend des colis de Noël en prestation accessoire. '
                       'Le plafond porte sur l’ensemble des services. Aucune part des colis n’est ventilée.'),
        ],
        'limites': [
            'Les sept avis nouveaux sur les mots de l’objet sont hors sujet. Aucun ne rejoint le registre.',
            'Les ajouts et corrections proviennent tous d’avis antérieurs au 8 décembre, relus dans les PDF.',
            'Les mots recherchés, les liens incomplets et les délais de parution limitent la couverture.',
            'Les quatre ajouts sont des consultations. Aucun montant ne prouve une dépense effective.',
            'Le résultat de Barentin reste hors de la sélection de Noël. La saison est indéterminée.',
            'Le BOAMP de Molsheim mentionne 34 € HT sans unité explicite. La DECP conserve ses 1 500 € HT.',
            'Le relevé segmenté des pistes est établi avant le rapprochement des pièces jointes au registre.',
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dossier', type=Path, default=RACINE.parent / 'actualisation-boamp')
    parser.add_argument('--base', type=Path, default=RACINE / 'data/contrats.json',
                        help='Fonds de départ avant la mise à jour, extrait de Git')
    parser.add_argument('--telecharger', action='store_true', help='Recharger les sources publiques de la DILA')
    options = parser.parse_args()
    dossier = options.dossier.resolve()
    if dossier == RACINE or RACINE in dossier.parents:
        parser.error('Choisir un dossier de travail extérieur au dépôt.')
    urls, donnees, avis, sources = preparer(dossier, options.telecharger)
    registre = {m['id']: m for m in lire(options.base)}
    ajoutes = ajouts(sources)
    modifies = corrections(registre, sources)
    ids = {m['id'] for m in ajoutes + modifies}
    if len(ids) != len(ajoutes) + len(modifies):
        raise ValueError('Une décision dupliquée est à vérifier.')
    rapport = bilan(dossier, urls, donnees, avis, sources, registre, ajoutes, modifies)
    ecrire(dossier / 'ajouts.json', ajoutes)
    ecrire(dossier / 'corrections.json', modifies)
    ecrire(dossier / 'bilan.json', rapport)
    ecrire(dossier / 'sources.json', urls)
    print(f'{len(ajoutes)} consultations retrouvées. {len(modifies)} dossiers enrichis. '
          f'{len(ECARTS)} nouveaux avis hors sujet.')


if __name__ == '__main__':
    main()
