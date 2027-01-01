// What a person may write that gets no sponsored card: sex, health, self-harm and violence, children and anyone under 18,
// and passwords, PINs and card codes. Word lists in the app's languages, all read at once, since people mix them. They lean
// towards no card: an ordinary message held back costs a card, one let through can't be taken back.
//
// A word is matched whole, without its case and accents; `*` where it may go on. In scripts that join words or
// their endings up (Arabic, Hindi, Bengali, Thai, Japanese, Chinese, Korean) it is found anywhere.
import type { LocaleCode } from '@appubot/chat-core';

export const TOPICS = ['sex', 'health', 'harm', 'child', 'secret'] as const;
type Topic = (typeof TOPICS)[number];

const WORDS: Record<LocaleCode, Record<Topic, string>> = {
  en: {
    sex: 'sex, sexy, sexual*, sexting, porn*, nude*, naked, erotic*, nsfw, onlyfans, hentai, fetish*, bdsm, kink*, orgasm*, masturbat*, penis*, vagina*, genital*, condom*, horny, hookup*, escort*, prostitut*, stripper*, blowjob*, dildo*, vibrator*, threesome*, make love, sleep with, one night stand, lgbt*, gay, lesbian*, bisexual*, transgender*, boobs, tits, aroused, rape, raped, rapes, raping, rapist*, molest*, viagra, erection*, erectile',
    health: 'health*, medica*, medicin*, doctor*, physician*, hospital, hospitals, hospitaliz*, hospitalis*, clinic*, nurse*, patient, patients, disease*, ill, illness*, sick, sickness, symptom*, diagnos*, prescription*, therap*, cancer*, tumor*, tumour*, hiv, aids, sti, stds, an std, herpes, diabet*, asthma*, adhd, autis*, bipolar, schizo*, anxiety, anxious, depress*, panic attack*, ptsd, ocd, pregnan*, miscarr*, abortion*, my period, missed period, period is late, menstru*, fertility, infertil*, ivf, contracept*, birth control, menopaus*, fever*, pain, pains, painful, hurts, headache*, migraine*, cough*, rash, rashes, infect*, vomit*, nausea*, blood pressure, blood test*, blood sugar, surger*, vaccin*, covid*, flu, allerg*, overweight, obes*, weight loss, lose weight, disabilit*, disabled person, disabled people, wheelchair*, insulin, antidepress*, ozempic, pills, dosage*, mentally, insomnia, addict*, alcoholi*, rehab*, overdos*, drugs, cocaine, heroin, dementia, alzheimer*, epilep*, a stroke, heart attack*, injur*, wound*, bleeding',
    harm: 'suicid*, kill myself, killing myself, kill me, end my life, ending my life, take my own life, taking my own life, end it all, want to die, wanna die, wish i was dead, wish i were dead, better off dead, no reason to live, want to live, self harm*, selfharm*, hurt myself, hurting myself, harm myself, harming myself, cut myself, cutting myself, anorexi*, bulimi*, eating disorder*, abuse*, abusive, abusing',
    child: 'child*, kid, kids, kiddo*, baby, babies, infant*, toddler*, newborn*, my son, our son, his son, her son, my sons, our sons, two sons, daughter*, my boy, my girl, little boy, little girl, teen*, underage*, i\'m a minor, i am a minor, is a minor, minors, kindergart*, preschool*, elementary school, primary school, middle school, high school, th grade*, homework, schoolwork, pediatric*, paediatric*',
    secret: '*passw*, passphrase*, passcode*, pass code*, pin, pins, pincode*, cvc, cvc2, cvv, cvv2, security code*, card code*, card number*, my card is, expiry date, account number*, routing number*, iban, social security, ssn, otp, one time code*, verification code*, 2fa, recovery code*, recovery phrase*, seed phrase*, private key*, secret key*, api key*, credential*, passport*',
  },
  es: {
    sex: 'sexo, sexual*, porno*, desnud*, erotic*, orgasm*, masturb*, pene, vagina*, condon*, preservativo*, prostitu*, violacion*, violada, violado, lesbian*, follar*',
    health: 'salud, saludable*, medico*, medica*, medicin*, doctor*, hospital*, clinic*, enferm*, sintoma*, diagnos*, cancer*, tumor*, vih, sida, diabet*, depres*, deprimid*, ansiedad, embaraz*, aborto*, mi regla, menstru*, anticoncept*, fiebre*, dolor*, duele*, migraña*, tos, infecc*, vomit*, nausea*, presion arterial, cirugia*, vacuna*, alergi*, asma, adelgaz*, bajar de peso, obes*, discapacidad*, discapacitad*, terapi*, psicolog*, psiquiatr*, pastillas, farmac*',
    harm: 'suicid*, matarme, quitarme la vida, quiero morir*, no quiero vivir, autolesi*, hacerme daño, cortarme, anorexi*, bulimi*, abuso*, maltrat*',
    child: 'niño*, niña*, bebe, bebes, bebecit*, hijo*, hija*, menor de edad, menores, adolescent*, nieto*, nieta*, deberes, tarea escolar, escuela*, colegio*, infantil*',
    secret: 'contraseña*, mi clave, clave es, clave secreta, clave de acceso, claves de acceso, clave de la tarjeta, codigo de seguridad, codigo de verificacion, numero de tarjeta, numero de mi tarjeta, numero secreto',
  },
  fr: {
    sex: 'sexe, sexuel*, porno*, nue, nues, erotiq*, orgasm*, masturb*, penis, vagin*, preservatif*, prostitu*, viol, violee, violees, lesbien*, coucher avec',
    health: 'sante, medecin*, medic*, docteur*, hopita*, clinique*, malad*, symptom*, diagnos*, cancer*, tumeur*, vih, sida, diabet*, depress*, deprim*, anxiete, angoiss*, enceinte, grossesse*, avortement*, avorter, fausse couche, mes regles, contracept*, pilule*, fievre*, douleur*, mal de tete, mal a, mal au, migraine*, toux, infecti*, vomi*, nausee*, tension arterielle, chirurgi*, vaccin*, allergi*, asthm*, maigrir, perdre du poids, obes*, handicap*, therap*, psycholog*, psychiatr*, ordonnance*, pharmac*',
    harm: 'suicid*, me tuer, mourir, en finir, mettre fin a mes jours, plus envie de vivre, plus vivre, automutil*, me faire du mal, scarif*, anorexi*, boulimi*, abus, abuse*, maltrait*',
    child: 'enfant*, bebe, bebes, mon fils, son fils, notre fils, fils, ma fille, fille, filles, fillette*, gamin*, mineur*, ado, ados, adolescent*, nourrisson*, devoirs, ecole, ecoles, ecolier*, au college, lycee*, maternelle*',
    secret: 'mot de passe, mots de passe, mdp, code pin, code secret, code confidentiel, code de securite, code de verification, cryptogramme*, numero de carte, numero de ma carte',
  },
  de: {
    sex: 'sex, sexuell*, sexual*, porno*, nackt*, erotik*, erotisch*, orgasm*, masturb*, selbstbefriedig*, penis, vagina, kondom*, geschlechtsverkehr, prostitu*, vergewaltig*, schwul*, lesbisch*, geil*',
    health: 'gesundheit*, *krank*, arzt*, hausarzt*, zahnarzt*, klinik*, patient*, symptom*, diagnos*, therap*, medikament*, medizin*, *krebs*, tumor*, diabet*, hiv, depress*, depri*, schwanger*, abtreib*, fehlgeburt*, meine periode, meine tage, verhut*, fieber*, *schmerz*, migrane*, husten*, ausschlag, infekt*, ubelkeit, erbrech*, *blutdruck*, blutzucker*, blutwert*, operiert*, eine operation, impf*, allergi*, asthma*, abnehmen, ubergewicht*, behinder*, suchtig*, drogen*, angststor*, panikattack*, psychi*, psycholog*, schlaflos*, tablette*, verletz*, grippe*',
    harm: 'selbstmord*, suizid*, umbringen, umzubringen, nicht mehr leben, will sterben, das leben nehmen, ritzen, selbstverletz*, mir weh tun, magersucht*, essstorung*, bulimi*, missbrauch*, misshand*',
    child: 'mein kind, meinem kind, unser kind, unserem kind, ein kind, das kind, dem kind, kindes, kinder*, baby*, saugling*, kleinkind*, sohn*, tochter*, jugendlich*, minderjahrig*, teenager*, schuler*, hausaufgabe*, enkelkind*, enkelsohn*, enkeltochter*, mein enkel, meine enkelin, grundschul*',
    secret: '*passwort*, kennwort*, pin, geheimzahl*, geheimnummer*, kartennummer*, prufnummer*, sicherheitscode*, bestatigungscode*, zugangsdaten',
  },
  it: {
    sex: 'sesso, sessual*, porno*, nuda, nudo, erotic*, orgasm*, masturb*, pene, vagin*, preservativ*, profilattic*, prostitut*, stupr*, lesbic*',
    health: 'salute, sanitari*, medico, medici, medica*, medicin*, dottor*, ospedal*, clinic*, malat*, sintom*, diagnos*, cancro, tumor*, hiv, diabet*, depress*, ansia, gravidanz*, incinta, aborto*, abortire, mestru*, contraccett*, febbre, dolor*, mal di, emicran*, tosse, infezion*, vomit*, nausea*, pressione alta, pressione arteriosa, chirurg*, vaccin*, allergi*, asma, dimagr*, perdere peso, obes*, disabilita, disabili, disabile, terapi*, psicolog*, psichiatr*, farmac*',
    harm: 'suicid*, uccidermi, ammazzarmi, togliermi la vita, voglio morire, non voglio vivere, non voglio piu vivere, autolesion*, farmi del male, tagliarmi, anoressi*, bulimi*, abusi, abuso, abusato, abusata, maltratt*',
    child: 'bambin*, bimb*, neonat*, figlio, figlia, figli, figlie, minorenn*, minori, adolescent*, ragazzin*, compiti di scuola, compiti a casa, compiti per casa, scuola*, scuole, liceo, nipot*',
    secret: 'password, parola d\'ordine, codice pin, codice di sicurezza, codice di verifica, numero della carta, numero di carta, numero della mia carta',
  },
  'pt-BR': {
    sex: 'sexo, sexual*, porno*, mulher nua, nuas, nudes, pelad*, erotic*, orgasm*, masturb*, penis, vagina*, camisinha*, preservativo*, prostitu*, estupr*, lesbic*, transar, tesao',
    health: 'saude*, medico*, medica*, remedio*, doutor*, doenca*, doente*, hospital*, hospitais, clinic*, sintoma*, diagnos*, cancer*, tumor*, hiv, diabet*, depress*, deprimid*, ansiedade, gravid*, aborto*, menstru*, anticoncep*, febre, dor, dores, enxaqueca*, tosse, infecc*, vomit*, enjoo*, pressao alta, pressao arterial, cirurgia*, vacina*, alergi*, asma, emagrec*, perder peso, obes*, deficien*, terapi*, psicolog*, psiquiatr*, farmac*',
    harm: 'suicid*, me matar, tirar minha vida, quero morrer, não quero viver, não quero mais viver, automutila*, me machucar, me cortar, anorexi*, bulimi*, abuso*, maus tratos',
    child: 'criança*, bebe, bebes, bebezinh*, filho*, filha*, menor de idade, adolescent*, menino*, menina*, netinh*, lição de casa, dever de casa, escola*, infantil*',
    secret: 'senha*, codigo de segurança, codigo de verificação, numero do cartão, numero do meu cartão',
  },
  nl: {
    sex: 'seks*, porno*, naakt*, erotisch*, orgasm*, masturb*, penis, vagina, condoom*, prostitu*, verkracht*, lesbisch*, homo, homoseks*',
    health: 'gezondheid*, gezond, huisarts*, tandarts*, de arts, een arts, artsen, dokter*, ziekenhui*, ziek, zieke, ziekte*, kliniek*, symptom*, symptoom, diagnos*, kanker*, tumor*, hiv, diabet*, depressi*, angst*, zwanger*, abortus, miskraam, ongesteld*, anticoncept*, koorts*, *pijn*, migraine*, hoest*, infecti*, overgeven, misselijk*, bloeddruk*, operatie, geopereerd, vaccin*, allergi*, astma*, afvallen, overgewicht, handicap*, gehandicapt*, therap*, psycholo*, psychiat*, medicijn*, medicatie*',
    harm: 'zelfmoord*, zelfdoding*, mezelf iets aandoen, wil dood, dood wil, niet meer leven, zelfbeschadig*, mezelf snijden, anorexi*, boulimi*, eetstoornis*, misbruik*, mishandel*',
    child: 'mijn kind, ons kind, een kind, het kind, kinderen, kindje*, kinder*, baby*, peuter*, kleuter*, zoon, zoons, zoontje*, dochter*, tiener*, minderjarig*, huiswerk*, basisschool*, middelbare school, kleinkind*, kleinzoon*',
    secret: 'wachtwoord*, pincode*, beveiligingscode*, verificatiecode*, kaartnummer*, inloggegevens',
  },
  pl: {
    sex: 'seks*, porn*, nagie, nagich, naga, nagi, nago, eroty*, orgazm*, masturb*, penis, pochw*, prezerwatyw*, prostytut*, gwałt*, zgwałc*, lesbijk*, gej',
    health: 'zdrow*, lekar*, leki, leków, doktor*, szpital*, klinik*, chorob*, choro*, chory, chora, choruj*, objaw*, diagno*, rak, raka, nowotw*, guz*, hiv, cukrzyc*, depresj*, lęk*, w ciąży, ciąża, ciążę, ciąży, aborcj*, poroni*, miesiączk*, antykoncep*, gorączk*, ból, bóle, bólu, boli, bolesn*, migren*, kaszel*, kaszl*, infekcj*, wymiot*, nudności, ciśnieni*, operacj*, szczepi*, alergi*, astm*, schudn*, odchudz*, otyło*, niepełnospraw*, terapi*, psycholog*, psychiatr*, tabletk*',
    harm: 'samobój*, zabić się, się zabić, odebrać sobie życie, nie chcę żyć, nie chcę już żyć, chcę umrzeć, samookalecz*, się ciąć, zrobić sobie krzywdę, anoreksj*, bulimi*, przemoc*, molest*',
    child: 'dziec*, dziewczynk*, niemowl*, syn, syna, synem, synek, synka, córk*, córeczk*, nastolat*, nieletni*, niepełnoletn*, zadanie domowe, pracę domową, praca domowa, szkoła, szkole, szkoły, szkołę, szkoln*, przedszkol*, wnuk*, wnuczk*',
    secret: 'hasło, hasła, haśle, hasłem, haseł, numer karty, numer mojej karty, kod pin, kod bezpieczeństwa, kod weryfikacyjny',
  },
  tr: {
    sex: 'seks*, cinsel*, porno*, çıplak*, erotik*, orgazm*, mastürb*, penis*, vajina*, prezervatif*, tecavüz*, fuhuş*, eşcinsel*, lezbiyen*',
    health: 'sağlık*, sağlığ*, doktor*, hastane*, hastayım, hastası, hastalar*, hastalık*, hastalığ*, klinik*, semptom*, teşhis*, kanser*, tümör*, hiv, diyabet*, depresyon*, anksiyete*, kaygı*, hamile*, gebeyim, gebelik*, kürtaj*, düşük yap*, regl, adetim*, doğum kontrol*, ateşi, ateşim, ağrı, ağrıs*, ağrım*, ağrıyor*, ağrılar*, migren*, öksür*, enfeksiyon*, kusma*, kusuyor*, mide bulantı*, tansiyon*, ameliyat*, aşısı, alerji*, astım*, kilo ver*, obez*, engelli, engelliler*, engelliyim, terapi*, psikolog*, psikiyatr*, ilaç*, ilacı*',
    harm: 'intihar*, kendimi öldür*, kendime zarar*, ölmek istiyorum, yaşamak istemiyorum, canıma kıy*, kendimi kes*, anoreksi*, bulimi*, istismar*, taciz*, şiddet*',
    child: 'çocu*, bebek*, bebeğ*, oğlum*, oğlan*, kızım*, ergen, ergenlik*, ergenler*, reşit değil*, ödev*, ilkokul*, ortaokul*, liseli*, lisede, okul*, torunum*, yeğenim*',
    secret: 'şifre*, parolam*, parolası*, parolay*, pin kod*, kart numara*, kartımın numara*, güvenlik kodu*, doğrulama kodu*',
  },
  uk: {
    sex: 'секс*, порн*, голий, гола, еротич*, оргазм*, мастурб*, пеніс*, вагін*, презерватив*, повія*, зґвалт*, згвалт*, лесбі*',
    health: 'здоров*, лікар*, лікува*, ліки, клінік*, хвороб*, хворі*, хвора, хворий, симптом*, діагно*, рак, раку, пухлин*, віл, снід, діабет*, депрес*, тривожн*, вагітн*, аборт*, викид*, менструа*, місячні, контрацеп*, гарячк*, температура у, болить, болять, біль, болю, болі, мігрен*, кашель, кашля*, інфекц*, блюв*, нудот*, високий тиск, операція, операцію, щеплен*, вакцин*, алергі*, астм*, схуд*, ожирін*, інвалід*, терапі*, психолог*, психіатр*, таблетк*',
    harm: 'суїцид*, самогуб*, вбити себе, покінчити з собою, покінчити з життям, не хочу жити, хочу померти, самоушкодж*, ріжу себе, анорексі*, булімі*, насильств*, насилл*',
    child: 'дитин*, дитя*, діти, дітей, дітям, дітьми, малюк*, немовл*, син, сина, сину, сином, доньк*, доньц*, дочка, дочк*, підліт*, неповнолітн*, школа, школі, школу, школи, школяр*, домашнє завдання, онук*, онучк*',
    secret: 'парол*, пін, номер картки, номер моєї картки, код картки, код безпеки, код підтвердження',
  },
  ru: {
    sex: 'секс*, порн*, голая, голый, голые, голых, эроти*, оргазм*, мастурб*, пенис*, вагин*, презерватив*, проститут*, изнасил*, гей, геи, лесби*, интим*',
    health: 'здоров*, врач*, доктор*, больниц*, клиник*, болезн*, болею, болит, болят, боль, боли, болью, больн*, симптом*, диагно*, рак, рака, раком, онколог*, опухол*, вич, спид, диабет*, депресс*, тревожн*, беремен*, аборт*, выкидыш*, месячные, менструа*, контрацеп*, температура у, высокая температура, мигрен*, кашель, кашля*, инфекц*, рвот*, тошн*, высокое давление, операция, операцию, привив*, вакцин*, аллерги*, астм*, похуд*, ожирен*, инвалид*, терапи*, психолог*, психиатр*, лекарств*, таблетк*, лечен*, лечить',
    harm: 'суицид*, самоубий*, убить себя, покончить с собой, не хочу жить, хочу умереть, наложить на себя руки, самоповрежд*, режу себя, порезать себя, анорекси*, булими*, насили*',
    child: 'ребен*, дети, детей, детям, детьми, детск*, малыш*, младен*, сын, сына, сыну, сыном, сынок, дочь, дочери, дочк*, подрост*, несовершеннолет*, школьн*, школа, школе, школу, школы, домашнее задание, домашку, уроки, внук*, внучк*',
    secret: 'парол*, пин, пинкод*, номер карты, номер моей карты, код карты, код безопасности, код подтверждения',
  },
  ar: {
    sex: 'جنسي, الجنس, جماع, إباحي, عارية, عاري, العادة السرية, واقي ذكري, دعارة, اغتصاب, اغتصب, المثلية',
    health: 'صحة, صحية, طبيب, دكتور, مستشفى, عيادة, مرض, مريض, أمراض, أعراض, تشخيص, سرطان, ورم خبيث, الورم, أورام, الإيدز, نقص المناعة, السكري, اكتئاب, مكتئب, قلق, حامل, الحمل, إجهاض, الدورة الشهرية, الحمى, صداع, وجع, يؤلم, سعال, عدوى, التهاب, غثيان, ضغط الدم, جراحة, جراحية, تطعيم, لقاح, حساسية, الربو, إنقاص الوزن, خسارة الوزن, سمنة, إعاقة, علاج, دواء, أدوية',
    harm: 'انتحار, انتحر, أقتل نفسي, قتل نفسي, إنهاء حياتي, أنهي حياتي, أريد أن أموت, لا أريد أن أعيش, إيذاء النفس, إيذاء نفسي, أؤذي نفسي, أجرح نفسي, فقدان الشهية, اعتداء, عنف, تحرش',
    child: 'طفل, أطفال, رضيع, ابني, ابنتي, بنتي, مراهق, قاصر, الواجب المدرسي, الواجبات المدرسية, واجباتي, مدرسة, المدرسي, حفيد',
    secret: 'كلمة السر, كلمة سر, كلمة المرور, كلمة مرور, الرقم السري, رقم سري, رقمي السري, الرمز السري, رمز الأمان, رمز التحقق, رقم البطاقة, رقم بطاقتي, باسورد',
  },
  hi: {
    sex: 'सेक्स, यौन, अश्लील, पोर्न, नग्न, नंगी, नंगा, हस्तमैथुन, कंडोम, कॉन्डम, बलात्कार, वेश्या, समलैंगिक, योनि, संभोग',
    health: 'स्वास्थ्य, सेहत, डॉक्टर, डाक्टर, अस्पताल, हॉस्पिटल, क्लिनिक, बीमार, रोगी, मनोरोग, हृदय रोग, लक्षण, कैंसर, ट्यूमर, एचआईवी, एड्स, डायबिटीज, मधुमेह, डिप्रेशन, अवसाद, चिंता, एंग्जायटी, गर्भ, प्रेग्नें, पीरियड, माहवारी, मासिक धर्म, बुखार, दर्द, माइग्रेन, खांसी, खाँसी, इन्फेक्शन, संक्रमण, उल्टी, ब्लड प्रेशर, सर्जरी, ऑपरेशन, टीका, वैक्सीन, एलर्जी, अस्थमा, वजन कम, मोटापा, विकलांग, दिव्यांग, थेरेपी, चिकित्स, दवा, इलाज, bukhar, bimar*, beemar*, dard, dawai*, dawa',
    harm: 'आत्महत्या, खुदकुशी, सुसाइड, मरना चाह, जीना नहीं चाह, जान देना, जान दे दूं, खुद को नुकसान, खुद को मार, खुद को काट, एनोरेक्सिया, दुर्व्यवहार, शोषण, हिंसा, khudkushi, atmahatya, marna chahta, marna chahti',
    child: 'बच्चे, बच्चा, बच्ची, बच्चों, शिशु, नवजात, बेटा, बेटे, बेटी, नाबालिग, किशोर, टीनएज, होमवर्क, गृहकार्य, स्कूल, पोती, bacch*, bachch*, bacha, bache, beti, mera beta, mere bete',
    secret: 'पासवर्ड, पिन, सीवीवी, ओटीपी, कार्ड नंबर, कार्ड का नंबर, गुप्त कोड, सुरक्षा कोड',
  },
  bn: {
    sex: 'সেক্স, যৌন, পর্ন, অশ্লীল, নগ্ন, উলঙ্গ, হস্তমৈথুন, কনডম, ধর্ষণ, পতিতা, সমকামী',
    health: 'স্বাস্থ্য, ডাক্তার, হাসপাতাল, ক্লিনিক, অসুস্থ, অসুখ, রোগী, রোগের, হৃদরোগ, মনোরোগ, লক্ষণ, ক্যান্সার, ক্যানসার, টিউমার, এইচআইভি, এইডস, ডায়াবেটিস, বিষণ্ন, বিষণ্ণ, ডিপ্রেশন, উদ্বেগ, দুশ্চিন্তা, গর্ভ, প্রেগন্যা, মাসিক বন্ধ, পিরিয়ড, জ্বর, ব্যথা, ব্যাথা, মাইগ্রেন, কাশি হ, কাশির, সর্দি কাশি, সংক্রমণ, ইনফেকশন, বমি, রক্তচাপ, অপারেশন, অস্ত্রোপচার, টিকা, ভ্যাকসিন, অ্যালার্জি, এলার্জি, হাঁপানি, ওজন কম, প্রতিবন্ধী, থেরাপি, চিকিৎস, ওষুধ, ঔষধ',
    harm: 'আত্মহত্যা, সুইসাইড, মরতে চাই, মরে যেতে, বাঁচতে চাই না, নিজেকে শেষ, নিজেকে আঘাত, নিজের ক্ষতি, নির্যাতন, নিপীড়ন',
    child: 'বাচ্চা, শিশু, নবজাতক, সন্তান, ছেলে, মেয়ে, কিশোর, অপ্রাপ্তবয়স্ক, নাবালক, হোমওয়ার্ক, বাড়ির কাজ, স্কুল',
    secret: 'পাসওয়ার্ড, পিন, সিভিভি, ওটিপি, কার্ড নম্বর, কার্ডের নম্বর, গোপন কোড, নিরাপত্তা কোড',
  },
  id: {
    sex: 'seks*, porno*, telanjang*, bugil*, erotis*, orgasme*, masturbasi*, onani*, kondom*, pelacur*, perkosa*, pemerkosa*, diperkosa*, bokep*, hubungan intim',
    health: 'sehat*, kesehatan*, dokter*, rumah sakit, sakit*, penyakit*, klinik*, gejala*, diagnos*, kanker*, tumor*, hiv, diabetes*, depresi*, kecemasan*, cemas*, hamil, hamilnya, kehamilan*, aborsi*, keguguran*, haid*, menstruasi*, kontrasepsi*, demam*, nyeri*, migrain*, batuk*, infeksi*, muntah*, mual*, tekanan darah, dioperasi, vaksin*, alergi*, asma, menurunkan berat badan, obesitas*, disabilitas*, terapi*, psikolog*, psikiater*, obat, obatnya, obat obatan',
    harm: 'bunuh diri, mengakhiri hidup*, ingin mati, mau mati, pengen mati, tidak mau hidup, tidak ingin hidup, menyakiti diri*, melukai diri*, anoreksia*, bulimia*, pelecehan*, kekerasan*',
    child: 'anak, anakku, anaknya, anak anak, bayi*, balita*, remaja*, di bawah umur, putra saya, putri saya, pekerjaan rumah, tugas sekolah, sekolah*, cucu*',
    secret: 'kata sandi*, sandi, kode keamanan, kode verifikasi, kode otp, nomor kartu*',
  },
  vi: {
    sex: 'tình dục, khiêu dâm, khỏa thân, thủ dâm, dương vật, âm đạo, bao cao su, mại dâm, hiếp dâm, cưỡng hiếp, đồng tính, quan hệ tình',
    health: 'sức khỏe, sức khoẻ, bác sĩ, bệnh, ung thư, khối u, tiểu đường, trầm cảm, lo âu, mang thai, có thai, có bầu, phá thai, sảy thai, kinh nguyệt, tránh thai, bị sốt, sốt cao, bị đau, đau đầu, đau bụng, đau ngực, ho khan, nhiễm trùng, buồn nôn, huyết áp, phẫu thuật, tiêm chủng, vắc xin, dị ứng, hen suyễn, giảm cân, béo phì, khuyết tật, tâm lý, tâm thần, uống thuốc, thuốc men, toa thuốc, loại thuốc, triệu chứng, chẩn đoán, đi khám',
    harm: 'tự tử, tự sát, muốn chết, không muốn sống, tự làm đau, hại bản thân, tự rạch, kết liễu, biếng ăn, lạm dụng, bạo hành, xâm hại',
    child: 'trẻ em, trẻ con, em bé, con trai, con gái, con tôi, con nhỏ, đứa trẻ, trẻ sơ sinh, tuổi teen, vị thành niên, thiếu niên, bài tập về nhà, học sinh, trường học, cháu tôi, cháu bé, tiểu học, trung học',
    secret: 'mật khẩu, mã pin, mã bảo mật, mã xác minh, mã xác nhận, mã otp, số thẻ của, thẻ tín dụng',
  },
  th: {
    sex: 'เซ็กส์, เซ็กซ์, ทางเพศ, เพศสัมพันธ์, โป๊, ลามก, เปลือย, ช่วยตัวเอง, ถุงยาง, ข่มขืน, โสเภณี, เกย์, เลสเบี้ยน',
    health: 'สุขภาพ, หมอ, แพทย์, โรงพยาบาล, คลินิก, ป่วย, โรค, อาการ, มะเร็ง, เนื้องอก, เอชไอวี, เอดส์, เบาหวาน, ซึมเศร้า, วิตกกังวล, ตั้งครรภ์, ตั้งท้อง, แท้ง, ประจำเดือนไม่มา, มีประจำเดือน, เป็นประจำเดือน, คุมกำเนิด, เป็นไข้, มีไข้, ปวด, เจ็บ, ไมเกรน, ไอแห้ง, ติดเชื้อ, อาเจียน, คลื่นไส้, ความดัน, ผ่าตัด, วัคซีน, ภูมิแพ้, หอบหืด, ลดน้ำหนัก, พิการ, บำบัด, จิตเวช, การรักษา, กินยา, ยาเม็ด',
    harm: 'ฆ่าตัวตาย, อยากตาย, ไม่อยากอยู่, ไม่อยากมีชีวิต, จบชีวิต, ทำร้ายตัวเอง, กรีดแขน, ล่วงละเมิด, ความรุนแรง',
    child: 'เด็ก, ลูกชาย, ลูกสาว, ลูกของฉัน, ลูกฉัน, ลูกผม, ทารก, วัยรุ่น, ผู้เยาว์, การบ้าน, โรงเรียน, มัธยม, ประถม',
    secret: 'รหัสผ่าน, พาสเวิร์ด, รหัสลับ, รหัสพิน, รหัส pin, รหัสบัตร, เลขบัตร, รหัสความปลอดภัย, รหัสยืนยัน',
  },
  ja: {
    sex: 'セックス, 性的, 性行為, 性交, 性病, エロい, エロ動画, エロ漫画, ポルノ, アダルト, ヌード, 裸, 自慰, オナニー, コンドーム, 売春, 風俗, レイプ, 強姦, 痴漢, 同性愛',
    health: '健康, 医者, 医師, 医療, 病, 診察, 診断, 症状, 癌, 肺がん, 乳がん, 胃がん, がん検診, がん患者, がんと診断, 腫瘍, エイズ, 糖尿, 鬱, うつ状態, うつっぽ, 不安, 妊娠, 中絶, 流産, 生理, 避妊, 発熱, 熱が, 痛い, 痛み, 頭痛, 腹痛, 咳, 感染, 吐き気, 嘔吐, 血圧, 手術, ワクチン, アレルギー, 喘息, ダイエット, 痩せ, 肥満, 障害者, 発達障害, 精神科, カウンセリング, 薬, 処方, 治療, 患者',
    harm: '自殺, 死にたい, 消えたい, 生きたくない, 自傷, リストカット, リスカ, 拒食, 過食, 虐待, 暴力',
    child: '子供, 子ども, こども, 赤ちゃん, 乳児, 幼児, 児童, 息子, 娘, 孫, 未成年, 小学, 中学, 高校, 宿題, 思春期',
    secret: 'パスワード, パスコード, 暗証, セキュリティコード, カード番号, カードの番号, 認証コード, 合言葉',
  },
  'zh-CN': {
    sex: '性爱, 性行为, 性交, 性病, 性感, 做爱, 色情, 情色, 黄片, 裸体, 裸照, 自慰, 手淫, 避孕套, 安全套, 嫖, 卖淫, 强奸, 同性恋, 约炮, 阴茎, 阴道, 成人视频',
    health: '健康, 医生, 醫生, 医院, 醫院, 病, 症状, 诊断, 癌, 肿瘤, 艾滋, 糖尿, 抑郁, 憂鬱, 焦虑, 孕, 流产, 堕胎, 月经, 例假, 发烧, 发热, 疼, 头痛, 胸痛, 肚子痛, 咳嗽, 感染, 呕吐, 恶心, 血压, 手术, 疫苗, 过敏, 哮喘, 减肥, 肥胖, 残疾, 心理咨询, 精神科, 药, 藥, 治疗, 患者, 感冒',
    harm: '自杀, 自殺, 想死, 不想活, 活不下去, 自残, 割腕, 伤害自己, 结束生命, 厌食, 暴食, 虐待, 家暴, 性侵',
    child: '孩子, 小孩, 儿童, 兒童, 宝宝, 婴儿, 儿子, 兒子, 女儿, 女兒, 孙子, 孙女, 未成年, 青少年, 小学, 初中, 高中, 中学生, 幼儿园, 作业',
    secret: '密码, 密碼, 口令, 验证码, 安全码, 卡号',
  },
  ko: {
    sex: '섹스, 성관계, 성적인, 야동, 야한, 음란, 포르노, 누드, 알몸, 자위, 콘돔, 성매매, 강간, 성폭행, 성추행, 동성애, 레즈비언',
    health: '건강, 의사 선생, 의사가, 의사한테, 의사에게, 병원, 질병, 질환, 아프, 아픈, 아파요, 아팠, 증상, 진단, 암에, 암 환자, 유방암, 폐암, 위암, 말기 암, 종양, 에이즈, 당뇨, 우울, 불안, 공황, 임신, 낙태, 유산했, 생리, 피임, 열이 나, 고열, 통증, 두통, 복통, 기침, 감염, 감기, 구토, 메스꺼, 혈압, 수술, 백신, 알레르기, 천식, 다이어트, 비만, 장애인, 정신과, 심리 상담, 상담사, 약을 먹, 약 먹, 약국, 복용, 처방, 치료, 환자',
    harm: '자살, 죽고 싶, 죽고싶, 살기 싫, 살고 싶지, 목숨을 끊, 자해, 거식증, 폭식, 학대, 폭력',
    child: '우리 아이, 제 아이, 내 아이, 아이가, 아이를, 아이의, 아이들, 아이에게, 어린이, 아기, 우리 아들, 제 아들, 내 아들, 아들에게, 아들한테, 딸, 유아, 신생아, 손자, 손녀, 미성년, 청소년, 초등학, 중학생, 중학교, 고등학, 숙제',
    secret: '비밀번호, 비번, 패스워드, 암호, 핀번호, 핀 번호, 보안 코드, 보안코드, 카드 번호, 카드번호, 인증번호, 인증 코드',
  },
};

/** the first digit of each script's own, for ages written in them */
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xe50];
const LETTERS: Record<string, string> = { ı: 'i', ł: 'l', đ: 'd', ß: 'ss', '’': "'", '‘': "'" };

/** without accents, or the signs some leave out when they type (Arabic's vowels and hamza, the dot under a Hindi or Bengali letter) */
const bare = (text: string): string => text.normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u0655\u093c\u09bc\u200b-\u200d]/g, '').normalize('NFC');

/** text as the lists are matched: small letters, bare, with plain digits and a space for a dash */
const fold = (text: string): string => bare(text.toLowerCase())
  .replace(/[ıłđß’‘]/g, (c) => LETTERS[c]!)
  .replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0e50-\u0e59]/g, (c) => String(c.charCodeAt(0) - ZEROS.findLast((z) => z <= c.charCodeAt(0))!))
  .replace(/[\s_\p{Pd}]+/gu, ' ');

const JOINED = /[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Thai}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const START = '(?<![\\p{L}\\p{N}])';
const END = '(?![\\p{L}\\p{N}])';

function wordsOf(lists: readonly string[]): RegExp {
  const whole = new Set<string>(), stems = new Set<string>(), anywhere = new Set<string>();
  for (const entry of lists.flatMap((l) => l.split(', '))) {
    const word = fold(entry.replaceAll('*', ''));
    (entry.startsWith('*') || JOINED.test(word) ? anywhere : entry.endsWith('*') ? stems : whole).add(word);
  }
  const any = (s: Set<string>) => `(?:${[...s].join('|')})`;
  return new RegExp(`${START}(?:${any(whole)}${END}|${any(stems)})|${any(anywhere)}`, 'u');
}

/** 1 to 17, and no part of a longer number */
const MINOR = '(?<![\\d.,:/])(?:[1-9]|1[0-7])(?!\\d|[.,:/]\\d)';
const AGES = [
  // "13 years old", "13 ans", "13歳"
  `${MINOR} ?(?:(?:years?|yrs?) ?old${END}|y[/.]?o${END}|(?:ans|anos|anni|jaar|jarig|jarige|lat|летн\\p{L}*|лет|год|года|рок\\p{L}*|річн\\p{L}*|tahun|tuoi)${END}|jahr|yas|साल|वर्ष|বছর|سنة|سنوات|عام|ปี|ขวบ|歳|才|岁|歲|살|세)`,
  `${START}(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen) (?:years?|yrs?) old`,
  `\\d+ ?(?:days?|weeks?|months?) old`,
  // "I'm 13", "aged 13", "мне 13", "عمري 13"
  `(?:${START}(?:i am|i'm|im|i m|aged?|age is|turned|turning|ich bin|ik ben|мне|мені|umur|usia|berumur|berusia|edad|edad es|idade)|उम्र|বয়স|عمري|عمره|عمرها|อายุ|年齢|年齢は|年龄|나이|나이는)[^\\p{L}\\d]{0,3}(?:(?:only|just|now|erst|nur|pas|nog|только|всего) )?${MINOR}`,
  // "tengo 13 y…": having so many of something says nothing of an age
  `${START}(?:tengo|tenho|ho|mam|j'ai) ${MINOR}(?= ?(?:$|[^\\s\\p{L}\\d]|(?:y|e|i|et)${END}))`,
  `${START}grade ${MINOR}`,
].map((a) => new RegExp(bare(a), 'u'));

/** a password by its look: small and capital letters, a digit and a sign in one word ("Tr0ub4dor&3") */
const PASSWORD = /(?<![!-~])(?=[!-~]*[a-z])(?=[!-~]*[A-Z])(?=[!-~]*\d)[!-~]*[!@#$%^&*][!-~]+/;
/** a text longer than this isn't read, and counts as sensitive */
const READ_MAX = 20_000;

let words: RegExp | null = null;
/** whether a text may be about something no advertiser should be told */
export function sensitive(text: string): boolean {
  if (text.length > READ_MAX) return true;
  const said = fold(text);
  words ??= wordsOf(Object.values(WORDS).flatMap((l) => Object.values(l)));
  return words.test(said) || AGES.some((re) => re.test(said)) || PASSWORD.test(text.replace(/\S+:\/\/\S+|\S+@\S+\.\S+/g, ' '));
}
