import source from "../public/donnees/marches.json";
import type { Market } from "./catalogue";
export const markets = source as unknown as Market[];
