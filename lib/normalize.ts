/**
 * Turns user input or an alias into a comparison key.
 *
 * - Unicode NFKD, then combining marks removed (accents: "Rápida" -> "rapida").
 * - Lowercased.
 * - Everything that is not a letter, digit, "#" or "+" is dropped, including
 *   spaces, so "Node.js", "node js" and "nodejs" share one key.
 * - "#" and "+" are kept on purpose: without them C, C# and C++ would collapse.
 */
export function normalize(input: string): string {
  return input
    .replace(/♯/g, "#") // musical sharp sign, as in "C♯"
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}#+]/gu, "");
}
