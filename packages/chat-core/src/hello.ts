/**
 * A new bot's first words in the cloud: one fixed line in the language of the app the chat is opened in, so it is there
 * as the chat opens. The backend writes it (`threads.start`, `bots.create` with `greet`), so the lines are here by
 * themselves and not among the interface's strings, which come a language at a time.
 */
import { matchLocale, type LocaleCode } from './i18n/locales';

const HELLO: Record<LocaleCode, string> = {
  en: 'Hi, I’m {name}. Nice to meet you!',
  es: 'Hola, soy {name}. ¡Qué gusto conocerte!',
  fr: 'Bonjour, je suis {name}. C’est un plaisir de vous rencontrer !',
  de: 'Hallo, ich bin {name}. Schön, dich kennenzulernen!',
  it: 'Ciao, sono {name}. Piacere di conoscerti!',
  'pt-BR': 'Oi, eu sou {name}. Prazer em conhecer você!',
  nl: 'Hoi, ik ben {name}. Leuk je te ontmoeten!',
  pl: 'Cześć, jestem {name}. Miło cię poznać!',
  tr: 'Merhaba, ben {name}. Tanıştığımıza memnun oldum!',
  uk: 'Привіт, я {name}. Приємно познайомитися!',
  ru: 'Привет, я {name}. Приятно познакомиться!',
  ar: 'مرحبًا، أنا {name}. تشرفت بمعرفتك!',
  hi: 'नमस्ते, मैं {name} हूँ। आपसे मिलकर अच्छा लगा!',
  bn: 'হ্যালো, আমি {name}। আপনার সঙ্গে পরিচিত হয়ে ভালো লাগল!',
  id: 'Halo, saya {name}. Senang berkenalan dengan Anda!',
  vi: 'Xin chào, mình là {name}. Rất vui được gặp bạn!',
  th: 'สวัสดี เราคือ {name} ยินดีที่ได้รู้จัก',
  ja: 'こんにちは、{name}です。よろしくお願いします！',
  'zh-CN': '你好，我是{name}。很高兴认识你！',
  ko: '안녕하세요, {name}입니다. 만나서 반가워요!',
};

/** What a new bot says first. `language`: a language tag ("pt-PT", "hi-IN"); one with no line of its own, or none, is English. */
export function helloLine(name: string, language?: string): string {
  return HELLO[matchLocale(language ? [language] : [])].replace('{name}', () => name);
}
