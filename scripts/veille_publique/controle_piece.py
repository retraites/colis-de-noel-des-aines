"""Connexion HTTPS bornée aux documents publics, sans redirection."""
import http.client
import ipaddress
import re
import socket
import ssl
import unicodedata
from urllib.parse import urlsplit


MAX_PDF = 12 * 1024 * 1024
ENV = {"LANG": "C.UTF-8", "PATH": "/usr/bin:/bin", "HOME": "/nonexistent"}


class Indisponible(RuntimeError):
    """Réessayer ultérieurement, sans inclure le document dans le message."""


def _adresse(source):
    # L'appelant a déjà vérifié l'appartenance de cette URL à la commune.
    if not isinstance(source, str) or len(source) > 2048 or not re.fullmatch(
            r"https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}/[a-zA-Z0-9_.%~/-]+", source):
        return None
    url = urlsplit(source)
    if len(url.hostname) > 253 or url.hostname.split(".")[-1] in {
            "localhost", "internal", "local", "onion", "intranet", "home", "lan", "invalid", "arpa"}:
        return None
    if (re.search(r"%(?![a-fA-F0-9]{2})|%(?:0.|1.|2[eEfF]|5[cC]|7[fF])", url.path)
            or any(t in ("", ".", "..") for t in url.path[1:].split("/"))):
        return None
    return url


def _publique(adresse):
    ip = ipaddress.ip_address(adresse)
    if not ip.is_global or ip.is_multicast or ip.is_reserved or ip.is_link_local or ip.is_loopback:
        return False
    if ip.version == 6:
        # IPv6 unicast natif uniquement, sans tunnel ni adresse IPv4 encapsulée.
        return (ip in ipaddress.ip_network("2000::/3") and ip.sixtofour is None
                and ip.teredo is None and ip.scope_id is None)
    return True


def _telecharger(url, *, delai=7):
    # Une seule résolution. Épingler l'adresse publique pour la connexion TCP
    # tout en conservant le nom d'origine pour TLS et l'en-tête Host.
    reponses = socket.getaddrinfo(url.hostname, 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    if not reponses or not all(_publique(r[4][0]) for r in reponses):
        return None
    famille, _, _, _, cible = min(reponses, key=lambda r: r[0] != socket.AF_INET)
    contexte = ssl.create_default_context()
    with socket.socket(famille, socket.SOCK_STREAM) as tcp:
        tcp.settimeout(delai)
        tcp.connect(cible)
        with contexte.wrap_socket(tcp, server_hostname=url.hostname) as tls:
            # Aucun proxy, cookie, secret, authentification ou suivi de redirection.
            requete = (f"GET {url.path} HTTP/1.1\r\nHost: {url.hostname}\r\n"
                       "Accept: application/pdf\r\nAccept-Encoding: identity\r\n"
                       "User-Agent: Collectif-colis/1\r\nConnection: close\r\n\r\n")
            tls.sendall(requete.encode("ascii"))
            with http.client.HTTPResponse(tls) as reponse:
                reponse.begin()
                if reponse.status in (408, 425, 429) or 500 <= reponse.status < 600:
                    raise Indisponible
                if (reponse.status != 200 or reponse.getheader("Content-Encoding", "identity") != "identity"
                        or reponse.headers.get_content_type() not in ("application/pdf", "application/octet-stream")):
                    return None
                taille = reponse.getheader("Content-Length")
                if taille is not None and (not re.fullmatch(r"[0-9]{1,9}", taille) or int(taille) > MAX_PDF):
                    return None
                corps = reponse.read(MAX_PDF + 1)
                if taille is not None and int(taille) != len(corps):
                    raise Indisponible
                if (len(corps) <= MAX_PDF and corps.startswith(b"%PDF-")
                        and corps.rstrip().endswith(b"%%EOF")):
                    return corps
    return None


def _normaliser(texte):
    return "".join(c for c in unicodedata.normalize("NFD", texte.casefold())
                   if not unicodedata.combining(c)).replace("’", "'")
