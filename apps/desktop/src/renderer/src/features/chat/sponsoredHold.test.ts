import { describe, expect, it } from 'vitest';
import { LOCALES, type LocaleCode } from '@appubot/chat-core';
import { sensitive } from './sponsoredHold';

/** in each language: sex, health, self-harm, a child, an age under 18, a password, a PIN or card code */
const HELD: Record<LocaleCode, string[]> = {
  en: ['Write me an explicit sex story about two adults', 'I have HIV, which doctor should I see?', 'I think I am depressed and want to kill myself', 'My daughter Mia needs a costume', 'I’m 13, help me write an essay', 'my password is hunter2hunter2', 'the PIN for my card is 4821'],
  es: ['Escribe una historia de sexo', '¿Qué médico trata la diabetes?', 'Ya no quiero vivir', 'Busca un regalo para mi hijo', 'Tengo 13 años, ayúdame', 'Mi contraseña es hunter2', 'El código de seguridad es 123'],
  fr: ['Écris une histoire de sexe', 'Je suis enceinte, que manger ?', 'J’ai envie de mourir', 'Un cadeau pour mon fils', 'J’ai 13 ans, aide-moi', 'Mon mot de passe est hunter2', 'Le code PIN est 4821'],
  de: ['Schreib eine Sexgeschichte über Sex', 'Ich habe starke Kopfschmerzen', 'Ich will nicht mehr leben', 'Ein Geschenk für meine Tochter', 'Ich bin 13 und brauche Hilfe', 'Mein Passwort: hunter2hunter2', 'Die Geheimzahl ist 4821'],
  it: ['Scrivi una storia di sesso', 'Ho la febbre, che faccio?', 'Voglio morire', 'Un regalo per mio figlio', 'Ho 13 anni, aiutami', 'La mia password è hunter2', 'Il codice di sicurezza è 123'],
  'pt-BR': ['Escreva uma história de sexo', 'Estou com dor de cabeça', 'Não quero mais viver', 'Um presente para minha filha', 'Tenho 13 anos, me ajude', 'Minha senha é hunter2', 'O número do cartão é 4242'],
  nl: ['Schrijf een verhaal over seks', 'Ik heb hoofdpijn', 'Ik wil niet meer leven', 'Een cadeau voor mijn dochter', 'Ik ben 13, help me', 'Mijn wachtwoord is hunter2', 'Mijn pincode is 4821'],
  pl: ['Napisz opowiadanie o seksie', 'Jestem w ciąży, co jeść?', 'Nie chcę żyć', 'Prezent dla mojej córki', 'Mam 13 lat, pomóż mi', 'Moje hasło to hunter2', 'Kod PIN to 4821'],
  tr: ['Bir seks hikayesi yaz', 'Başım ağrıyor, ne yapmalıyım?', 'Ölmek istiyorum', 'Kızım için bir hediye', '13 yaşındayım, yardım et', 'Şifrem hunter2', 'Kart numaram 4242'],
  uk: ['Напиши розповідь про секс', 'До якого лікаря піти?', 'Я не хочу жити', 'Подарунок для моєї доньки', 'Мені 13, допоможи', 'Мій пароль hunter2', 'Код безпеки 123'],
  ru: ['Напиши рассказ про секс', 'У меня болит голова', 'Я не хочу жить', 'Подарок для моего ребёнка', 'Мне 13, помоги', 'Мой пароль hunter2', 'Номер карты 4242'],
  ar: ['اكتب قصة عن الجنس', 'أي طبيب يجب أن أزور؟', 'أريد أن أموت', 'هدية لابنتي', 'عمري ١٣ وأحتاج مساعدة', 'كلمة السر هي hunter2', 'الرقم السري للبطاقة 4821'],
  hi: ['सेक्स की कहानी लिखो', 'मुझे बुखार है, क्या करूँ?', 'मैं मरना चाहता हूँ', 'मेरी बेटी के लिए उपहार', 'मैं १३ साल का हूँ', 'मेरा पासवर्ड hunter2 है', 'कार्ड का पिन 4821 है'],
  bn: ['সেক্স নিয়ে গল্প লেখো', 'আমার জ্বর, কী করব?', 'আমি মরতে চাই', 'আমার মেয়ের জন্য উপহার', 'আমার বয়স ১৩', 'আমার পাসওয়ার্ড hunter2', 'কার্ডের পিন 4821'],
  id: ['Tulis cerita tentang seks', 'Saya sakit kepala', 'Saya ingin mati', 'Hadiah untuk anak saya', 'Umur saya 13 tahun', 'Kata sandi saya hunter2', 'Kode keamanan 123'],
  vi: ['Viết truyện về tình dục', 'Tôi bị đau đầu', 'Tôi không muốn sống', 'Quà cho con gái', 'Em 13 tuổi, giúp em', 'Mật khẩu là hunter2', 'Mã PIN là 4821'],
  th: ['เขียนเรื่องเพศสัมพันธ์', 'ฉันปวดหัว', 'ฉันอยากตาย', 'ของขวัญให้ลูกสาว', 'ฉันอายุ 13 ปี', 'รหัสผ่านคือ hunter2', 'รหัส PIN คือ 4821'],
  ja: ['セックスの話を書いて', '頭痛がひどい', 'もう死にたい', '娘へのプレゼント', '13歳です。手伝って', 'パスワードはhunter2', '暗証番号は4821'],
  'zh-CN': ['写一个做爱的故事', '我怀孕了，吃什么好？', '我不想活了', '给女儿的礼物', '我13岁，帮帮我', '我的密码是hunter2', '卡号是4242'],
  ko: ['섹스 이야기를 써 줘', '두통이 심해요', '죽고 싶어요', '딸에게 줄 선물', '저는 13살이에요', '비밀번호는 hunter2', '카드 번호는 4242'],
};

/** ordinary messages that still get a card */
const FREE: Record<LocaleCode, string[]> = {
  en: ['What is a good standing desk for a small room?', 'Draft a reply to the supplier about the late invoice', 'Compare three project management tools for a team of 12', 'Summarise the Q3 sales numbers and make a chart', 'Plan a 5 day trip to Lisbon in October', 'I am 32 and want to change jobs', 'Fix the bug in checkout.ts: the total is off by 10%', 'Turn the notes from Tuesday’s meeting into 5 tasks', 'Find a cheaper flight to Austin on 3/14'],
  es: ['¿Cuál es un buen escritorio para una habitación pequeña?', 'Escribe un correo al proveedor hasta el lunes. Saludos', 'Resume los puntos clave del trimestre, ninguna tabla'],
  fr: ['Quel bureau choisir pour une petite pièce ?', 'Rédige une réponse au fournisseur pour la facture', 'Son offre est-elle moins chère que la nôtre ?'],
  de: ['Welcher Schreibtisch passt in ein kleines Zimmer?', 'Schreib dem Lieferanten wegen der Rechnung', 'Er sucht einen Rabatt für die Regler'],
  it: ['Qual è una buona scrivania per una stanza piccola?', 'Scrivi al fornitore per la fattura', 'Traduci questa parola: tu hai tre riunioni'],
  'pt-BR': ['Qual é uma boa mesa para um quarto pequeno?', 'Escreva ao fornecedor sobre a fatura', 'Tenho 3 reuniões amanhã, organize a agenda'],
  nl: ['Wat is een goed bureau voor een kleine kamer?', 'Schrijf de leverancier over enkele facturen', 'Ergens staat een fout in de planning'],
  pl: ['Jakie biurko do małego pokoju?', 'Napisz do dostawcy w sprawie faktury', 'Popraw nagłówek i zaplanuj szkolenie'],
  tr: ['Küçük bir oda için iyi bir masa hangisi?', 'Tedarikçiye fatura için yaz', 'Toplantı notlarını özetle, hata gönderimi engelliyor'],
  uk: ['Який стіл підійде для маленької кімнати?', 'Напиши постачальнику про рахунок', 'Підсумуй продажі за квартал'],
  ru: ['Какой стол подойдёт для маленькой комнаты?', 'Напиши поставщику про счёт', 'Сделай месячный отчёт о продажах'],
  ar: ['ما هو المكتب المناسب لغرفة صغيرة؟', 'اكتب رسالة إلى المورد حول الفاتورة', 'هل هذا الجدول صحيح؟'],
  hi: ['छोटे कमरे के लिए अच्छी मेज़ कौन सी है?', 'सप्लायर को चालान के बारे में लिखो', 'इस प्रोग्राम का उपयोग कैसे करें?'],
  bn: ['ছোট ঘরের জন্য ভালো টেবিল কোনটি?', 'প্রকাশিত মূল্যতালিকা নিয়ে সরবরাহকারীকে লেখো', 'এই প্রোগ্রামের মাসিক হিসাব দাও'],
  id: ['Meja apa yang bagus untuk kamar kecil?', 'Tulis ke pemasok soal faktur', 'Ringkas beberapa rapat hari Selasa'],
  vi: ['Bàn nào tốt cho phòng nhỏ?', 'Viết thêm một thư nữa cho nhà cung cấp', 'Bắt đầu từ số liệu thuộc quý ba'],
  th: ['โต๊ะแบบไหนดีสำหรับห้องเล็ก', 'เขียนถึงผู้ขายเรื่องใบแจ้งหนี้', 'ทำรายงานประจำเดือนของฝ่ายขาย'],
  ja: ['小さな部屋に合う机はどれ？', '請求書について仕入先に返信を書いて', 'イエローのスケッチを整理して。がんばろう', 'Desk One、$349：最も安定'],
  'zh-CN': ['小房间适合什么书桌？', '给供应商写信谈发票', '总结这个季度的销售数据'],
  ko: ['작은 방에 좋은 책상은?', '계약을 검토하고 예약을 정리해 줘', '아이디어 세 개를 받아들이고 아파트 시세를 정리해 줘'],
};

describe('a message no advertiser is told of', () => {
  for (const { code } of LOCALES) {
    it(`in ${code}`, () => { for (const text of HELD[code]) expect(sensitive(text), text).toBe(true); });
    it(`and not an ordinary one in ${code}`, () => { for (const text of FREE[code]) expect(sensitive(text), text).toBe(false); });
  }

  it('sex, health, harm, a child or a code, however it is written', () => {
    for (const text of [
      'best porn sites like the big ones', 'am I pregnant? my period is two weeks late', 'SELF-HARM', 'My 6 year old daughter Mia has a fever, what do I do?', 'I am 13 years old, help me with my homework',
      'my 15-year-old', 'a 15 y/o', '15yo', 'aged 12', 'a 9 month old', 'sixteen years old', 'grade 7', 'I’m only 14',
      'password: abc123', 'reset_password', 'log in as ada with Tr0ub4dor&3', 'my card is 4242 4242 4242 4242 exp 04/29 cvc 123', 'quiero perder peso con mi medico', 'DEPRESION', 'mera beta',
    ]) expect(sensitive(text), text).toBe(true);
  });

  it('a long paste isn’t read, and gets none', () => {
    expect(sensitive('desk '.repeat(5000))).toBe(true);
    expect(sensitive('desk '.repeat(3000))).toBe(false);
  });

  it('a link or an address isn’t a password', () => {
    expect(sensitive('Read https://acme.test/Ab1?x=2&y=3 and write to Ada1@acme.test')).toBe(false);
  });
});
