// spec 045 §4-2 — 화면 한글 자판(두벌식) 조합기. 누른 자모 목록 → 완성된 글자.
//   지우기는 마지막 자모 하나(조합 중인 글자를 한 단계씩 되돌림).

const CHO = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];
const JUNG = ["ㅏ", "ㅐ", "ㅑ", "ㅒ", "ㅓ", "ㅔ", "ㅕ", "ㅖ", "ㅗ", "ㅘ", "ㅙ", "ㅚ", "ㅛ", "ㅜ", "ㅝ", "ㅞ", "ㅟ", "ㅠ", "ㅡ", "ㅢ", "ㅣ"];
const JONG = ["", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];

const VOWEL_PAIR: Record<string, string> = {
  "ㅗㅏ": "ㅘ", "ㅗㅐ": "ㅙ", "ㅗㅣ": "ㅚ", "ㅜㅓ": "ㅝ", "ㅜㅔ": "ㅞ", "ㅜㅣ": "ㅟ", "ㅡㅣ": "ㅢ",
};
const JONG_PAIR: Record<string, string> = {
  "ㄱㅅ": "ㄳ", "ㄴㅈ": "ㄵ", "ㄴㅎ": "ㄶ", "ㄹㄱ": "ㄺ", "ㄹㅁ": "ㄻ", "ㄹㅂ": "ㄼ", "ㄹㅅ": "ㄽ", "ㄹㅌ": "ㄾ", "ㄹㅍ": "ㄿ", "ㄹㅎ": "ㅀ", "ㅂㅅ": "ㅄ",
};
const JONG_SPLIT: Record<string, [string, string]> = Object.fromEntries(
  Object.entries(JONG_PAIR).map(([k, v]) => [v, [k[0], k[1]] as [string, string]]),
);

export const isVowel = (j: string) => JUNG.includes(j);
export const isConsonant = (j: string) => CHO.includes(j);

type Syl = { cho?: string; jung?: string; jong?: string; raw?: string };

function render(s: Syl): string {
  if (s.raw) return s.raw;
  if (s.cho && s.jung) {
    const c = CHO.indexOf(s.cho);
    const v = JUNG.indexOf(s.jung);
    const t = JONG.indexOf(s.jong ?? "");
    if (c >= 0 && v >= 0 && t >= 0) return String.fromCharCode(0xac00 + (c * 21 + v) * 28 + t);
  }
  return (s.cho ?? "") + (s.jung ?? "") + (s.jong ?? "");
}

/** 자모(및 공백 등) 목록을 글자로 조합 */
export function composeHangul(keys: string[]): string {
  const out: Syl[] = [];
  let cur: Syl | null = null;
  const push = () => {
    if (cur) out.push(cur);
    cur = null;
  };
  for (const k of keys) {
    if (isConsonant(k)) {
      if (!cur) cur = { cho: k };
      else if (cur.cho && !cur.jung) {
        push();
        cur = { cho: k };
      } else if (cur.jung && !cur.cho) {
        push();
        cur = { cho: k };
      } else if (cur.cho && cur.jung && !cur.jong) {
        if (JONG.includes(k)) cur.jong = k;
        else {
          push();
          cur = { cho: k };
        }
      } else if (cur.jong) {
        const pair = JONG_PAIR[cur.jong + k];
        if (pair) cur.jong = pair;
        else {
          push();
          cur = { cho: k };
        }
      }
    } else if (isVowel(k)) {
      if (!cur) cur = { jung: k };
      else if (cur.cho && !cur.jung) cur.jung = k;
      else if (cur.jung && !cur.jong) {
        const pair = VOWEL_PAIR[cur.jung + k];
        if (pair) cur.jung = pair;
        else {
          push();
          cur = { jung: k };
        }
      } else if (cur.jong) {
        // 받침이 다음 글자의 첫소리로 넘어간다(간 + ㅏ → 가나)
        const split = JONG_SPLIT[cur.jong];
        let moved: string;
        if (split) {
          cur.jong = split[0];
          moved = split[1];
        } else {
          moved = cur.jong;
          cur.jong = undefined;
        }
        push();
        cur = { cho: moved, jung: k };
      }
    } else {
      push();
      out.push({ raw: k });
    }
  }
  push();
  return out.map(render).join("");
}

/** 쌍자음 — 한 번 더 누르면 바뀐다(ㄱ→ㄲ) */
export const DOUBLE: Record<string, string> = { "ㄱ": "ㄲ", "ㄷ": "ㄸ", "ㅂ": "ㅃ", "ㅅ": "ㅆ", "ㅈ": "ㅉ", "ㅐ": "ㅒ", "ㅔ": "ㅖ" };

/** 두벌식 자판 3줄 */
export const KEY_ROWS: string[][] = [
  ["ㅂ", "ㅈ", "ㄷ", "ㄱ", "ㅅ", "ㅛ", "ㅕ", "ㅑ", "ㅐ", "ㅔ"],
  ["ㅁ", "ㄴ", "ㅇ", "ㄹ", "ㅎ", "ㅗ", "ㅓ", "ㅏ", "ㅣ"],
  ["ㅋ", "ㅌ", "ㅊ", "ㅍ", "ㅠ", "ㅜ", "ㅡ"],
];
