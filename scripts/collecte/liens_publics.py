"""Identifie les publications, y compris les anciens domaines et les liens courts."""

import ipaddress
import re
from urllib.parse import parse_qs, unquote, urlsplit, urlunsplit

# Les domaines servent aux recherches ciblées. Les liens de presse sont admis tous éditeurs confondus.
RESEAUX = {
    "x": ("X (ex-Twitter)", ("x.com", "twitter.com")),
    "instagram": ("Instagram", ("instagram.com",)),
    "reddit": ("Reddit", ("reddit.com",)),
    "threads": ("Threads", ("threads.com", "threads.net")),
    "linkedin": ("LinkedIn", ("linkedin.com",)),
    "facebook": ("Facebook", ("facebook.com",)),
    "youtube": ("YouTube", ("youtube.com",)),
    "dailymotion": ("Dailymotion", ("dailymotion.com",)),
    "bluesky": ("Bluesky", ("bsky.app",)),
    "mastodon": ("Mastodon", ("mastodon.social", "piaille.fr", "mamot.fr", "mastodon.tetaneutral.net")),
    "vimeo": ("Vimeo", ("vimeo.com",)),
    "flickr": ("Flickr", ("flickr.com",)),
    "soundcloud": ("SoundCloud", ("soundcloud.com",)),
    "peertube": ("PeerTube", ("peertube.fr", "framatube.org", "videos.im", "peertube.tv")),
    "tiktok": ("TikTok", ("tiktok.com",)),
}


# Journaux laissés hors des relevés automatiques. Le fonds « quotidiens » ne
# s'ouvre que sur demande.
RESERVES = ("leprogres.fr", "ledauphine.com", "estrepublicain.fr", "dna.fr", "lalsace.fr",
            "bienpublic.com", "lejsl.com", "vosgesmatin.fr", "republicain-lorrain.fr")


def adresse_publique(url):
    try:
        p = urlsplit(url)
        h = p.hostname or ""
        if p.scheme not in ("http", "https") or p.username is not None or p.password is not None or p.port not in (None, 80, 443):
            return False
        if not re.fullmatch(r"[a-z0-9.-]+", h) or "." not in h or h.endswith((".localhost", ".local", ".internal")):
            return False
        try:
            return ipaddress.ip_address(h).is_global
        except ValueError:
            return not h.rsplit(".", 1)[-1].isdigit()
    except (ValueError, TypeError):
        return False


def domaine(hote, racine):
    return hote == racine or hote.endswith("." + racine)


def reservee(url):
    return any(domaine(urlsplit(url).hostname or "", r) for r in RESERVES)


def publication(url, indice=None):
    """Renvoie (réseau, identifiant stable) pour un permalien, jamais pour un profil."""
    if not adresse_publique(url):
        return None
    p = urlsplit(url)
    h, chemin, params = p.hostname, unquote(p.path).rstrip("/"), parse_qs(p.query)
    valeur = lambda nom: params.get(nom, [""])[0]
    if domaine(h, "x.com") or domaine(h, "twitter.com"):
        m = re.fullmatch(r"/(?:[\w]+/status(?:es)?|i/(?:web/)?status)/(\d+)(?:/(?:photo|video)/\d+)?", chemin)
        if m:
            return "x", m[1]
    elif domaine(h, "instagram.com"):
        m = re.fullmatch(r"/(?:[\w.]+/)?(?:p|reels?|tv)/([\w-]+)(?:/embed(?:/captioned)?)?", chemin)
        if m:
            return "instagram", m[1]
    elif domaine(h, "threads.com") or domaine(h, "threads.net"):
        m = re.fullmatch(r"/(?:@[\w.]+/post|t)/([\w-]+)(?:/embed)?", chemin)
        if m:
            return "threads", m[1]
    elif domaine(h, "linkedin.com"):
        if chemin.startswith(("/posts/", "/feed/update/", "/embed/feed/update/")):
            m = re.search(r"(?:activity[-:]|ugcPost[-:]|share[-:])(\d{10,})", chemin, re.I)
            if m:
                return "linkedin", m[1]
    elif domaine(h, "reddit.com") or h == "redd.it":
        m = re.fullmatch(r"/([a-z0-9]+)", chemin) if h == "redd.it" else re.match(r"/(?:r/[^/]+/)?comments/([a-z0-9]+)(?:/|$)", chemin)
        if m:
            return "reddit", m[1]
    elif domaine(h, "facebook.com") or h == "fb.watch":
        if chemin in ("/permalink.php", "/story.php", "/photo.php", "/watch"):
            ident = valeur("story_fbid") or valeur("fbid") or valeur("v")
            if re.fullmatch(r"(?:\d+|pfbid[\w]+)", ident):
                return "facebook", ident
        m = re.search(r"/(?:posts|videos|reel|permalink)/(\d+|pfbid[\w]+)$|^/\d+_(\d+)$", chemin)
        if m:
            return "facebook", m[1] or m[2]
        if h == "fb.watch" and re.fullmatch(r"/[\w-]+", chemin):
            return "facebook", "watch/" + chemin[1:]
    elif domaine(h, "youtube.com") or domaine(h, "youtube-nocookie.com") or h == "youtu.be":
        ident = valeur("v") if chemin == "/watch" else ""
        if not ident:
            m = re.fullmatch(r"/([\w-]{11})" if h == "youtu.be" else r"/(?:shorts|embed|live)/([\w-]{11})", chemin)
            ident = m[1] if m else ""
        if re.fullmatch(r"[\w-]{11}", ident):
            return "youtube", ident
    elif domaine(h, "dailymotion.com") or h == "dai.ly":
        m = re.fullmatch(r"/([a-zA-Z0-9]+)" if h == "dai.ly" else r"/(?:embed/)?video/([a-zA-Z0-9]+)(?:_.*)?", chemin)
        if m:
            return "dailymotion", m[1]
    elif domaine(h, "bsky.app"):
        m = re.fullmatch(r"/profile/([^/]+)/post/([a-zA-Z0-9]+)", chemin)
        if m:
            return "bluesky", m[1].lower() + "/" + m[2]
    elif domaine(h, "tiktok.com"):
        m = re.fullmatch(r"/@[\w.]+/video/(\d+)", chemin)
        if m:
            return "tiktok", m[1]
    elif domaine(h, "vimeo.com"):
        m = re.fullmatch(r"/(?:video/|channels/[^/]+/)?(\d+)", chemin)
        if m:
            return "vimeo", m[1]
    elif domaine(h, "flickr.com"):
        m = re.fullmatch(r"/photos/[^/]+/(\d+)", chemin)
        if m:
            return "flickr", m[1]
    elif domaine(h, "soundcloud.com"):
        m = re.fullmatch(r"/([\w-]+)/([\w-]+)", chemin)
        if m and m[1] not in {"discover", "search", "tags", "charts", "pages", "stations", "you"} and m[2] not in {"sets", "likes", "followers", "tracks", "albums", "reposts"}:
            return "soundcloud", chemin
    elif indice == "peertube" or h in RESEAUX["peertube"][1]:
        m = re.fullmatch(r"/(?:w|videos/watch)/([\w-]{20,36})", chemin)
        if m:
            return "peertube", h + "/" + m[1]
    elif indice == "mastodon" or h in RESEAUX["mastodon"][1]:
        m = re.fullmatch(r"/@([\w.-]+)/(\d+)", chemin)
        if m:
            return "mastodon", h + "/" + m[2]
    return None


def cle_url(url):
    piece = publication(url)
    if piece:
        return "/".join(piece)
    p = urlsplit(url)
    params = [champ for champ in p.query.split("&") if not champ.lower().startswith(("utm_", "fbclid=", "gclid="))]
    return urlunsplit((p.scheme.lower(), p.netloc.lower(), p.path.rstrip("/"), "&".join(params), ""))
