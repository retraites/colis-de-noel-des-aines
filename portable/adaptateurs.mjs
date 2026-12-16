// Les pages de lecture restent utilisables sans raccordement à la base de travail.
export const notFound = () => { throw Error("Fiche absente"); };
export async function decisionsExercice() {
  return { disponible: false, parCode: new Map() };
}
