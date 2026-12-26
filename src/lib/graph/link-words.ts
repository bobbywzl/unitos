// The words that ask for links, in the languages a command is most often
// typed in. A link is stored only when the model says the command asks for
// links AND the reader's own words name one: the model's reading alone is
// not enough to put links in the project. The list is wide on the verbs for
// linking and leaves out words a command to extract uses ("related to",
// "about the relation between").
const LINK_WORDS: RegExp[] = [
  /\b(?:inter|hyper)?link(?:s|ed|ing)?\b/i,
  /\bconnect(?:s|ed|ing|ion|ions)?\b/i,
  /\bcross[-\s]?referenc(?:e|es|ed|ing)\b/i,
  /\btie\b[^.?!\n]{0,60}\btogether\b/i,
  /链接|連結|连接|連接|关联|關聯|串联|串聯|连起来|連起來|联系起来|聯繫起來/,
  /\b(?:enlaza\w*|enlace\w*|vincul\w*|conect\w*)/i, // es, pt
  /\b(?:relie\w*|lien|liens|lier|connecte\w*)\b/i, // fr
  /\b(?:verkn(?:ü|ue)pf\w*|verbind\w*|verlink\w*)/i, // de
  /リンク|関連付け|結びつけ|つなげ|つなぐ/, // ja
  /링크|연결/, // ko
];

/** The text names a link: one of the words that ask for links is in it. */
export function namesLinks(text: string): boolean {
  return LINK_WORDS.some((rx) => rx.test(text));
}
