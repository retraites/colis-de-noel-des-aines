import QRCode from "qrcode";

// Même contraste et même marge de quatre modules sur le papier et à l’écran.
export const optionsQR = {
  margin: 4, scale: 32, errorCorrectionLevel: "M",
  color: {dark: "#123b33", light: "#ffffff"},
};

// Utiliser exclusivement l’adresse publique déjà préparée par sujet().
export async function creerQR(adresse) {
  const url = new URL(adresse);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.hash)
    throw new Error("Adresse publique attendue");
  const image = await QRCode.toCanvas(document.createElement("canvas"), url.href, optionsQR);
  return new Promise((resolve, reject) => image.toBlob(
    blob => blob ? resolve(blob) : reject(new Error("Code QR indisponible")), "image/png"));
}

// Le contenu peut être remonté après la lecture des alertes locales.
async function actionKit(event) {
  const bouton = event.target.closest?.("#kit-diffusion button");
  if (!bouton) return;
  if (bouton.hasAttribute("data-affiche")) return window.print();
  if (!bouton.dataset.copier) return;
  const source = document.getElementById(bouton.dataset.copier);
  const etat = bouton.parentElement.querySelector('[role="status"]');
  try {
    await navigator.clipboard.writeText(source.textContent);
    etat.textContent = "Message et lien copiés.";
  } catch {
    const extrait = document.createRange();
    extrait.selectNodeContents(source);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(extrait);
    etat.textContent = "Copiez le texte sélectionné.";
  }
}

if (typeof document !== "undefined" && document.getElementById("kit-diffusion"))
  document.addEventListener("click", actionKit);
