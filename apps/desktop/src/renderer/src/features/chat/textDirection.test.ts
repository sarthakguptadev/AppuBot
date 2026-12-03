import { describe, expect, it } from "vitest";
import { textDirection } from "./textDirection";

describe("textDirection", () => {
  const cases: Array<[string, "rtl" | "ltr"]> = [
    ["React هي مكتبة لبناء واجهات المستخدم", "rtl"],
    ["شغّل pnpm install بعدين", "rtl"],
    ["استخدم TypeScriptLanguageServer", "rtl"],
    ["راجع pnpm.io/installation/and/more/details/here للتفاصيل", "rtl"],
    ["API https://x.io/a والتفاصيل هنا", "rtl"],
    ["The Arabic word مرحبا means hello", "ltr"],
    ["Meeting with محمد عبد الرحمن at 5", "ltr"],
    ["Set process.env.NODE_ENV in config.ts for مرحبا", "ltr"],
  ];

  it.each(cases)("%s -> %s", (text, expected) => {
    expect(textDirection(text)).toBe(expected);
  });
});
