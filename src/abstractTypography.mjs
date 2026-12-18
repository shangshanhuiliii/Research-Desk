// Only touch prose in the generated author section. A space after a period
// can also separate sentences, so require numeric context before joining it.
function decimal(match, whole, fraction, offset, text) {
  const left = text.slice(Math.max(0, offset - 45), offset);
  const right = text.slice(offset + match.length);
  if (/\b(?:fig(?:ure)?|table|algorithm|section|chapter|version|step|task|page|appendix|item|eq(?:uation)?)\.?[ \t]*$/i.test(left)) return match;
  if (!left.trim() || /[.?!][ \t]+$/.test(left)) return match;
  const quantity = /(?:\b(?:by|of|with|to|over|from|achieves?|reaches?|scored?|at|and|versus)|[’']s)[ \t]+$/i.test(left);
  const sign = /[=+−≥≤≈∼][ \t]*$/.test(left);
  const unit = /^[ \t]*(?:%|×|pp\b|pts?\b|points?\b|percentage\b|m(?:illion)?\b|b(?:illion)?\b)/i.test(right);
  const comparison = /^[ \t]*(?:[.,−]|to\b|and\b|with\b|respectively\b|absolute\b)/i.test(right);
  if (!sign && !(quantity && comparison) && !(unit && (quantity || match.includes(" .") ||
      /\b(?:scale|yet|additional)\s+$/i.test(left))) && whole !== "0") return match;
  return whole + "." + fraction;
}

// Join only recognized host fragments or repository path boundaries.
// A generic "URL + space + word" can consume the next word of the abstract.
function urls(text) {
  return text
    .replace(/\b(https?:)[ \t]+(?=\/\/[\w-]+\.[\w-]+)/gi, "$1")
    .replace(/\b(https?:\/\/gi)[ \t]+(?=thub\.com\/)/gi, "$1")
    .replace(/\b(https?:\/\/[\w.-]+\.)[ \t]+(?=github\.io\b|io\/)/gi, "$1")
    .replace(/\b(https?:\/\/(?:github\.com|huggingface\.co)\/(?:[\w.-]+-)?)[ \t]+(?=[\w.-]+\/[\w.-])/gi, "$1")
    .replace(/\b(https?:\/\/github\.com\/[\w.-]+\/)[ \t]+(?=[\w.-]*[-_][\w.-]+(?:\s|$|\/))/gi, "$1")
    .replace(/\b(https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/)[ \t]+(?=(?:tree|blob)\/)/gi, "$1");
}

export function abstractTypography(text) {
  const section = /^##[ \t]+作者摘要[ \t]*\r?\n/.exec(text);
  const messages = [];
  if (!section) return {replacement:text, messages};
  const rest = text.slice(section[0].length);
  const end = rest.search(/^#{1,6}[ \t]/m);
  const body = end < 0 ? rest : rest.slice(0, end);
  if (/^[ \t]*(?:[-*>#]|[0-9]+[.)][ \t])|[\x60\[\]$<>]/m.test(body)) return {replacement:text, messages};
  const numbers = body.replace(/\b(\d{1,3})(?:[ \t]+\.[ \t]*|\.[ \t]+)(\d{1,5})\b/g, decimal);
  const fixed = urls(numbers);
  if (numbers !== body) messages.push("作者摘要的小数点附近有多余空格");
  if (fixed !== numbers) messages.push("作者摘要中的网址被空格切断");
  return {replacement:section[0] + fixed + rest.slice(body.length), messages};
}
