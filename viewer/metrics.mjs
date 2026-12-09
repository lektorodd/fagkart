// Character advance widths of Inter (weight 600, Lektorodd Fjord) at 100px, measured in Chromium with the font embedded in the viewer.
// Used at build time to size labels without a browser, so the layout is the same on every build.
export const SANS_600_AT_100 = {"0": 66, "1": 42.3, "2": 62.3, "3": 63.6, "4": 66.6, "5": 61.2, "6": 64, "7": 57.6, "8": 64, "9": 64, " ": 25.2, "!": 32.1, "\"": 52.3, "#": 64.4, "$": 65, "%": 100.4, "&": 66.3, "'": 32.6, "(": 37.3, ")": 37.3, "*": 54, "+": 67.3, ",": 31.9, "-": 46.5, ".": 31.9, "/": 37.9, ":": 31.9, ";": 32.9, "<": 67.3, "=": 67.3, ">": 67.3, "?": 54.3, "@": 99.9, "A": 72.8, "B": 65.9, "C": 73.7, "D": 72.2, "E": 60.5, "F": 58.8, "G": 74.9, "H": 74.6, "I": 27.7, "J": 58, "K": 70.3, "L": 56.5, "M": 92.2, "N": 75.9, "O": 76.9, "P": 64.5, "Q": 77.3, "R": 65.2, "S": 65, "T": 66, "U": 73.6, "V": 72.8, "W": 102, "X": 72, "Y": 71.3, "Z": 65.2, "[": 37.3, "\\": 37.9, "]": 37.3, "^": 48.1, "_": 46.9, "`": 35.1, "a": 57.4, "b": 62.4, "c": 58.3, "d": 62.4, "e": 59.1, "f": 38.9, "g": 62.5, "h": 61.2, "i": 26.2, "j": 26.2, "k": 56.9, "l": 26.2, "m": 90, "n": 61.2, "o": 60.9, "p": 62.4, "q": 62.4, "r": 39.7, "s": 54.9, "t": 35.3, "u": 61.2, "v": 58.7, "w": 83.9, "x": 56.9, "y": 58.8, "z": 56.6, "{": 45.5, "|": 35.9, "}": 45.5, "~": 67.3, "æ": 91.3, "ø": 60.9, "å": 57.4, "Æ": 101.3, "Ø": 76.9, "Å": 72.8, "é": 59.1, "è": 59.1, "ê": 59.1, "ö": 60.9, "ä": 57.4, "ü": 61.2, "Ö": 76.9, "Ä": 72.8, "Ü": 73.6, "–": 50, "—": 100, "·": 31.9, "’": 29.4, "«": 63.4, "»": 63.4, "×": 67.3, "²": 45.4, "³": 46.3, "√": 54.9, "≤": 54.9, "≥": 54.9, "≠": 54.9, "±": 67.3, "°": 45.8, "π": 54.8, "∑": 71.3, "∈": 87.1, "∩": 71.9, "∪": 73.2};

const FALLBACK = 58;
export function textWidth(text, px) {
  let w = 0;
  for (const ch of String(text)) w += SANS_600_AT_100[ch] ?? FALLBACK;
  return (w * px) / 100;
}

// Greedy word wrap, the same rule the browser uses for label text. Returns the lines and the widest line.
export function wrap(text, px, maxW) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let cur = '';
    for (const word of para.split(/\s+/)) {
      const trial = cur ? cur + ' ' + word : word;
      if (cur && textWidth(trial, px) > maxW) { lines.push(cur); cur = word; } else cur = trial;
    }
    lines.push(cur);
  }
  return { lines, w: Math.ceil(Math.max(...lines.map((l) => textWidth(l, px)))) };
}
