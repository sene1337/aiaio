// The J-space lexicon: which pixel object a thought word becomes. Rules are
// ordered (first match wins) and matched against the lowercased raw word, so
// the model's category murmurs ("hung?", "diff it"), task words, and project
// names all turn into objects. A word no rule claims becomes a sigil: a
// small carved block grown from the word itself. Coverage was measured on
// the real archive (scratch script), not guessed.

export type IconId =
  | 'hourglass' | 'loop' | 'rewind' | 'crackedcheck' | 'magnifier' | 'question' | 'overflow' | 'spark'
  | 'robot' | 'person' | 'speech' | 'plane' | 'envelope' | 'document' | 'book' | 'kanban' | 'gear'
  | 'key' | 'lock' | 'power' | 'database' | 'pickaxe' | 'target' | 'code' | 'cloud' | 'chart'
  | 'coin' | 'terminal' | 'pencil' | 'bug' | 'wrench' | 'flame' | 'bulb' | 'castle' | 'shield'
  | 'scale' | 'flag' | 'arrow' | 'clock' | 'eye' | 'heart' | 'gamepad' | 'puzzle' | 'bubble';

export type IconHue = 'cool' | 'violet' | 'cyan' | 'mint' | 'amber' | 'red' | 'clay';

const RULES: Array<[RegExp, IconId]> = [
  // the model's own murmurs first: they are the most common thoughts of all
  [/^(still )?waiting$|^hung\??$|^poll( again)?$|^no response$|timeout|^slow$|stall|latency|^wait$/, 'hourglass'],
  [/^retry$|again|^once more$|^from the top$|^clean slate$|restart|reload|^redo|rerun|repeat|^loop|^sync|^cycle|^turn$|rebuild|^changes?$/, 'loop'],
  [/revert|bisect|worked before|what changed|^diff|regression|rollback|^undo|^back$/, 'rewind'],
  [/^passed\??$|^really\??$|green but wrong|false|mock/, 'crackedcheck'],
  [/too much|losing it|forgetting|what was i doing|context|memory|maximum|^limit|overflow|compact|^load$/, 'overflow'],
  [/there it is|back on track|^ok\. ok\.$|found it|^great$|^done$|approv|^agree|^sure$|fixed|^works?$|success|^yes$/, 'spark'],
  [/which file|citation|is that real|does this exist|why though|^hm+$|question|^whats|what if|\?$/, 'question'],
  [/^exit code|stderr|wrong flag|^tool$|^fix|repair/, 'wrench'],
  [/^bug|error|fail|issue|problem|^wrong$|worse|broken|^stuck$/, 'bug'],
  [/fuck|damn|panic|urgent|^shit/, 'flame'],
  // work and inspection
  [/check|^look|review|audit|investigat|analy|research|search|^find|verif|triage|inspect|examin|^smoke|^test|trace|curat|adversar/, 'magnifier'],
  [/^mining$|extract|deriv|^dig/, 'pickaxe'],
  [/^goal|target|precision|^score|focus|^aim|instinct|careful|exactly/, 'target'],
  [/kanban|^tasks?$|queue|board|backlog|^plans?$|planning|phase|^step|workflow|todo|slice|^wave|agenda/, 'kanban'],
  [/^first$|^next$|^last$|^then$|reached|milestone|^almost$|^status/, 'flag'],
  [/^ok so$|^one thing$|^lets$|^doing$|thinking|^think$|^hm/, 'bubble'],
  // agents and people
  [/^agents?$|claude|opus|hermes|hypatia|^models?$|assistant|subagent|observer|analyst|worker|executor|openclaw|gemini|chatgpt|grok|fable|llm|^sene$|bot$|corrector|extractor|verifier|trainer|commentator|codex/, 'robot'],
  [/^brad|^users?$|speaker|mills|everyone|people|person|human|^you|profile|^soul/, 'person'],
  [/meeting|conversation|^chat|^talk|podcast|reply|^said$|^tell|answer|response|^message|questions|hello|deadpan/, 'speech'],
  [/telegram|^send|^sent$|^push|deliver|^post|nostr/, 'plane'],
  [/e-?mail|inbox|gmail|^mail/, 'envelope'],
  // things and places
  [/^files?$|folder|^info$|notes|^docs?$|page|transcript|draft|primer|article|report|^card|artifact|readme|instructions|markdown|^topic|^item/, 'document'],
  [/wiki|^book|library|knowledge|canonical|^source|^read/, 'book'],
  [/system|config|setup|settings|routing|classifier|pipeline|process|default|custom|install|modify|updat|wired|^exec|^runs?$|running|conversion|ingest|^work(ing)?$|manage/, 'gear'],
  [/permission|auth|access|^keys?$|1password|password|grant/, 'key'],
  [/private|privacy|read-only|secret|untrusted|^lock|security/, 'lock'],
  [/^boot|^start|launch|^init|begin|^open$|^stop$|shutdown/, 'power'],
  [/gbrain|database|^db$|index|shard|bucket|storage|attio|ledger|^brain/, 'database'],
  [/^code$|github|^git|commit|repo|script|function|shadcn|ascii|^build|feature|implement|^hooks?$|architecture/, 'code'],
  [/drive|icloud|cloud|upload|download|google|firecrawl|external|browser|^web/, 'cloud'],
  [/^tokens?\??$|^rate$|usage|stats|analysis|percent/, 'chart'],
  [/bitcoin|^\$|account|fund|budget|cost|price|^pay|money|spent|acquisition/, 'coin'],
  [/session|terminal|command|shell|^cli$|computer|workspace|studio|desktop|prompt|^local$|^node$/, 'terminal'],
  [/writ|^edit|^create|^made$|added|concise|structured/, 'pencil'],
  [/^idea|concept|^sense|improve|intelligen|better|^know/, 'bulb'],
  [/citadel/, 'castle'],
  [/shield|^safe|guard|rigorous/, 'shield'],
  [/attribut|^takes?$|balance|^fair|judge/, 'scale'],
  [/^follow|^route|^path|through|^into$|migrate|connect|gateway|forward|^down$|fallback/, 'arrow'],
  [/morning|yesterday|daily|^time$|^20\d\d$|^date|schedule|later/, 'clock'],
  [/visual|picture|^see$|watch|^view/, 'eye'],
  [/health|^body|^love|^help/, 'heart'],
  [/^game|aiaio|^level|^play|interactive/, 'gamepad'],
  [/^skills?$|puzzle/, 'puzzle'],
];

const HUES: Partial<Record<IconId, IconHue>> = {
  hourglass: 'amber', loop: 'cyan', rewind: 'violet', crackedcheck: 'amber', overflow: 'red', spark: 'mint',
  question: 'violet', wrench: 'clay', bug: 'red', flame: 'red', coin: 'amber', key: 'amber', lock: 'violet',
  robot: 'cyan', person: 'mint', castle: 'violet', heart: 'red', power: 'mint', gamepad: 'mint',
};

export interface JIcon { id: IconId | 'sigil' | 'number'; hue: IconHue }

export function iconFor(raw: string): JIcon {
  const w = raw.toLowerCase().trim();
  if (/^\d[\d,.]*$/.test(w)) return { id: 'number', hue: 'cyan' };
  for (const [re, id] of RULES) if (re.test(w)) return { id, hue: HUES[id] ?? 'cool' };
  return { id: 'sigil', hue: 'violet' };
}
