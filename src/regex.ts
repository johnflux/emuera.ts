import { EraError } from "./model.js";

let characterClasses: Record<string, string> | undefined;
const groupOrders = new WeakMap<RegExp, readonly number[]>();

function regexSyntax(pattern: string): string {
  let result = "", inClass = false, classStart = 0;
  const scopes: string[][] = [[]];
  const closeOptions = (): void => { result += ")".repeat(scopes.at(-1)!.length); };
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === "\\") {
      result += c + (pattern[++i] ?? "");
      continue;
    }
    if (c === "[" && !inClass) { inClass = true; classStart = i + 1; result += c; continue; }
    if (inClass) {
      // .NET treats a leading ] (also after ^) as a class member.
      if (c === "]" && (i === classStart || i === classStart + 1 && pattern[classStart] === "^")) {
        result += "\\]";
        continue;
      }
      if (c === "]") inClass = false;
      result += c;
      continue;
    }
    if (c === "]") { result += "\\]"; continue; }
    if (c === "(") {
      const option = /^\(\?([ims]+(?:-[ims]+)?|-[ims]+)\)/.exec(pattern.slice(i));
      if (option) {
        scopes.at(-1)!.push(option[1]!);
        result += `(?${option[1]}:`;
        i += option[0].length - 1;
        continue;
      }
      scopes.push([]);
    } else if (c === "|") {
      // Options continue into later alternatives without changing their precedence.
      closeOptions();
      result += "|" + scopes.at(-1)!.map((option) => `(?${option}:`).join("");
      continue;
    } else if (c === ")") {
      closeOptions();
      if (scopes.length > 1) scopes.pop();
      else scopes[0] = [];
    }
    result += c;
  }
  closeOptions();
  return result;
}

/** V8 before 12.5 (Node 22) rejects modifier groups such as (?i:a). */
const nativeModifiers = ((): boolean => {
  try { new RegExp("(?i:a)", "u"); return true; }
  catch (error) { if (error instanceof SyntaxError) return false; throw error; }
})();

let casedCharacters: string | undefined;
const caseVariants = new Map<string, string>();
/** Every character that only a case-insensitive match of this class body or single atom accepts, as V8 folds case. */
function caseInsensitiveExtras(body: string): string {
  const known = caseVariants.get(body);
  if (known !== undefined) return known;
  if (casedCharacters === undefined) {
    casedCharacters = "";
    const cased = /[\p{Changes_When_Casemapped}\p{Changes_When_Casefolded}]/u;
    for (let code = 0; code < 0x20000; code++) {
      const c = String.fromCodePoint(code);
      if (cased.test(c)) casedCharacters += c;
    }
  }
  const exact = new RegExp(`[${body}]`, "u");
  const extras = (casedCharacters.match(new RegExp(`[${body}]`, "giu")) ?? []).filter((c) => !exact.test(c)).join("");
  if (caseVariants.size >= 4096) caseVariants.clear();
  caseVariants.set(body, extras);
  return extras;
}

/**
 * Rewrites a pattern with (?ims-ims:...) groups to one without them, for engines that lack modifiers. The result
 * needs no i, m or s flag: those passed in `flags` are written into the pattern too. Capture numbers don't change.
 */
export function expandModifiers(pattern: string, flags = ""): string {
  type Options = { i: boolean; m: boolean; s: boolean };
  const scopes: Options[] = [{ i: flags.includes("i"), m: flags.includes("m"), s: flags.includes("s") }];
  const lineEnd = "\\n\\r\\u2028\\u2029";
  const atom = /\\(?:u\{[0-9a-fA-F]+\}|u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|c[a-zA-Z]|[pP]\{[^}]*\}|k<[^>]*>|[1-9]\d*|[^])|\[(?:\\[^]|[^\]\\])*\]|\(\?(?:<[^=!>][^>]*>|<?[=!]|[ims]*(?:-[ims]+)?:)|\{\d+(?:,\d*)?\}|[^]/uy;
  let result = "";
  for (let match; (match = atom.exec(pattern));) {
    const token = match[0], options = scopes.at(-1)!;
    const modifier = /^\(\?([ims]*)(?:-([ims]+))?:$/.exec(token);
    if (modifier) {
      const next = { ...options };
      for (const name of modifier[1]!) next[name as keyof Options] = true;
      for (const name of modifier[2] ?? "") next[name as keyof Options] = false;
      scopes.push(next);
      result += "(?:";
    } else if (token.startsWith("(")) { scopes.push(options); result += token; }
    else if (token === ")") { if (scopes.length > 1) scopes.pop(); result += token; }
    else if (token === "." && options.s) result += "[^]";
    else if (token === "^" && options.m) result += `(?<![^${lineEnd}])`;
    else if (token === "$" && options.m) result += `(?![^${lineEnd}])`;
    else if (!options.i || /^(?:[.^$*+?|]|\{\d.*\})$/.test(token)) result += token;
    else if (/^\\(?:k<|[1-9])/.test(token))
      throw new EraError(`Invalid regular expression: case-insensitive back-reference ${token} beside inline options needs Node.js 23 or newer`);
    else if (token.length > 1 && token.startsWith("[")) {
      const negated = token[1] === "^";
      const body = token.slice(negated ? 2 : 1, -1);
      const extras = body ? caseInsensitiveExtras(body) : "";
      // The extras go first, so a leading literal hyphen must not turn into a range.
      result += extras ? `[${negated ? "^" : ""}${extras}${body.startsWith("-") ? "\\" : ""}${body}]` : token;
    } else {
      const extras = /^[[\]{}]$/.test(token) ? "" : caseInsensitiveExtras(token);
      result += extras ? `[${extras}${token}]` : token;
    }
  }
  return result;
}

/** Compiles a .NET pattern using the runtime's current JavaScript translation. */
export function compileRegex(pattern: string): RegExp {
  let source = pattern;
  let flags = "gu";
  const leading = /^\(\?([ims]+)\)/.exec(source);
  if (leading) {
    source = source.slice(leading[0].length);
    for (const flag of leading[1]!) if (!flags.includes(flag)) flags += flag;
  }
  source = regexSyntax(source);
  // .NET accepts escaped punctuation that JS rejects under the Unicode flag.
  source = source.replace(/\\(.)/g, (escape: string, character: string) =>
    /^[ ,#=!:%&@<>;"'`~]$/.test(character) ? character : escape);
  source = regexCharacterClasses(source);
  try {
    if (!nativeModifiers && /\(\?(?:[ims]+(?:-[ims]+)?|-[ims]+):/.test(source)) {
      source = expandModifiers(source, flags);
      flags = "gu";
    }
    return new RegExp(source, flags);
  }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new EraError(`Invalid regular expression: ${error.message}`);
  }
}

/** .NET's predefined classes use Unicode categories, not JavaScript's ASCII \w and \d. */
export function regexCharacterClasses(pattern: string): string {
  if (!/\\[wWdDbBsS]/.test(pattern)) return pattern;
  if (!characterClasses) {
    const word = /[\p{L}\p{Mn}\p{Nd}\p{Pc}]/u, digit = /\p{Nd}/u, space = /[\u0009-\u000d\u0085\p{Z}]/u;
    const ranges = (predicate: (c: string) => boolean): string => {
      let body = "", start = -1;
      const escape = (code: number): string => `\\u${code.toString(16).padStart(4, "0")}`;
      for (let code = 0; code <= 0x10000; code++) {
        if (code < 0x10000 && predicate(String.fromCharCode(code))) { if (start < 0) start = code; }
        else if (start >= 0) {
          body += escape(start) + (code - 1 === start ? "" : `-${escape(code - 1)}`);
          start = -1;
        }
      }
      return body;
    };
    characterClasses = {};
    for (const [name, regex] of [["w", word], ["d", digit], ["s", space]] as const) {
      characterClasses[name] = ranges((c) => regex.test(c));
      characterClasses[name.toUpperCase()] = ranges((c) => !regex.test(c));
    }
  }
  const classes = characterClasses, boundaryWord = `[${classes.w}\\u200c\\u200d]`;
  let result = "", inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === "\\") {
      const next = pattern[++i];
      if (next === undefined) { result += "\\"; break; }
      if (next in classes) result += inClass ? classes[next] : `[${classes[next]}]`;
      else if (!inClass && (next === "b" || next === "B")) {
        result += next === "b"
          ? `(?:(?<!${boundaryWord})(?=${boundaryWord})|(?<=${boundaryWord})(?!${boundaryWord}))`
          : `(?:(?<!${boundaryWord})(?!${boundaryWord})|(?<=${boundaryWord})(?=${boundaryWord}))`;
      } else result += "\\" + next;
    } else {
      if (c === "[") inClass = true;
      if (c === "]") inClass = false;
      result += c;
    }
  }
  return result;
}

/** .NET numbers unnamed captures first, followed by named captures in declaration order. */
export function regexGroupOrder(regex: RegExp): readonly number[] {
  const cached = groupOrders.get(regex);
  if (cached) return cached;
  const pattern = regex.source;
  const unnamed = [0], named: number[] = [];
  let index = 0, inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") { i++; continue; }
    if (c === "[") { inClass = true; continue; }
    if (c === "]") { inClass = false; continue; }
    if (c !== "(" || inClass) continue;
    if (pattern[i + 1] !== "?") unnamed.push(++index);
    else if (pattern[i + 2] === "<" && !["=", "!"].includes(pattern[i + 3] ?? "")) named.push(++index);
  }
  const order = [...unnamed, ...named];
  groupOrders.set(regex, order);
  return order;
}

export function replaceRegex(source: string, regex: RegExp, replacement: string): string {
  const order = regexGroupOrder(regex);
  let result = "", end = 0;
  for (const match of source.matchAll(regex)) {
    const at = match.index;
    const group = (name: string): string | undefined => {
      if (match.groups && Object.hasOwn(match.groups, name)) return match.groups[name] ?? "";
      if (!/^\d+$/.test(name)) return undefined;
      const index = order[Number(name)];
      return index === undefined ? undefined : match[index] ?? "";
    };
    const value = replacement.replace(/\$(?:\{([^}]+)\}|(\d+)|([$&`'+_]))/g, (token: string, name: string | undefined, number: string | undefined, special: string | undefined) => {
      if (name !== undefined || number !== undefined) return group(name ?? number!) ?? token;
      switch (special) {
        case "$": return "$";
        case "&": return match[0];
        case "`": return source.slice(0, at);
        case "'": return source.slice(at + match[0].length);
        case "_": return source;
        case "+": return match[order.at(-1)!] ?? "";
        default: return token;
      }
    });
    result += source.slice(end, at) + value;
    end = at + match[0].length;
  }
  return result + source.slice(end);
}
