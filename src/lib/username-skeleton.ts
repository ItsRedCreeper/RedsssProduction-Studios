/** Map common Latin lookalikes onto ASCII so reserved names cannot hide behind homoglyphs. */
const CONFUSABLE_MAP: Record<string, string> = {
  а: "a",
  Α: "a",
  α: "a",
  е: "e",
  Ε: "e",
  ε: "e",
  о: "o",
  Ο: "o",
  ο: "o",
  р: "p",
  Ρ: "p",
  ρ: "p",
  с: "c",
  ϲ: "c",
  у: "y",
  х: "x",
  Χ: "x",
  χ: "x",
  і: "i",
  І: "i",
  ј: "j",
  ѕ: "s",
  ԁ: "d",
  ɡ: "g",
  ʀ: "r",
  ᴀ: "a",
  ᴄ: "c",
  ᴅ: "d",
  ᴇ: "e",
  ᴘ: "p",
  ᴙ: "r",
  ᴛ: "t",
  ᴜ: "u",
};

export function reservedUsernameSkeleton(value: string) {
  return [...value]
    .map((char) => CONFUSABLE_MAP[char] ?? char)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}
