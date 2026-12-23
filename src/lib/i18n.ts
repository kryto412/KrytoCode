import { TRANSLATIONS } from './translations.ts';

export type Language = 'en' | 'uz' | 'ru';

export const LANGUAGES: { id: Language; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'uz', name: 'O‘zbekcha' },
  { id: 'ru', name: 'Русский' },
];

/** The app language for a system language such as "uz-Latn-UZ". */
export const languageOf = (code: string): Language => (/^uz\b/i.test(code) ? 'uz' : /^ru\b/i.test(code) ? 'ru' : 'en');

/** Windows is asked directly, because the browser part of the app does not know Uzbek. */
const systemLanguage = (): Language => (typeof window === 'undefined' ? 'en' : languageOf(window.krytocode?.systemLanguage || navigator.language));

let current: Language = systemLanguage();

export const language = (): Language => current;
/** Set while the app draws itself, so every text after it is in this language. Without one, Windows decides. */
export const setLanguage = (chosen?: Language): void => {
  current = chosen ?? systemLanguage();
};

type Values = Record<string, string | number | undefined | null>;
const fill = (text: string, values: Values): string => text.replace(/\{(\w+)\}/g, (blank, name: string) => (name in values ? String(values[name] ?? '') : blank));
const find = (key: string): string | undefined => (current === 'en' ? undefined : TRANSLATIONS[key]?.[current === 'uz' ? 0 : 1]);

/** The text in the user's language. The English text is the key; without a translation it is shown as it is. */
export const tr = (key: string, values: Values = {}): string => fill(find(key) ?? key, values);

/** A text with a number in it. Russian has three forms: 1 файл, 2 файла, 5 файлов. */
export function trn(n: number, one: string, other: string, values: Values = {}): string {
  const forms = find(other)?.split('|');
  const text = !forms ? (n === 1 ? one : other) : forms.length === 1 ? forms[0] : forms[['one', 'few'].indexOf(new Intl.PluralRules('ru').select(n))] ?? forms[2];
  return fill(text, { n, ...values });
}

/** Marks a text in a constant, to be translated with tr() where it is shown. */
export const msg = <T extends string>(text: T): T => text;

/** For a model's instructions: which language to answer in. Nothing for English. */
export const answerIn = (): string => (current === 'uz' ? ' Write in Uzbek, in the Latin alphabet.' : current === 'ru' ? ' Write in Russian.' : '');
