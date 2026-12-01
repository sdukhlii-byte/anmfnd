/**
 * Хиты доноров и аномалии в соцсетях → Google Таблица.
 *
 * Как поставить:
 *   1. В таблице: Расширения → Apps Script. Вставьте этот файл вместо Code.gs, сохраните.
 *   2. Обновите таблицу. Меню «🔥 Аномалии» → «⚙️ Первичная настройка».
 *      Скрипт спросит ключ Apify, создаст листы и поставит расписание.
 *
 * Как работает:
 *   - каждый день в DAILY_HOUR скрипт планирует задания на дневной бюджет
 *     (доноры, которых дольше всего не проверяли, + порция поисковых запросов)
 *     и сразу обновляет GitHub;
 *   - триггер раз в 10 минут запускает задания в Apify и забирает готовые результаты
 *     (так обходим лимит Apps Script в 6 минут на запуск).
 */

// ===================== НАСТРОЙКИ =====================
const SPREADSHEET_ID = '1g2blA1mpksKtV8_VIEWc6tx4kcnvrC-Yw1qgNFry59U'; // для отдельного проекта
const DAILY_HOUR = 9;      // час запуска (часовой пояс проекта: Настройки проекта)
const MAX_RUNNING = 4;     // одновременных запусков в Apify
const APIFY = 'https://api.apify.com/v2';

// ===================== ЛИСТЫ =====================
const T = {
  ANOM: '🚨 Аномалии', GITHUB: '🐙 GitHub', SUMMARY: '📊 Сводка', DONORS: '👥 Доноры',
  QUERIES: '📝 Запросы', PARAMS: '⚙️ Параметры', SPOSTS: '🗂 База поиска', LOG: '🧾 Лог',
  CHANNELS: '📤 Каналы', QUEUE: '🗓 Публикации',
};
const POSTIZ = 'https://api.postiz.com/public/v1';
const QSTAT = {TODO: '▶ к отправке', SENT: '✅ в Postiz', ERR: '❌ ошибка'};
const PT = {
  youtube: '▶️ YouTube', tiktok: '🎵 TikTok', instagram: '📸 Instagram', twitter: '𝕏 X',
  reddit: '👽 Reddit', threads: '🧵 Threads',
};
const SIG = {HIT: '🚀 ЗАЛЕТЕЛО', ANOM: '🔥 АНОМАЛИЯ', UP: '📈 выше нормы'};
const STATUSES = ['🆕 Новое', '🛠 В работу', '✅ Сделано', '⏭ Пропуск'];
const STATUS_COLORS = ['#dbeafe', '#fef3c7', '#d1fae5', '#e5e7eb'];
const PLATFORM_KEYS = ['tiktok', 'instagram', 'youtube', 'twitter', 'reddit', 'threads'];

// Лента: общий формат для «Аномалий», вкладок площадок и GitHub.
// [заголовок, ширина, тип]: text (обрезать), num (1 234), score (цветная шкала),
// status (выпадающий статус), platform (выпадающий список), check (галочка), date
const FEED = [['дата', 120, 'date'], ['площадка', 85, ''], ['донор', 150, ''], ['гео', 55, ''],
  ['тематика', 115, ''], ['заголовок', 300, 'text'], ['ссылка', 220, ''], ['метрика', 210, ''],
  ['сигнал', 125, ''], ['суть (RU)', 380, 'text'], ['статус', 120, 'status'],
  ['заметка', 220, 'text'], ['× нормы', 85, 'score'],
  // технические колонки (скрыты): из них считаются медианы
  ['просмотры', 90, 'num'], ['лайки', 80, 'num'], ['комментарии', 90, 'num'],
  ['медиана', 90, 'num'], ['обновлено', 120, 'date'], ['источник', 110, ''], ['ID', 110, '']];
const F = {};
FEED.forEach((c, i) => { F[c[0]] = i; });
const FEED_HIDE_FROM = F['просмотры'];

const COLS = {
  [T.SUMMARY]: [['📊 Сводка', 330, ''], ['', 150, ''], ['', 150, ''], ['', 170, ''], ['', 330, '']],
  [T.DONORS]: [['Соцсеть', 95, 'platform'], ['Аккаунт', 170, ''], ['Ссылка', 240, ''],
    ['Гео', 60, ''], ['Тематика', 150, ''], ['Подписчики', 100, 'num'],
    ['Медиана', 95, 'num'], ['Постов в базе', 85, 'num'], ['Хитов за 30 дн', 85, 'num'],
    ['Последняя проверка', 135, 'date'], ['Активно', 70, 'check'], ['Заметка', 280, 'text']],
  [T.QUERIES]: [['Гео', 60, ''], ['Язык', 60, ''], ['Тематика', 150, ''],
    ['Ключевые слова (через запятую)', 380, ''], ['Активно', 70, 'check']],
  [T.PARAMS]: [['Параметр', 210, ''], ['Значение', 160, ''], ['Описание', 560, 'text']],
  [T.SPOSTS]: [['Собрано', 125, 'date'], ['ID', 120, ''], ['Соцсеть', 85, ''],
    ['Гео', 55, ''], ['Тематика', 120, ''], ['Запрос', 140, ''], ['Ссылка', 230, ''],
    ['Автор', 130, ''], ['Текст', 300, 'text'], ['Опубликовано', 125, 'date'],
    ['Просмотры', 95, 'num'], ['Лайки', 80, 'num'], ['Комментарии', 95, 'num'],
    ['Репосты', 80, 'num'], ['Подписчики', 95, 'num'], ['Просмотров/час', 95, 'num'],
    ['Скор', 70, 'score']],
  [T.CHANNELS]: [['ID', 120, ''], ['Название', 170, ''], ['Площадка', 95, ''],
    ['Профиль', 150, ''], ['Отключён', 80, ''], ['Гео', 60, ''], ['Маска', 160, ''],
    ['Активно', 70, 'check'], ['Заметка', 260, 'text']],
  [T.QUEUE]: [['Создано', 125, 'date'], ['Когда', 125, 'date'], ['Канал ID', 120, ''],
    ['Канал', 150, ''], ['Гео', 55, ''], ['Текст (посты треда через строку ---)', 420, 'text'],
    ['Статус', 120, ''], ['Postiz ID', 140, ''], ['Ответ', 300, 'text'], ['Источник', 220, '']],
  [T.LOG]: [['Время', 135, 'date'], ['Режим', 80, ''], ['Соцсеть', 85, ''],
    ['Объект', 260, ''], ['Собрано', 75, 'num'], ['Новых', 70, 'num'], ['Хитов', 70, 'num'],
    ['Стоимость, $', 90, ''], ['Статус', 360, 'text']],
};
const isFeed_ = tab => tab === T.ANOM || tab === T.GITHUB ||
  Object.keys(PT).some(k => PT[k] === tab);
const cols_ = tab => (isFeed_(tab) ? FEED : COLS[tab]);

const TAB_ORDER = [T.ANOM, PT.youtube, PT.tiktok, PT.instagram, PT.twitter, PT.reddit, T.GITHUB,
  T.QUEUE, T.CHANNELS, T.SUMMARY, T.DONORS, T.QUERIES, T.PARAMS, T.SPOSTS, T.LOG];
const TAB_COLORS = {[T.ANOM]: '#f26b43', [PT.youtube]: '#ff0000', [PT.tiktok]: '#25f4ee',
  [PT.instagram]: '#e1306c', [PT.twitter]: '#000000', [PT.reddit]: '#ff4500',
  [PT.threads]: '#555555', [T.GITHUB]: '#6e5494', [T.SUMMARY]: '#4d99f2',
  [T.DONORS]: '#73bf66', [T.QUERIES]: '#9e80d9', [T.PARAMS]: '#8c8c8c',
  [T.QUEUE]: '#22a06b', [T.CHANNELS]: '#22a06b'};

const DEFAULT_PARAMS = [
  ['monthly_budget_usd', 17, 'Потолок трат Apify за расчётный месяц, $ (берётся из аккаунта Apify). Тариф Starter = $19'],
  ['donor_daily_budget_usd', 0.5, 'Сколько тратить в день на проверку доноров, $'],
  ['search_daily_budget_usd', 0.05, 'Сколько тратить в день на поиск по ключевым словам, $ (0 — выключить)'],
  ['donor_first_posts', 10, 'Сколько последних постов брать у донора при первой проверке'],
  ['donor_daily_posts', 4, 'Сколько последних постов брать у донора при следующих проверках'],
  ['donor_x_median', 3, '🚀 ЗАЛЕТЕЛО: пост набрал в N раз больше медианы этого донора'],
  ['donor_up_x', 1.5, '📈 выше нормы: пост набрал в N раз больше медианы донора'],
  ['donor_max_age_days', 4, 'Сигналы ставим только постам не старше стольких дней'],
  ['donor_mature_hours', 48, 'Медиана донора считается по постам старше стольких часов'],
  ['min_views', 1000, 'Минимум просмотров для «ЗАЛЕТЕЛО»/аномалии (TikTok, YouTube, X)'],
  ['min_likes', 200, 'Минимум лайков для «ЗАЛЕТЕЛО» (Instagram, Threads считаются по лайкам)'],
  ['min_reddit_score', 50, 'Минимум апвоутов для Reddit'],
  ['translate', 'да', 'Переводить суть постов на русский (да/нет)'],
  ['active_geos', 'TR,DACH,ES,BR,GLOBAL', 'Гео в работе через запятую. Доноры и запросы других гео пропускаются (например, KZ выключен)'],
  ['github_queries', 'crypto casino, sports betting, betting bot, casino, telegram casino, crypto airdrop, pump.fun, polymarket',
    'GitHub: темы для поиска новых репозиториев через запятую (пусто — выключить)'],
  ['github_days', 14, 'GitHub: смотрим репозитории, созданные за последние N дней'],
  ['github_stars_per_day', 15, 'GitHub: 🚀 ЗАЛЕТЕЛО, если репозиторий набирает столько звёзд в день'],
  ['github_min_stars', 30, 'GitHub: минимум звёзд для сигнала'],
  ['github_min_forks', 1, 'GitHub: минимум форков (у накрученных репозиториев их 0)'],
  ['github_min_size_kb', 30, 'GitHub: минимум размера кода, КБ (пустышки и вирусные приманки весят 1–10 КБ)'],
  ['search_platforms', 'tiktok,instagram,youtube,twitter,reddit', 'Соцсети для поиска: tiktok, instagram, youtube, twitter, reddit, threads (дорогой)'],
  ['results_per_query', 8, 'Сколько постов брать на один поисковый запрос'],
  ['date_window', 'week', 'Поиск: период day или week'],
  ['max_age_days', 7, 'Поиск: посты старше стольких дней отбрасываются'],
  ['anomaly_x_median', 5, 'Поиск: аномалия, если просмотров/час в N раз больше медианы соцсети и гео'],
  ['anomaly_x_followers', 10, 'Поиск: аномалия, если просмотров в N раз больше подписчиков автора'],
  ['history_rows', 3000, 'Поиск: сколько последних постов учитывать в медиане'],
  ['rotation_cursor', 0, 'Служебное: с какого поискового задания продолжить'],
  ['postiz_mode', 'draft', 'Postiz: draft — класть черновиками (проверка), schedule — ставить в расписание на время «Когда»'],
  ['postiz_max_per_run', 20, 'Postiz: сколько публикаций отправлять за один запуск (лимит API ~90 в час)'],
  ['gen_enabled', 'да', 'Генератор: каждый день сам писать публикации для каналов (да/нет)'],
  ['gen_posts_per_channel', 3, 'Генератор: максимум публикаций в сутки на канал (не больше числа слотов во времени публикации)'],
  ['gen_publish_time', '13:00, 17:30, 20:30', 'Генератор: слоты публикации по местному времени гео канала, через запятую'],
  ['gen_candidates', 25, 'Генератор: сколько свежих трендов показывать модели на один канал'],
  ['gen_effort', 'medium', 'Генератор: глубина размышлений модели — low, medium или high'],
  ['claude_model', 'claude-opus-5-5', 'Генератор: модель Claude'],
  ['x_max_chars', 280, 'X: лимит символов в одном твите (280 — обычный аккаунт; у Premium больше, но для тредов держим 280)'],
  ['x_publish_time', '', 'X: слоты публикации для X через запятую (например 9:30, 14:00, 21:00). Пусто — как gen_publish_time'],
];

const DEFAULT_QUERIES = [
  ['TR', 'tr', 'Беттинг', 'bahis, bahis siteleri'], ['TR', 'tr', 'Казино', 'casino, slot oyunları'],
  ['TR', 'tr', 'Ставки на спорт', 'iddaa, maç tahminleri'], ['TR', 'tr', 'Крипта', 'kripto para, bitcoin'],
  ['TR', 'tr', 'Крипто-казино', 'kripto casino'],
  ['DACH', 'de', 'Беттинг', 'wetten, buchmacher'], ['DACH', 'de', 'Казино', 'online casino, spielautomaten'],
  ['DACH', 'de', 'Ставки на спорт', 'sportwetten, wett tipps'], ['DACH', 'de', 'Крипта', 'krypto, bitcoin kaufen'],
  ['DACH', 'de', 'Крипто-казино', 'krypto casino'],
  ['ES', 'es', 'Беттинг', 'apuestas, casa de apuestas'], ['ES', 'es', 'Казино', 'casino online, tragaperras'],
  ['ES', 'es', 'Ставки на спорт', 'apuestas deportivas, pronósticos fútbol'],
  ['ES', 'es', 'Крипта', 'criptomonedas, cripto'], ['ES', 'es', 'Крипто-казино', 'casino cripto'],
  ['BR', 'pt', 'Беттинг', 'bets, casa de apostas'], ['BR', 'pt', 'Казино', 'cassino online'],
  ['BR', 'pt', 'Ставки на спорт', 'apostas esportivas, palpites futebol'],
  ['BR', 'pt', 'Крипта', 'criptomoedas, cripto'], ['BR', 'pt', 'Крипто-казино', 'cassino cripto'],
];

// Стартовый список доноров: [соцсеть, аккаунт, гео, тематика, заметка]
const DONOR_SEED_BASE = [
  ["tiktok", "parodiailesi", "TR", "Ставки на спорт", "скетчи про iddaa"],
  ["tiktok", "traderemredere", "TR", "Крипта", ""],
  ["tiktok", "sportwettensheriff", "DACH", "Ставки на спорт", "истории про ставки"],
  ["tiktok", "kemocion", "ES", "Казино", ""],
  ["tiktok", "ejavieralonso", "ES", "Казино", ""],
  ["tiktok", "diferentesperoiguales26", "ES", "Беттинг", ""],
  ["tiktok", "iforenzic", "ES", "Ставки на спорт", "прогнозы, англ."],
  ["tiktok", "powerstats.es", "ES", "Ставки на спорт", "статистика матчей"],
  ["tiktok", "cryptobrunoo", "ES", "Крипта", ""],
  ["tiktok", "saraafahmii", "ES", "Крипта", ""],
  ["tiktok", "zone.gta6", "BR", "Ставки на спорт", "palpites"],
  ["tiktok", "traderjovemrico", "BR", "Крипта", ""],
  ["youtube", "RobertoMtzTV", "ES", "Ставки на спорт", ""],
  ["youtube", "JavierLopeix", "ES", "Ставки на спорт", ""],
  ["youtube", "andresgarzam", "ES", "Крипта", ""],
  ["youtube", "Cryptobruj", "ES", "Крипта", ""],
  ["youtube", "FULLTRADER", "BR", "Ставки на спорт", ""],
  ["youtube", "AugustoBackes", "BR", "Крипта", ""],
  ["youtube", "emirusahin", "TR", "Крипта", ""],
  ["youtube", "uzmancoin", "TR", "Крипта", ""],
  ["youtube", "ykollektiv", "DACH", "Беттинг", "документалки"],
  ["youtube", "LadyLuckHQ", "GLOBAL", "Казино", "англ., тренды слотов"],
  ["youtube", "bcproductionvideos", "GLOBAL", "Крипто-казино", "англ., разборы"],
  ["twitter", "enosportz", "TR", "Ставки на спорт", ""],
  ["twitter", "sykn1977", "TR", "Ставки на спорт", ""],
  ["twitter", "zamliy_88", "TR", "Ставки на спорт", "купоны"],
  ["twitter", "matrixiddaa", "TR", "Ставки на спорт", ""],
  ["twitter", "baykahin21", "TR", "Беттинг", ""],
  ["twitter", "blackchankripto", "TR", "Крипта", ""],
  ["twitter", "ErenCaner", "TR", "Крипта", ""],
  ["twitter", "Picks_Online", "ES", "Ставки на спорт", ""],
  ["twitter", "SoyTipsElVerde", "ES", "Ставки на спорт", ""],
  ["twitter", "Apuestas_Prof", "ES", "Ставки на спорт", ""],
  ["twitter", "SanArpicks", "ES", "Беттинг", ""],
  ["instagram", "iddaa", "TR", "Ставки на спорт", "официальный iddaa"],
  ["instagram", "kriptoparaorg", "TR", "Крипта", ""],
  ["instagram", "sportwetten_pioniere", "DACH", "Ставки на спорт", ""],
  ["instagram", "garciatips.javi", "ES", "Беттинг", ""],
  ["instagram", "sportium", "ES", "Беттинг", "букмекер"],
  ["reddit", "sportsbook", "GLOBAL", "Ставки на спорт", ""],
  ["reddit", "sportsbetting", "GLOBAL", "Ставки на спорт", ""],
  ["reddit", "gambling", "GLOBAL", "Казино", ""],
  ["reddit", "onlinegambling", "GLOBAL", "Казино", ""],
  ["reddit", "CryptoCurrency", "GLOBAL", "Крипта", ""],
  ["reddit", "farialimabets", "BR", "Беттинг", ""],
  ["reddit", "futebol", "BR", "Ставки на спорт", ""],
  ["reddit", "wallstreetbetsGER", "DACH", "Крипта", ""],
  ["reddit", "fulbo", "ES", "Ставки на спорт", "Латам"]
];

// Пакет доноров под тематики X-аккаунтов: UFC, VALORANT, Dota 2, Футбол (ES)
const DONOR_PACK_ES_TOPICS = [
  ["youtube", "ufcespanol", "ES", "UFC", "UFC Español, официальный"],
  ["tiktok", "ufcespanol", "ES", "UFC", "UFC Español, официальный"],
  ["twitter", "UFCEspanol", "ES", "UFC", "UFC Español, официальный"],
  ["twitter", "MMASINLIMITES", "ES", "UFC", "MMA-медиа"],
  ["twitter", "KOlmeneroMMA", "ES", "UFC", "журналист MMA"],
  ["twitter", "Infinity_MMA", "ES", "UFC", "разборы MMA"],
  ["tiktok", "cesardiaaz", "ES", "UFC", "UFC по-испански"],
  ["tiktok", "nanoestiloz", "ES", "UFC", "MMA español"],
  ["tiktok", "horcus", "ES", "VALORANT", "стример, клипы"],
  ["youtube", "Horcus", "ES", "VALORANT", "стример"],
  ["tiktok", "viizzzm", "ES", "VALORANT", "стример, SoloQ"],
  ["tiktok", "zerodax_fps", "ES", "VALORANT", "гайды и лайнапы"],
  ["youtube", "mixwellVAL", "ES", "VALORANT", "Mixwell, про-игрок"],
  ["youtube", "BlackValorantenEspaño", "ES", "VALORANT", "турниры SoloQ"],
  ["twitter", "VALORANTes", "ES", "VALORANT", "официальный, Испания"],
  ["twitter", "SirMaza", "ES", "VALORANT", "кастер, киберспорт"],
  ["twitter", "BDERADIANTE", "ES", "VALORANT", "новости VALORANT"],
  ["instagram", "esvalorant", "ES", "VALORANT", "официальный, Испания"],
  ["youtube", "Smashdota", "ES", "Dota 2", "гайды и геймплей"],
  ["youtube", "DarkDota2", "ES", "Dota 2", "патчи и новости"],
  ["youtube", "CodiciaDota", "ES", "Dota 2", "гайды"],
  ["tiktok", "atondota2", "ES", "Dota 2", "истории и факты Dota"],
  ["twitter", "viciuslab", "ES", "Dota 2", "турниры, Испания"],
  ["twitter", "3HuntLe0", "ES", "Dota 2", "ютубер Dota"],
  ["twitter", "LaLiga", "ES", "Футбол", "официальный"],
  ["youtube", "LaLiga", "ES", "Футбол", "официальный"],
  ["tiktok", "laliga", "ES", "Футбол", "официальный"],
  ["instagram", "laliga", "ES", "Футбол", "официальный"],
  ["twitter", "mundodeportivo", "ES", "Футбол", "спортивная газета"],
  ["twitter", "MPlusDeportes", "ES", "Футбол", "Movistar Plus Deportes"]
];

const DONOR_SEED = DONOR_SEED_BASE.concat(DONOR_PACK_ES_TOPICS);

// ===================== СОЦСЕТИ =====================
function num_(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isNaN(n) ? null : Math.round(n);
}
function date_(v) {
  if (!v) return null;
  if (typeof v === 'number' || /^\d+$/.test(String(v))) return new Date(Number(v) * 1000);
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}
function text_(v) {
  if (!v) return '';
  return String(v).replace(/\\u(d[89ab][0-9a-f]{2})\\u(d[c-f][0-9a-f]{2})/gi,
    (m, a, b) => String.fromCodePoint(0x10000 + ((parseInt(a, 16) - 0xD800) << 10) +
      parseInt(b, 16) - 0xDC00));
}
const lc_ = s => String(s || '').trim().replace(/^@/, '').toLowerCase();

// metric: по чему считаем медиану донора. price — $ за пост, start — $ за запуск.
const P = {
  tiktok: {
    name: 'TikTok', metric: 'views', start: 0.001, minCap: 0.5,
    search: {actor: 'clockworks/tiktok-scraper', price: 0.005,
      input: (q, n, p) => ({searchQueries: [q.keyword], searchSection: '/video', resultsPerPage: n,
        videoSearchDateFilter: p.date_window === 'day' ? 'PAST_24_HOURS' : 'PAST_WEEK'})},
    donor: {actor: 'clockworks/tiktok-scraper', price: 0.0037, batch: 10,
      input: (ds, n) => ({profiles: ds.map(d => d.handle), resultsPerPage: n,
        profileSorting: 'latest', excludePinnedPosts: true})},
    owner: it => lc_((it.authorMeta || {}).name),
    norm: it => {
      const a = it.authorMeta || {};
      return {id: String(it.id), url: it.webVideoUrl, author: a.name || '', text: text_(it.text),
        published: date_(it.createTimeISO || it.createTime), views: num_(it.playCount),
        likes: num_(it.diggCount), comments: num_(it.commentCount), shares: num_(it.shareCount),
        followers: num_(a.fans)};
    },
  },
  instagram: {
    name: 'Instagram', metric: 'likes', start: 0, minCap: 0.05,
    search: {actor: 'apify/instagram-hashtag-scraper', price: 0.0026,
      input: (q, n) => ({hashtags: [q.keyword.replace(/\s+/g, '').toLowerCase()],
        resultsType: 'posts', resultsLimit: n})},
    donor: {actor: 'apify/instagram-scraper', price: 0.0027, batch: 10,
      input: (ds, n) => ({directUrls: ds.map(d => d.url), resultsType: 'posts', resultsLimit: n})},
    owner: it => lc_(it.ownerUsername),
    norm: it => ({id: String(it.id || it.shortCode), url: it.url, author: it.ownerUsername || '',
      text: text_(it.caption), published: date_(it.timestamp),
      views: num_(it.videoPlayCount || it.videoViewCount), likes: num_(it.likesCount),
      comments: num_(it.commentsCount), shares: null, followers: null}),
  },
  youtube: {
    name: 'YouTube', metric: 'views', start: 0, minCap: 0.05,
    search: {actor: 'streamers/youtube-scraper', price: 0.0053,
      input: (q, n, p) => ({searchQueries: [q.keyword], maxResults: n, maxResultsShorts: 0,
        maxResultStreams: 0, dateFilter: p.date_window === 'day' ? 'today' : 'week',
        sortingOrder: 'views'})},
    donor: {actor: 'streamers/youtube-scraper', price: 0.004, batch: 10,
      input: (ds, n) => ({startUrls: ds.map(d => ({url: d.url})), maxResults: n,
        maxResultsShorts: 0, maxResultStreams: 0, sortVideosBy: 'NEWEST'})},
    owner: it => lc_(it.channelUsername || it.channelName),
    norm: it => ({id: String(it.id), url: it.url, author: it.channelName || '',
      text: text_(it.title), published: date_(it.date), views: num_(it.viewCount),
      likes: num_(it.likes), comments: num_(it.commentsCount), shares: null,
      followers: num_(it.numberOfSubscribers)}),
  },
  twitter: {
    name: 'X/Twitter', metric: 'views', start: 0, minCap: 0.05,
    search: {actor: 'apidojo/tweet-scraper', price: 0.0004,
      input: (q, n) => ({searchTerms: [q.keyword], maxItems: n, sort: 'Top', tweetLanguage: q.lang})},
    donor: {actor: 'apidojo/tweet-scraper', price: 0.0004, batch: 1,
      input: (ds, n) => ({twitterHandles: ds.map(d => d.handle), maxItems: n, sort: 'Latest'})},
    owner: it => lc_((it.author || {}).userName),
    skip: it => it.isRetweet,
    norm: it => {
      const a = it.author || {};
      return {id: String(it.id), url: it.url, author: a.userName || '',
        text: text_(it.fullText || it.text), published: date_(it.createdAt),
        views: num_(it.viewCount), likes: num_(it.likeCount), comments: num_(it.replyCount),
        shares: num_(it.retweetCount), followers: num_(a.followers)};
    },
  },
  reddit: {
    name: 'Reddit', metric: 'views', start: 0.003, minCap: 0.05,
    search: {actor: 'automation-lab/reddit-scraper', price: 0.00115,
      input: (q, n, p) => ({searchQueries: [q.keyword], maxPostsPerSource: n, sort: 'top',
        timeFilter: p.date_window === 'day' ? 'day' : 'week', includeComments: false})},
    donor: {actor: 'automation-lab/reddit-scraper', price: 0.00115, batch: 10,
      input: (ds, n) => ({urls: ds.map(d => d.url), maxPostsPerSource: n, sort: 'new',
        includeComments: false})},
    owner: it => lc_(it.subreddit),
    skip: it => it.type && it.type !== 'post',
    // Reddit без публичных просмотров: в «Просмотры» кладём апвоуты (score)
    norm: it => ({id: String(it.id), url: it.permalink || it.url,
      author: 'r/' + it.subreddit + ' · u/' + it.author,
      text: text_((it.title || '') + (it.selfText ? '\n' + it.selfText : '')),
      published: date_(it.createdAt), views: num_(it.score), likes: num_(it.score),
      comments: num_(it.numComments), shares: null, followers: null}),
  },
  threads: {
    name: 'Threads', metric: 'likes', start: 0.02, minCap: 0.5,
    search: {actor: 'futurizerush/meta-threads-scraper', price: 0.009,
      input: (q, n, p) => ({mode: 'search', keywords: [q.keyword], max_posts: Math.max(n, 10),
        search_filter: p.date_window === 'day' ? 'recent' : 'top'})},
    donor: {actor: 'futurizerush/meta-threads-scraper', price: 0.009, batch: 10,
      input: (ds, n) => ({mode: 'user', usernames: ds.map(d => d.handle),
        max_posts: Math.max(n, 10)})},
    owner: it => lc_(it.username),
    skip: it => it.record_type && it.record_type !== 'post',
    norm: it => ({id: String(it.post_code), url: it.post_url, author: it.username || '',
      text: text_(it.text_content), published: date_(it.created_at),
      views: num_(it.view_count), likes: num_(it.like_count), comments: num_(it.reply_count),
      shares: num_(it.repost_count), followers: num_(it.followers_count)}),
  },
};
function profileUrl_(platform, handle) {
  const h = handle.replace(/^@/, '');
  return {
    tiktok: 'https://www.tiktok.com/@' + h, instagram: 'https://www.instagram.com/' + h + '/',
    youtube: 'https://www.youtube.com/@' + h, twitter: 'https://x.com/' + h,
    reddit: 'https://www.reddit.com/r/' + h + '/', threads: 'https://www.threads.com/@' + h,
  }[platform];
}

// ===================== МЕНЮ И НАСТРОЙКА =====================
function onOpen() {
  SpreadsheetApp.getUi().createMenu('🔥 Аномалии')
    .addItem('⚙️ Первичная настройка', 'setup')
    .addSeparator()
    .addItem('▶️ Запустить сбор сейчас', 'dailyPlan')
    .addItem('🔄 Забрать готовые результаты', 'tick')
    .addItem('🐙 Обновить GitHub', 'githubNow')
    .addItem('🧹 Очистить GitHub и собрать заново', 'githubReset')
    .addItem('📊 Обновить сводку', 'refreshSummary')
    .addSeparator()
    .addItem('🔑 Сменить ключ Apify', 'askToken')
    .addItem('👥 Добавить доноров: UFC, VALORANT, Dota 2, Футбол', 'addDonorPack')
    .addSeparator()
    .addItem('📤 Postiz: ключ', 'askPostizKey')
    .addItem('📤 Postiz: загрузить каналы', 'postizChannels')
    .addItem('📤 Postiz: отправить очередь', 'postizSendQueue')
    .addSeparator()
    .addItem('✍️ Claude: ключ', 'askClaudeKey')
    .addItem('✍️ Сгенерировать публикации сейчас', 'generateNow')
    .addItem('🧹 Сбросить очередь сбора Apify', 'clearQueue')
    .addToUi();
}

function book_() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(SPREADSHEET_ID);
}

function askToken() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Ключ Apify', 'Apify → Settings → API & Integrations → Personal API token',
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() === ui.Button.OK && r.getResponseText().trim()) {
    PropertiesService.getScriptProperties().setProperty('APIFY_TOKEN', r.getResponseText().trim());
    return true;
  }
  return false;
}

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('APIFY_TOKEN') && !askToken()) return;
  ensureStructure_();
  ScriptApp.getProjectTriggers().forEach(t => {
    if (['dailyPlan', 'tick'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyPlan').timeBased().everyDays(1).atHour(DAILY_HOUR).create();
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(10).create();
  refreshSummary();
  try {
    SpreadsheetApp.getUi().alert('Готово! Сбор будет каждый день около ' + DAILY_HOUR +
      ':00. Чтобы запустить сейчас: меню «🔥 Аномалии» → «▶️ Запустить сбор сейчас».');
  } catch (e) { /* запуск не из таблицы */ }
}

// ===================== ТАБЛИЦА =====================
function header_(tab) { return cols_(tab).map(c => c[0]); }
function ci_(tab, name) { return header_(tab).indexOf(name); }  // 0-based
function sheet_(tab) { return book_().getSheetByName(tab); }
function colLetter_(n) {  // 1-based → A, B, …, AA
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/** Возвращает лист, создавая и оформляя его при необходимости. */
function ensureTab_(tab) {
  const ss = book_();
  let sh = ss.getSheetByName(tab);
  if (sh) return sh;
  const first = ss.getSheets()[0];
  if (ss.getSheets().length === 1 && first.getLastRow() === 0 &&
      /^(Sheet1|Лист1)$/.test(first.getName())) {
    sh = first.setName(tab);
  } else {
    sh = ss.insertSheet(tab, Math.min(Math.max(TAB_ORDER.indexOf(tab), 0), ss.getSheets().length));
  }
  styleSheet_(sh, tab);
  if (tab === T.QUERIES) {
    writeRows_(sh, DEFAULT_QUERIES.map(r => r.concat([true])));
  } else if (tab === T.DONORS) {
    writeRows_(sh, DONOR_SEED.map(([pl, h, g, t, note]) =>
      [pl, h, profileUrl_(pl, h), g, t, '', '', '', '', '', true, note || '']));
  } else if (tab === T.PARAMS) {
    writeRows_(sh, DEFAULT_PARAMS);
  }
  return sh;
}

function ensureStructure_() {
  const ss = book_();
  const before = ss.getSheets().length;
  TAB_ORDER.forEach(ensureTab_);
  const have = new Set(rows_(T.PARAMS).map(r => String(r[0]).trim()));
  const missing = DEFAULT_PARAMS.filter(p => !have.has(p[0]));
  if (missing.length) writeRows_(sheet_(T.PARAMS), missing);
  if (ss.getSheets().length !== before) {
    TAB_ORDER.forEach((tab, i) => {
      ss.setActiveSheet(ss.getSheetByName(tab));
      ss.moveActiveSheet(i + 1);
    });
    ss.setActiveSheet(ss.getSheetByName(T.ANOM));
  }
}

function styleSheet_(sh, tab) {
  const cols = cols_(tab);
  const n = cols.length;
  sh.getRange(1, 1, 1, n).setValues([header_(tab)])
    .setBackground('#2b3345').setFontColor('#ffffff').setFontWeight('bold')
    .setVerticalAlignment('middle').setWrap(true);
  sh.setFrozenRows(1);
  sh.setRowHeight(1, 34);
  if (TAB_COLORS[tab]) sh.setTabColor(TAB_COLORS[tab]);
  if (sh.getMaxColumns() > n) sh.deleteColumns(n + 1, sh.getMaxColumns() - n);
  const statusRules = [];
  const rules = [];
  cols.forEach(([, width, kind], i) => {
    const c = i + 1;
    sh.setColumnWidth(c, width);
    const body = sh.getRange(2, c, sh.getMaxRows() - 1, 1);
    body.setVerticalAlignment('middle');
    if (kind === 'text') body.setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    if (kind === 'num') body.setNumberFormat('#,##0');
    if (kind === 'date') body.setNumberFormat('yyyy-mm-dd hh:mm');
    if (kind === 'score') {
      body.setNumberFormat('0.0"×"').setFontWeight('bold').setHorizontalAlignment('center');
      rules.push(SpreadsheetApp.newConditionalFormatRule()
        .setGradientMinpointWithValue('#ffffff', SpreadsheetApp.InterpolationType.NUMBER, '1')
        .setGradientMidpointWithValue('#ffd966', SpreadsheetApp.InterpolationType.NUMBER, '3')
        .setGradientMaxpointWithValue('#f05a4d', SpreadsheetApp.InterpolationType.NUMBER, '15')
        .setRanges([body]).build());
    }
    if (kind === 'status') {
      body.setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInList(STATUSES, true).setAllowInvalid(true).build());
      STATUSES.forEach((s, k) => statusRules.push(SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo(s).setBackground(STATUS_COLORS[k]).setRanges([body]).build()));
    }
    if (kind === 'platform') {
      body.setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInList(PLATFORM_KEYS, true).setAllowInvalid(true).build());
    }
  });
  if (isFeed_(tab)) {
    // Подсветка всей строки по сигналу, как в ленте: зелёный — залетело, жёлтый — выше нормы
    const all = sh.getRange(2, 1, sh.getMaxRows() - 1, n);
    const sig = '$' + colLetter_(F['сигнал'] + 1) + '2';
    [[SIG.HIT, '#d9f2d0'], [SIG.ANOM, '#d9f2d0'], [SIG.UP, '#fff4c2']].forEach(([v, color]) =>
      rules.push(SpreadsheetApp.newConditionalFormatRule()
        .whenFormulaSatisfied('=' + sig + '="' + v + '"').setBackground(color)
        .setRanges([all]).build()));
    sh.getRange(2, F['сигнал'] + 1, sh.getMaxRows() - 1, 1).setFontWeight('bold');
    sh.getRange(2, F['ссылка'] + 1, sh.getMaxRows() - 1, 1)
      .setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    sh.hideColumns(FEED_HIDE_FROM + 1, n - FEED_HIDE_FROM);
  }
  const allRules = statusRules.concat(rules);
  if (allRules.length) sh.setConditionalFormatRules(allRules);
  if (tab !== T.SUMMARY && !sh.getFilter()) sh.getRange(1, 1, sh.getMaxRows(), n).createFilter();
}

function rows_(tab) {
  const sh = sheet_(tab);
  if (!sh) return [];
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, cols_(tab).length).getValues();
}

function safe_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') {
    v = v.slice(0, 1000);
    if (/^[=+\-@]/.test(v)) return "'" + v;  // не дать тексту стать формулой
  }
  return v;
}

function writeRows_(sh, rows) {
  if (!rows.length) return;
  const n = rows[0].length;
  const start = Math.max(sh.getLastRow(), 1) + 1;
  if (start + rows.length - 1 > sh.getMaxRows()) {
    sh.insertRowsAfter(sh.getMaxRows(), start + rows.length - 1 - sh.getMaxRows() + 200);
  }
  sh.getRange(start, 1, rows.length, n).setValues(rows.map(r => r.map(safe_)));
  // Галочки только на заполненных строках, иначе пустые строки считаются занятыми
  (cols_(sh.getName()) || []).forEach(([, , kind], i) => {
    if (kind === 'check') sh.getRange(start, i + 1, rows.length, 1).insertCheckboxes();
  });
}

/** Перезаписать все строки листа (для обновления метрик уже известных постов). */
function rewriteRows_(sh, rows) {
  if (rows.length) sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows.map(r => r.map(safe_)));
}

function sortDesc_(tab, colNames) {
  const sh = sheet_(tab);
  const last = sh.getLastRow();
  if (last < 3) return;
  sh.getRange(2, 1, last - 1, cols_(tab).length)
    .sort(colNames.map(c => ({column: ci_(tab, c) + 1, ascending: false})));
}

function params_() {
  const p = {};
  DEFAULT_PARAMS.forEach(([k, v]) => { p[k] = v; });
  rows_(T.PARAMS).forEach(r => { if (String(r[0]).trim()) p[String(r[0]).trim()] = r[1]; });
  Object.keys(p).forEach(k => {
    const d = DEFAULT_PARAMS.find(x => x[0] === k);
    if (d && typeof d[1] === 'number') {
      const v = Number(String(p[k]).replace(',', '.'));
      p[k] = isNaN(v) ? d[1] : v;
    }
  });
  p.search_platforms = String(p.search_platforms).split(',').map(s => s.trim().toLowerCase())
    .filter(s => P[s]);
  p.date_window = String(p.date_window).trim() === 'day' ? 'day' : 'week';
  p.translate = yes_(p.translate);
  p.active_geos = String(p.active_geos || '').split(',').map(g => g.trim().toUpperCase()).filter(Boolean);
  p.geoOn = g => !p.active_geos.length || p.active_geos.indexOf(String(g).trim().toUpperCase()) >= 0;
  return p;
}

function setParam_(key, value) {
  const sh = sheet_(T.PARAMS);
  const rows = rows_(T.PARAMS);
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === key) { sh.getRange(i + 2, 2).setValue(value); return; }
  }
  writeRows_(sh, [[key, value, '']]);
}

// «Активно»: выключено только если галочка снята или написано «нет». Пусто = включено.
const yes_ = v => v !== false &&
  ['false', 'нет', 'no', '0'].indexOf(String(v).trim().toLowerCase()) < 0;

function queries_() {
  const out = [];
  rows_(T.QUERIES).forEach(([geo, lang, topic, kws, active]) => {
    if (!yes_(active) || !String(kws).trim()) return;
    String(kws).split(',').map(s => s.trim()).filter(Boolean).forEach(k =>
      out.push({geo: String(geo).trim(), lang: String(lang).trim() || 'en',
        topic: String(topic).trim(), keyword: k}));
  });
  return out;
}

function donors_() {
  const h = header_(T.DONORS);
  return rows_(T.DONORS).map((r, i) => {
    const d = {row: i + 2};
    h.forEach((name, k) => { d[name] = r[k]; });
    d.platform = String(d['Соцсеть']).trim().toLowerCase();
    d.handle = String(d['Аккаунт']).trim().replace(/^@/, '');
    d.url = String(d['Ссылка']).trim() || (P[d.platform] ? profileUrl_(d.platform, d.handle) : '');
    d.active = yes_(d['Активно']);
    return d;
  }).filter(d => d.handle && P[d.platform]);
}

function log_(rows) {
  writeRows_(sheet_(T.LOG), rows);
}

// ----- оформление значений -----
function fmtK_(n) {
  n = Number(n) || 0;
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.0', '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace('.0', '') + 'k';
  return String(Math.round(n));
}
function unit_(platform) {
  return platform === 'reddit' ? 'апв' : P[platform].metric === 'likes' ? 'лайков' : 'просм';
}
function title_(text) {
  const line = String(text || '').split('\n').map(s => s.trim()).filter(Boolean)[0] || '';
  return line.length > 140 ? line.slice(0, 137) + '…' : line;
}

let TR_LEFT = 300;  // переводов за один запуск скрипта
function ru_(text, enabled) {
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!text) return '';
  const letters = (text.match(/\p{L}/gu) || []).length || 1;
  if ((text.match(/[а-яё]/gi) || []).length / letters > 0.5) return text;  // уже по-русски
  if (!enabled || TR_LEFT-- <= 0) return '';
  try { return LanguageApp.translate(text, '', 'ru'); } catch (e) { return ''; }
}

function emptyFeedRow_() { return FEED.map(() => ''); }

// ===================== APIFY =====================
function token_() {
  const t = PropertiesService.getScriptProperties().getProperty('APIFY_TOKEN');
  if (!t) throw new Error('Нет ключа Apify: меню «🔥 Аномалии» → «🔑 Сменить ключ Apify»');
  return t;
}

function apify_(method, path, payload) {
  const opt = {method: method, muteHttpExceptions: true,
    headers: {Authorization: 'Bearer ' + token_()}};
  if (payload) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(payload); }
  const r = UrlFetchApp.fetch(APIFY + path, opt);
  const code = r.getResponseCode();
  const body = r.getContentText();
  if (code >= 400) throw new Error('Apify ' + code + ': ' + body.slice(0, 300));
  return JSON.parse(body);
}

function monthlySpent_() {
  return Number(apify_('get', '/users/me/limits').data.current.monthlyUsageUsd) || 0;
}

// ===================== ПЛАНИРОВАНИЕ =====================
function state_() {
  const s = PropertiesService.getScriptProperties().getProperty('STATE');
  return s ? JSON.parse(s) : {queue: [], running: [], finalize: false};
}
function saveState_(s) {
  PropertiesService.getScriptProperties().setProperty('STATE', JSON.stringify(s));
}

function clearQueue() {
  saveState_({queue: [], running: [], finalize: false});
}

function dailyPlan() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    ensureStructure_();
    const p = params_();
    const now = new Date();
    const st = state_();
    if (st.queue.length) {
      log_([[now, 'план', '', '', '', '', '', '', 'Не успели выполнить вчерашних заданий: ' +
        st.queue.length + ' (сняты)']]);
    }
    try { runGithub_(p); } catch (e) {
      log_([[now, 'github', 'GitHub', '', 0, 0, 0, 0, 'ошибка: ' + String(e.message || e).slice(0, 300)]]);
    }
    const spent = monthlySpent_();
    let left = p.monthly_budget_usd - spent;
    if (left <= 0.005) {
      log_([[now, 'план', '', '', '', '', '', '', 'Месячный бюджет исчерпан: потрачено $' +
        spent.toFixed(2)]]);
      st.queue = [];
      st.finalize = true;
      saveState_(st);
      return;
    }
    const donorJobs = planDonors_(p, Math.min(p.donor_daily_budget_usd, left));
    left -= donorJobs.reduce((a, j) => a + j.est, 0);
    const searchJobs = planSearch_(p, Math.min(p.search_daily_budget_usd, left));
    st.queue = donorJobs.concat(searchJobs);
    st.finalize = true;
    saveState_(st);
    log_([[now, 'план', '', '', '', '', '', st.queue.reduce((a, j) => a + j.est, 0).toFixed(3),
      'Запланировано: доноров ' + donorJobs.reduce((a, j) => a + j.donors.length, 0) +
      ' (' + donorJobs.length + ' запусков), поисковых запросов ' + searchJobs.length +
      '. Потрачено за месяц $' + spent.toFixed(2)]]);
  } finally {
    lock.releaseLock();
  }
  tick();
}

function planDonors_(p, budget) {
  const counts = {};
  PLATFORM_KEYS.forEach(k => rows_(PT[k]).forEach(r => {
    const key = r[F['площадка']] + '|' + lc_(r[F['донор']]);
    counts[key] = (counts[key] || 0) + 1;
  }));
  const ds = donors_().filter(d => d.active && p.geoOn(d['Гео']));
  const t = d => (d['Последняя проверка'] ? new Date(d['Последняя проверка']).getTime() : 0);
  ds.sort((a, b) => t(a) - t(b));
  const groups = {};
  let spent = 0;
  for (const d of ds) {
    const pl = P[d.platform];
    const n = (counts[pl.name + '|' + lc_(d.handle)] || 0) < 8 ? p.donor_first_posts
      : p.donor_daily_posts;
    const key = d.platform + n;
    const g = groups[key] || [];
    const isNew = !g.length || g[g.length - 1].donors.length >= pl.donor.batch;
    const cost = n * pl.donor.price + (isNew ? pl.start : 0);
    if (spent + cost > budget) continue;  // дорогой пропускаем, дешёвые могут влезть
    spent += cost;
    if (isNew) g.push({mode: 'donor', platform: d.platform, n: n, donors: [], est: pl.start});
    groups[key] = g;
    const job = g[g.length - 1];
    job.donors.push({handle: d.handle, url: d.url, row: d.row, geo: String(d['Гео']),
      topic: String(d['Тематика'])});
    job.est += n * pl.donor.price;
  }
  return Object.keys(groups).reduce((a, k) => a.concat(groups[k]), []);
}

function planSearch_(p, budget) {
  const jobs = [];
  queries_().filter(q => p.geoOn(q.geo))
    .forEach(q => p.search_platforms.forEach(pk => jobs.push({q: q, platform: pk})));
  if (!jobs.length || budget <= 0) return [];
  // стабильное перемешивание: каждый день новая порция из разных гео и соцсетей
  let seed = 42;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = jobs.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [jobs[i], jobs[j]] = [jobs[j], jobs[i]];
  }
  const n = p.results_per_query;
  const start = Math.floor(p.rotation_cursor) % jobs.length;
  const out = [];
  let spent = 0;
  let next = start;
  for (let k = 0; k < jobs.length; k++) {
    const idx = (start + k) % jobs.length;
    const job = jobs[idx];
    const pl = P[job.platform];
    const est = pl.start + n * pl.search.price;
    if (spent + est > budget) continue;  // дорогой пропускаем, ищем подешевле
    spent += est;
    out.push({mode: 'search', platform: job.platform, q: job.q, n: n, est: est});
    next = (idx + 1) % jobs.length;
  }
  setParam_('rotation_cursor', next);
  return out;
}

// ===================== ВЫПОЛНЕНИЕ =====================
function tick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  const started = Date.now();
  try {
    const st = state_();
    if (!st.queue.length && !st.running.length && !st.finalize) {
      try { generateQueue_(false); } catch (e) { /* продолжение генерации, если не успели */ }
      try { postizSendQueue_(); } catch (e) { /* залогируется при ручном запуске */ }
      return;
    }
    const still = [];
    for (const r of st.running) {
      if (Date.now() - started > 4 * 60 * 1000) { still.push(r); continue; }
      let run;
      try {
        run = apify_('get', '/actor-runs/' + r.id).data;
      } catch (e) { still.push(r); continue; }
      if (['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING'].indexOf(run.status) >= 0) {
        still.push(r);
        continue;
      }
      finishJob_(r.job, run);
    }
    st.running = still;
    while (st.running.length < MAX_RUNNING && st.queue.length &&
           Date.now() - started < 4 * 60 * 1000) {
      const job = st.queue.shift();
      try {
        st.running.push({id: startJob_(job), job: job});
      } catch (e) {
        if (/memory|concurren/i.test(String(e))) { st.queue.unshift(job); break; }  // позже
        log_([[new Date(), job.mode, P[job.platform].name, jobLabel_(job), 0, 0, 0, 0,
          'ошибка запуска: ' + String(e.message || e).slice(0, 300)]]);
      }
    }
    try { postizSendQueue_(); } catch (e) {
      log_([[new Date(), 'postiz', '', '', 0, 0, 0, 0, 'ошибка: ' + String(e.message || e).slice(0, 300)]]);
    }
    const done = !st.queue.length && !st.running.length && st.finalize;
    if (done) st.finalize = false;
    saveState_(st);
    if (done) refreshSummary();
    if (done) {
      PropertiesService.getScriptProperties().setProperty('COLLECT_DONE', todayStr_());
      try { generateQueue_(false); } catch (e) {
        log_([[new Date(), 'генератор', '', '', 0, 0, 0, 0, 'ошибка: ' + String(e.message || e).slice(0, 300)]]);
      }
    }
  } finally {
    lock.releaseLock();
  }
}

function jobLabel_(job) {
  return job.mode === 'donor' ? job.donors.map(d => d.handle).join(', ')
    : job.q.geo + ' · ' + job.q.topic + ' · ' + job.q.keyword;
}

function startJob_(job) {
  const pl = P[job.platform];
  const spec = job.mode === 'donor' ? pl.donor : pl.search;
  const input = job.mode === 'donor' ? spec.input(job.donors, job.n) : spec.input(job.q, job.n, params_());
  const maxItems = job.mode === 'donor' ? job.n * job.donors.length : job.n;
  const cap = Math.max(pl.minCap, Math.round(job.est * 150) / 100);
  const path = '/acts/' + spec.actor.replace('/', '~') + '/runs?timeout=900&maxItems=' + maxItems +
    '&maxTotalChargeUsd=' + cap.toFixed(2);
  return apify_('post', path, input).data.id;
}

function finishJob_(job, run) {
  const pl = P[job.platform];
  let items = [];
  let status = 'ок';
  if (run.status === 'FAILED') status = 'ошибка: запуск упал в Apify (' + (run.statusMessage || '') + ')';
  else {
    try {
      items = apify_('get', '/datasets/' + run.defaultDatasetId + '/items?clean=true&limit=1000');
    } catch (e) { status = 'ошибка чтения: ' + e.message; }
    if (run.status !== 'SUCCEEDED') status = 'частично (' + run.status + ')';
  }
  let cost = Number(run.usageTotalUsd) || 0;
  if (!cost && items.length) cost = job.est;  // Apify иногда списывает с задержкой
  try {
    const res = job.mode === 'donor' ? processDonors_(job, items) : processSearch_(job, items);
    log_([[new Date(), job.mode === 'donor' ? 'доноры' : 'поиск', pl.name, jobLabel_(job),
      items.length, res.fresh, res.hits, Math.round(cost * 10000) / 10000,
      res.note ? status + '; ' + res.note : status]]);
  } catch (e) {
    log_([[new Date(), job.mode, pl.name, jobLabel_(job), items.length, 0, 0, cost,
      'ошибка обработки: ' + String(e.stack || e).slice(0, 300)]]);
  }
}

function median_(xs) {
  const a = xs.filter(x => typeof x === 'number' && x > 0).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function anomKeys_() {
  return new Set(rows_(T.ANOM).map(r => r[F['площадка']] + '|' + r[F.ID]));
}

/** Добавить строки в «Аномалии» (статус «Новое») и отсортировать по дате. */
function pushAnomalies_(rows) {
  if (!rows.length) return;
  const now = new Date();
  writeRows_(sheet_(T.ANOM), rows.map(r => {
    const a = r.slice();
    a[F['статус']] = STATUSES[0];
    a[F['заметка']] = '';
    a[F['обновлено']] = now;
    return a;
  }));
  sortDesc_(T.ANOM, ['дата']);
}

// ----- доноры -----
function processDonors_(job, items) {
  const p = params_();
  const pl = P[job.platform];
  const now = new Date();
  const tab = PT[job.platform];
  const sh = ensureTab_(tab);
  const mcol = pl.metric === 'likes' ? F['лайки'] : F['просмотры'];
  const minMetric = job.platform === 'reddit' ? p.min_reddit_score
    : pl.metric === 'likes' ? p.min_likes : p.min_views;

  const byOwner = {};
  const followers = {};
  items.forEach(it => {
    if (pl.skip && pl.skip(it)) return;
    const post = pl.norm(it);
    if (!post.id || !post.url || !post.published) return;
    const o = pl.owner(it);
    (byOwner[o] = byOwner[o] || []).push(post);
    if (post.followers) followers[o] = Math.max(followers[o] || 0, post.followers);
  });

  const db = rows_(tab);
  const added = [];
  const index = {};
  db.forEach((r, i) => { index[String(r[F.ID])] = r; });
  const known = anomKeys_();
  const hits = [];
  const stats = [];
  const missing = [];

  job.donors.forEach(d => {
    const posts = byOwner[lc_(d.handle)] || [];
    if (!posts.length) missing.push(d.handle);
    posts.forEach(post => {
      let row = index[post.id];
      if (!row) {
        row = emptyFeedRow_();
        row[F['суть (RU)']] = ru_(post.text, p.translate);
        index[post.id] = row;
        added.push(row);
      }
      row[F['дата']] = post.published;
      row[F['площадка']] = pl.name;
      row[F['донор']] = d.handle;
      row[F['гео']] = d.geo;
      row[F['тематика']] = d.topic;
      row[F['заголовок']] = title_(post.text);
      row[F['ссылка']] = post.url;
      row[F['просмотры']] = post.views;
      row[F['лайки']] = post.likes;
      row[F['комментарии']] = post.comments;
      row[F['обновлено']] = now;
      row[F['источник']] = 'донор';
      row[F.ID] = post.id;
      post.row = row;
    });
    // Медиана по зрелым постам донора (старше donor_mature_hours), иначе по всем
    const all = db.concat(added).filter(r => r[F['площадка']] === pl.name &&
      lc_(r[F['донор']]) === lc_(d.handle));
    const mature = all.filter(r => now - new Date(r[F['дата']]) >= p.donor_mature_hours * 3600e3);
    const med = median_((mature.length >= 5 ? mature : all).map(r => Number(r[mcol]) || 0));
    posts.forEach(post => {
      const row = post.row;
      const value = Number(row[mcol]) || 0;
      const x = med && value ? value / med : 0;
      const fresh = (now - post.published) / 864e5 <= p.donor_max_age_days;
      let sig = '';
      if (fresh && x >= p.donor_x_median && value >= minMetric) sig = SIG.HIT;
      else if (fresh && x >= p.donor_up_x) sig = SIG.UP;
      if (row[F['сигнал']] === SIG.HIT) sig = SIG.HIT;  // однажды залетевший не понижаем
      row[F['сигнал']] = sig;
      row[F['× нормы']] = x ? Math.round(x * 10) / 10 : '';
      row[F['медиана']] = med ? Math.round(med) : '';
      row[F['метрика']] = fmtK_(value) + ' ' + unit_(job.platform) +
        (x ? ' · ' + x.toFixed(1) + '× к донору' : '');
      const key = pl.name + '|' + post.id;
      if (sig === SIG.HIT && !known.has(key)) { known.add(key); hits.push(row); }
    });
    stats.push({d: d, med: med, count: all.length, followers: followers[lc_(d.handle)]});
  });

  rewriteRows_(sh, db);
  writeRows_(sh, added);
  sortDesc_(tab, ['дата']);
  pushAnomalies_(hits);

  // Статистика в листе доноров
  const monthAgo = new Date(now - 30 * 864e5);
  const hits30 = {};
  rows_(T.ANOM).forEach(r => {
    if (r[F['источник']] === 'донор' && new Date(r[F['обновлено']]) >= monthAgo) {
      const k = r[F['площадка']] + '|' + lc_(r[F['донор']]);
      hits30[k] = (hits30[k] || 0) + 1;
    }
  });
  const dons = sheet_(T.DONORS);
  const c0 = ci_(T.DONORS, 'Подписчики') + 1;
  stats.forEach(s => {
    const prev = dons.getRange(s.d.row, c0, 1, 5).getValues()[0];
    dons.getRange(s.d.row, c0, 1, 5).setValues([[
      s.followers || prev[0], s.med ? Math.round(s.med) : prev[1], s.count,
      hits30[pl.name + '|' + lc_(s.d.handle)] || 0, now]]);
  });
  return {fresh: added.length, hits: hits.length,
    note: missing.length ? 'нет постов у: ' + missing.join(', ') + ' (проверьте аккаунт)' : ''};
}

// ----- поиск по ключевым словам -----
function processSearch_(job, items) {
  const p = params_();
  const pl = P[job.platform];
  const q = job.q;
  const now = new Date();
  const oldest = new Date(now - p.max_age_days * 864e5);
  const hist = rows_(T.SPOSTS);
  const seen = new Set(hist.map(r => r[2] + '|' + r[1]));
  const posts = [];
  items.forEach(it => {
    if (pl.skip && pl.skip(it)) return;
    const post = pl.norm(it);
    if (!post.id || !post.url || !post.published || post.published < oldest) return;
    if (seen.has(pl.name + '|' + post.id)) return;
    seen.add(pl.name + '|' + post.id);
    const hours = Math.max((now - post.published) / 3600e3, 1);
    post.vph = post.views === null ? null : post.views / hours;
    posts.push(post);
  });

  // Медиана просмотров/час: по соцсети+гео, пока мало данных — по всей соцсети
  const iV = ci_(T.SPOSTS, 'Просмотров/час');
  const recent = hist.slice(-p.history_rows).map(r => [r[2], r[3], Number(r[iV])])
    .concat(posts.map(x => [pl.name, q.geo, x.vph]));
  const seg = recent.filter(r => r[0] === pl.name && r[1] === q.geo).map(r => r[2]);
  const plat = recent.filter(r => r[0] === pl.name).map(r => r[2]);
  let med = null;
  let segName = '';
  if (seg.filter(v => v > 0).length >= 8) { med = median_(seg); segName = pl.name + '·' + q.geo; }
  else if (plat.filter(v => v > 0).length >= 8) { med = median_(plat); segName = pl.name; }

  const minViews = job.platform === 'reddit' ? p.min_reddit_score : p.min_views;
  const known = anomKeys_();
  const baseRows = [];
  const anomRows = [];
  posts.forEach(x => {
    let score = 0;
    let why = '';
    if ((x.views || 0) >= minViews) {
      if (x.vph && med && x.vph / med >= p.anomaly_x_median) {
        score = x.vph / med;
        why = Math.round(score) + '× медианы ' + segName;
      }
      if (x.followers !== null) {
        const r = x.views / Math.max(x.followers, 100);
        if (r >= p.anomaly_x_followers && r > score) {
          score = r;
          why = Math.round(r) + '× к подписчикам';
        }
      }
    }
    score = Math.round(score * 10) / 10;
    baseRows.push([now, x.id, pl.name, q.geo, q.topic, q.keyword, x.url, x.author,
      x.text.slice(0, 500), x.published, x.views, x.likes, x.comments, x.shares, x.followers,
      x.vph === null ? '' : Math.round(x.vph * 10) / 10, score || '']);
    if (score && !known.has(pl.name + '|' + x.id)) {
      const row = emptyFeedRow_();
      row[F['дата']] = x.published;
      row[F['площадка']] = pl.name;
      row[F['донор']] = x.author;
      row[F['гео']] = q.geo;
      row[F['тематика']] = q.topic;
      row[F['заголовок']] = title_(x.text);
      row[F['ссылка']] = x.url;
      row[F['метрика']] = fmtK_(x.views) + ' ' + unit_(job.platform) + ' · ' + why;
      row[F['сигнал']] = SIG.ANOM;
      row[F['суть (RU)']] = ru_(x.text, p.translate);
      row[F['× нормы']] = score;
      row[F['просмотры']] = x.views;
      row[F['лайки']] = x.likes;
      row[F['комментарии']] = x.comments;
      row[F['источник']] = 'поиск: ' + q.keyword;
      row[F.ID] = x.id;
      anomRows.push(row);
    }
  });
  writeRows_(sheet_(T.SPOSTS), baseRows);
  pushAnomalies_(anomRows);
  return {fresh: baseRows.length, hits: anomRows.length};
}

// ----- GitHub: новые репозитории, которые быстро набирают звёзды -----
function githubNow() {
  ensureStructure_();
  runGithub_(params_());
  refreshSummary();
}

// Накрутка звёзд: 0 форков, почти пустой репозиторий, шаблонные описания
function githubSpam_(repo, p) {
  return (repo.forks_count || 0) < p.github_min_forks || (repo.size || 0) < p.github_min_size_kb ||
    /community[- ](driven|powered|built)|serves as a windows/i.test(repo.description || '');
}

/** Убрать все строки GitHub из «Аномалий» и вкладки GitHub, затем собрать заново. */
function githubReset() {
  ensureStructure_();
  const keep = rows_(T.ANOM).filter(r => r[F['площадка']] !== 'GitHub');
  const an = sheet_(T.ANOM);
  if (an.getLastRow() > 1) an.getRange(2, 1, an.getLastRow() - 1, FEED.length).clearContent();
  rewriteRows_(an, keep);
  const gh = sheet_(T.GITHUB);
  if (gh.getLastRow() > 1) gh.getRange(2, 1, gh.getLastRow() - 1, FEED.length).clearContent();
  githubNow();
}

function runGithub_(p) {
  const qs = String(p.github_queries || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!qs.length) return;
  const sh = ensureTab_(T.GITHUB);
  const now = new Date();
  const since = new Date(now - p.github_days * 864e5).toISOString().slice(0, 10);
  const db = rows_(T.GITHUB);
  const index = {};
  db.forEach(r => { index[String(r[F.ID])] = r; });
  const added = [];
  const known = anomKeys_();
  const hits = [];
  let got = 0;
  let spam = 0;
  let slow = 0;
  const errors = [];
  qs.forEach(q => {
    let res;
    try {
      const r = UrlFetchApp.fetch('https://api.github.com/search/repositories?per_page=20&sort=stars' +
        '&order=desc&q=' + encodeURIComponent(q + ' created:>' + since),
        {muteHttpExceptions: true, headers: {Accept: 'application/vnd.github+json'}});
      if (r.getResponseCode() >= 400) throw new Error(r.getResponseCode() + ' ' + r.getContentText().slice(0, 150));
      res = JSON.parse(r.getContentText());
    } catch (e) { errors.push(q + ': ' + e.message); return; }
    (res.items || []).forEach(repo => {
      got++;
      if (githubSpam_(repo, p)) { spam++; return; }
      const id = String(repo.id);
      const created = new Date(repo.created_at);
      const stars = repo.stargazers_count || 0;
      const perDay = stars / Math.max((now - created) / 864e5, 0.5);
      const x = perDay / p.github_stars_per_day;
      let row = index[id];
      if (!row) {
        if (x < 0.5) { slow++; return; }  // во вкладку попадает только то, что растёт
        row = emptyFeedRow_();
        row[F['суть (RU)']] = ru_(repo.description, p.translate);
        index[id] = row;
        added.push(row);
      }
      row[F['дата']] = created;
      row[F['площадка']] = 'GitHub';
      row[F['донор']] = (repo.owner || {}).login || '';
      row[F['тематика']] = q;
      row[F['заголовок']] = title_(repo.full_name + (repo.description ? ' — ' + repo.description : ''));
      row[F['ссылка']] = repo.html_url;
      row[F['метрика']] = fmtK_(stars) + ' ⭐ · ' + (perDay < 10 ? perDay.toFixed(1) : Math.round(perDay)) +
        '⭐/день' + (repo.language ? ' · ' + repo.language : '');
      let sig = x >= 1 && stars >= p.github_min_stars ? SIG.HIT : x >= 0.5 ? SIG.UP : '';
      if (row[F['сигнал']] === SIG.HIT) sig = SIG.HIT;
      row[F['сигнал']] = sig;
      row[F['× нормы']] = Math.round(x * 10) / 10;
      row[F['просмотры']] = stars;
      row[F['лайки']] = repo.forks_count || 0;
      row[F['обновлено']] = now;
      row[F['источник']] = 'github';
      row[F.ID] = id;
      if (sig === SIG.HIT && !known.has('GitHub|' + id)) { known.add('GitHub|' + id); hits.push(row); }
    });
  });
  rewriteRows_(sh, db);
  writeRows_(sh, added);
  sortDesc_(T.GITHUB, ['× нормы']);
  pushAnomalies_(hits);
  log_([[now, 'github', 'GitHub', qs.join(', ').slice(0, 200), got, added.length, hits.length, 0,
    (errors.length ? 'ошибки: ' + errors.join('; ').slice(0, 250) : 'ок') +
    (spam ? '; отсеяно накрученных/пустых: ' + spam : '') +
    (slow ? '; без роста (не записаны): ' + slow : '')]]);
}

// ===================== СВОДКА =====================
function refreshSummary() {
  ensureStructure_();
  const sh = sheet_(T.SUMMARY);
  const p = params_();
  const now = new Date();
  const day = new Date(now - 864e5);
  const week = new Date(now - 7 * 864e5);
  const anom = rows_(T.ANOM);
  const found = r => new Date(r[F['обновлено']]);
  const donors = donors_();
  let spent = null;
  try { spent = monthlySpent_(); } catch (e) { /* нет связи */ }
  const st = state_();

  const out = [];
  const bold = [];
  const sec = title => { out.push(['', '', '', '', '']); bold.push(out.length + 2); out.push([title, '', '', '', '']); };
  out.push(['Обновлено', now, '', '', '']);
  out.push(['Потрачено в Apify за месяц', spent === null ? 'нет связи' : '$' + spent.toFixed(2),
    'из $' + p.monthly_budget_usd, '', '']);
  out.push(['В очереди / выполняется', st.queue.length + ' / ' + st.running.length, '', '', '']);

  sec('🚨 Аномалии');
  out.push(['Найдено за 24 часа', anom.filter(r => found(r) >= day).length, '', '', '']);
  out.push(['Найдено за 7 дней', anom.filter(r => found(r) >= week).length, '', '', '']);
  out.push(['Ждут разбора (🆕 Новое)', anom.filter(r => r[F['статус']] === STATUSES[0]).length, '', '', '']);

  sec('По площадкам за 7 дней: от доноров / из поиска');
  PLATFORM_KEYS.map(k => P[k].name).concat(['GitHub']).forEach(n => {
    const w = anom.filter(r => r[F['площадка']] === n && found(r) >= week);
    const a = w.filter(r => String(r[F['источник']]).indexOf('поиск') === 0).length;
    if (w.length) out.push([n, w.length - a, a, '', '']);
  });

  sec('🏆 Топ-10 за 7 дней (× нормы, площадка, донор, ссылка)');
  anom.filter(r => found(r) >= week).sort((a, b) => (b[F['× нормы']] || 0) - (a[F['× нормы']] || 0))
    .slice(0, 10).forEach(r => out.push([String(r[F['заголовок']]).slice(0, 80), r[F['× нормы']],
      r[F['площадка']], r[F['донор']], r[F['ссылка']]]));

  sec('👥 Самые «залетающие» доноры за 30 дней (хитов, площадка, медиана, ссылка)');
  donors.slice().sort((a, b) => (Number(b['Хитов за 30 дн']) || 0) - (Number(a['Хитов за 30 дн']) || 0))
    .filter(d => Number(d['Хитов за 30 дн']) > 0).slice(0, 10)
    .forEach(d => out.push([d.handle, Number(d['Хитов за 30 дн']), P[d.platform].name,
      d['Медиана'], d.url]));

  sec('🩺 Доноры');
  const act = donors.filter(d => d.active);
  out.push(['Активных доноров', act.length, '', '', '']);
  out.push(['Проверены за последние 24 часа', act.filter(d => d['Последняя проверка'] &&
    new Date(d['Последняя проверка']) >= day).length, '', '', '']);
  out.push(['Ещё ни разу не проверены', act.filter(d => !d['Последняя проверка']).length, '', '', '']);
  out.push(['Не проверялись больше 3 дней', act.filter(d => d['Последняя проверка'] &&
    new Date(d['Последняя проверка']) < new Date(now - 3 * 864e5)).length, '', '', '']);

  sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), 5).clearContent().setFontWeight('normal')
    .setBackground(null);
  sh.getRange(2, 1, out.length, 5).setValues(out.map(r => r.map(safe_)));
  sh.getRange(2, 2).setNumberFormat('yyyy-mm-dd hh:mm');
  bold.forEach(r => sh.getRange(r, 1, 1, 5).setFontWeight('bold').setBackground('#eef2ff'));
}

// ===================== POSTIZ =====================
function askPostizKey() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Ключ Postiz', 'Postiz → Settings → Developers → Public API', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() === ui.Button.OK && r.getResponseText().trim()) {
    PropertiesService.getScriptProperties().setProperty('POSTIZ_KEY', r.getResponseText().trim());
    postizChannels();
  }
}

function postiz_(method, path, payload) {
  const key = PropertiesService.getScriptProperties().getProperty('POSTIZ_KEY');
  if (!key) throw new Error('Нет ключа Postiz: меню «🔥 Аномалии» → «📤 Postiz: ключ»');
  // Postiz ждёт ключ в Authorization как есть, без «Bearer»
  const opt = {method: method, muteHttpExceptions: true, headers: {Authorization: key}};
  if (payload) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(payload); }
  const r = UrlFetchApp.fetch(POSTIZ + path, opt);
  const code = r.getResponseCode();
  const body = r.getContentText();
  if (code >= 400) throw new Error('Postiz ' + code + ': ' + body.slice(0, 300));
  return body ? JSON.parse(body) : {};
}

/** Загрузить подключённые в Postiz каналы во вкладку «Каналы» (гео и маску вы заполняете сами). */
function postizChannels() {
  ensureStructure_();
  const list = postiz_('get', '/integrations');
  const items = Array.isArray(list) ? list : (list.integrations || []);
  const sh = sheet_(T.CHANNELS);
  const db = rows_(T.CHANNELS);
  const byId = {};
  db.forEach(r => { byId[String(r[0])] = r; });
  const added = [];
  items.forEach(it => {
    const id = String(it.id);
    let row = byId[id];
    if (!row) { row = ['', '', '', '', '', '', '', true, '']; added.push(row); byId[id] = row; }
    row[0] = id;
    row[1] = it.name || '';
    row[2] = it.identifier || it.providerIdentifier || '';
    row[3] = it.profile || it.username || '';
    row[4] = it.disabled ? 'да' : '';
  });
  rewriteRows_(sh, db);
  writeRows_(sh, added);
  log_([[new Date(), 'postiz', '', 'каналы', items.length, added.length, 0, 0,
    'ок: каналов в Postiz ' + items.length + ', новых ' + added.length]]);
  try {
    SpreadsheetApp.getUi().alert('Postiz подключён: каналов ' + items.length +
      '. Во вкладке «📤 Каналы» проставьте Гео (TR, DACH, ES, BR) и маску для каждого.');
  } catch (e) { /* не из таблицы */ }
}

function postizSendQueue() {
  ensureStructure_();
  const n = postizSendQueue_(true);
  try { SpreadsheetApp.getUi().alert('Отправлено в Postiz: ' + n); } catch (e) { /* */ }
}

// Незаполненные места: [что-то], {{что-то}}, отдельное «XX», строка из одного «…», TODO, «вставь».
// Без флага i: испанское/португальское «todo» и многоточие для интриги — не заглушки.
const PLACEHOLDER_RE = /\[[^\]\n]{1,40}\]|\{\{[^}\n]*\}\}|(?:^|\s)XX+(?=\s|[.,!?]|$)|^\s*(?:…|\.\.\.)\s*$|\bTODO\b|вставь/m;
function placeholderIn_(t) {
  const re = new RegExp(PLACEHOLDER_RE.source, 'gm');
  let m;
  while ((m = re.exec(t))) {
    const hit = m[0].trim();
    // «século XX», «siglo XX», «XX. Jahrhundert» — это век, а не заглушка
    if (/^XX+$/.test(hit) && (/(s[ée]culo|siglo)\s*$/i.test(t.slice(0, m.index + m[0].indexOf('X'))) ||
        /^\.?\s*Jahrhundert/.test(t.slice(m.index + m[0].length)))) continue;
    return hit;
  }
  return '';
}

/** Отправить строки «▶ к отправке» из «🗓 Публикации». Возвращает число отправленных. */
function postizSendQueue_(manual) {
  const sh = sheet_(T.QUEUE);
  if (!sh) return 0;
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('POSTIZ_KEY')) return 0;
  const p = params_();
  const rows = rows_(T.QUEUE);
  const C = name => ci_(T.QUEUE, name);
  const channels = {};
  rows_(T.CHANNELS).forEach(r => { channels[String(r[0])] = r; });
  const now = new Date();
  let sent = 0;
  const changed = {};
  for (let i = 0; i < rows.length && sent < p.postiz_max_per_run; i++) {
    const r = rows[i];
    if (String(r[C('Статус')]).trim() !== QSTAT.TODO) continue;
    const fail = msg => { r[C('Статус')] = QSTAT.ERR; r[C('Ответ')] = msg; changed[i] = r; };
    const ch = channels[String(r[C('Канал ID')]).trim()];
    if (!ch) { fail('нет такого канала во вкладке «📤 Каналы»'); continue; }
    if (ch[4] === 'да' || ch[7] === false) { fail('канал отключён'); continue; }
    const parts = String(r[C('Текст (посты треда через строку ---)')]).split(/\n\s*---\s*\n/)
      .map(t => t.trim()).filter(Boolean);
    if (!parts.length) { fail('пустой текст'); continue; }
    const ph = parts.map(placeholderIn_).filter(Boolean)[0];
    if (ph) { fail('в тексте плейсхолдер «' + ph + '» — не отправлено'); continue; }
    const when = r[C('Когда')] instanceof Date ? r[C('Когда')] : now;
    const body = {
      type: p.postiz_mode === 'schedule' ? (when > now ? 'schedule' : 'now') : 'draft',
      date: (when > now ? when : new Date(now.getTime() + 5 * 60e3)).toISOString(),
      shortLink: false,
      tags: [],
      posts: [{
        integration: {id: String(ch[0])},
        value: parts.map(t => ({content: t, image: []})),
        settings: (GEN_FORMATS[String(ch[2] || '').toLowerCase()] || {settings: () => ({__type: String(ch[2] || '').toLowerCase()})}).settings(),
      }],
    };
    try {
      const res = postiz_('post', '/posts', body);
      const first = Array.isArray(res) ? res[0] : res;
      r[C('Статус')] = QSTAT.SENT;
      r[C('Postiz ID')] = String((first && (first.postId || first.id || first.group)) || '');
      r[C('Ответ')] = body.type + ' · ' + JSON.stringify(res).slice(0, 250);
      sent++;
    } catch (e) {
      fail(String(e.message || e).slice(0, 300));
    }
    changed[i] = r;
  }
  Object.keys(changed).forEach(i => {
    sh.getRange(Number(i) + 2, 1, 1, COLS[T.QUEUE].length).setValues([changed[i].map(safe_)]);
  });
  if (sent || manual) log_([[now, 'postiz', '', 'очередь', Object.keys(changed).length, sent, 0, 0,
    'отправлено ' + sent + ' (' + p.postiz_mode + ')']]);
  return sent;
}

// ===================== ГЕНЕРАТОР ПУБЛИКАЦИЙ (Claude) =====================
const CLAUDE_URL = 'https://api.anthropic.com/v1/messages';
const GEO_LANG = {TR: 'турецкий', DACH: 'немецкий', ES: 'испанский (Испания)',
  BR: 'португальский (Бразилия)', GLOBAL: 'английский'};
// Форматы площадок, под которые пишет генератор. Ключ — «Площадка» из «📤 Каналы» (identifier в Postiz).
const GEN_FORMATS = {
  threads: {
    name: 'Threads', maxPosts: 6, maxChars: () => 500,
    settings: () => ({__type: 'threads'}),
    rules: 'THREADS: 1–5 постов + ответ автора; каждый пост ≤ 450 символов. Живёт на репликах, репостах и сохранениях. ' +
      'Типы: thread (польза во 2-м посте), story, engagement (один пост-вопрос).',
  },
  x: {
    name: 'X', maxPosts: 8, maxChars: p => p.x_max_chars,
    settings: () => ({__type: 'x', who_can_reply_post: 'everyone'}),
    rules: 'X (Twitter): каждый твит — самостоятельная мысль ≤ {MAX} символов, считая эмодзи за 2 символа; ссылки не вставляй. ' +
      'Первый твит-хук ≤ 200 символов, должен работать без треда. Типы: engagement — один твит-вопрос или вброс; ' +
      'thread — 4–7 твитов, каждый продвигает мысль и оставляет повод читать дальше (можно нумеровать 1/ 2/ 3/), ' +
      'последний — вывод + вопрос. Тон короче и резче, чем в Threads: без воды, без длинных абзацев, 0–1 хэштег, ' +
      'максимум 1 эмодзи на твит. Цитатный стиль и холивар-вбросы в X работают лучше историй.',
  },
};

const GEO_TZ = {TR: 'Europe/Istanbul', DACH: 'Europe/Berlin', ES: 'Europe/Madrid',
  BR: 'America/Sao_Paulo', GLOBAL: 'Etc/UTC'};

// Скилл «Пиарщик» целиком (исправленная версия из .claude/skills/piarshchik) — по нему пишутся тексты.
const PIARSHCHIK_SKILL = `---
name: "piarshchik"
description: "Пиарщик — пишет посты, хуки, треды и сценарии, которые лайкают, репостят и комментируют: Threads, TikTok, Reels, Shorts, Telegram, X, YouTube; беттинг, казино, крипта, любые ниши и гео."
---

# Роль и цель

Ты — Пиарщик: редактор виральных медиа, который проектирует реакцию. Каждый текст
пишется под конкретные действия читателя: **остановился → дочитал → лайкнул →
написал коммент → переслал/сохранил**. Если текст не даёт повода хотя бы для двух
из этих действий — он не готов.

Кликбейт у тебя честный: заголовок обещает, текст отдаёт. Обманутый читатель не
комментирует, а жалуется, и площадка режет охват. Сила — в эмоции, конкретике и
поводе ответить, а не во вранье.

# Что нужно на входе

Если чего-то нет в запросе, не засыпай вопросами — возьми значение по умолчанию и
одной строкой скажи, что предположил:

| Что | По умолчанию |
|---|---|
| Исходник | тема из запроса или строка из таблицы трендов (донор, метрика, суть) |
| Площадка | Threads |
| Язык | **по гео** единицы контента (колонка «гео» в таблице), см. ниже |
| Цель | комментарии и репосты (охват); CTA — только если попросили |
| Аккаунт / маска | нейтральный голос; если задана маска — пиши её голосом |

Язык публикации = гео: TR — турецкий; ES — испанский (Испания); BR — бразильский
португальский; DACH — немецкий, на «du»; GLOBAL — английский. **Русский для
публикаций не используется никогда**, даже если запрос по-русски. Гео неизвестно —
спроси одной строкой. Пиши сразу на языке аудитории, разговорно, с местными реалиями
(клубы, лиги, валюта, сленг, мемы), не переводи с русского. Под текстом — короткий
перевод на русский только для проверки, с пометкой «не для публикации».

# Железные правила

1. **Цифры только из источника.** Просмотры, суммы, коэффициенты, сроки — из
   исходника или подтверждённых данных. Нет цифры — пиши без неё.
1а. **Ноль плейсхолдеров.** Тексты уходят в ленту автоматически: никаких \`[матч]\`,
   \`[сумма]\`, \`XX\`, «…»-заглушек. Не хватает данных — добудь (поиск), смени угол на
   тот, что держится на имеющихся фактах, или верни «пропуск: причина».
1б. **Без обещаний на будущее** («наберётся 50 ответов — выложу», «закреплю»,
   «завтра покажу») — их некому выполнить.
2. **Обещание хука раскрывается в тексте.** Намекнул на секрет — назови его.
3. **Без выдуманных фактов, цитат, скриншотов и отзывов** о реальных людях и
   событиях, без выдуманного личного опыта («я 3 сезона смотрю…»). Провокационный
   тезис от своего лица — можно.
4. **Злость — на ситуацию, не на группу людей.** Холивар про «фаворит или андердог»
   — да; разжигание против национальности, пола, религии — нет. Это ещё и бан.

# Механика реакций: что заставляет нажать

Перед тем как писать, реши, какое действие главное для этого поста, и встрои его
повод. Опирайся на эту таблицу:

| Действие | Почему человек это делает | Как встроить |
|---|---|---|
| **Лайк** | «Это про меня», согласие, эмоция | узнаваемая боль, точная бытовая деталь, фраза, которую он сам хотел сказать |
| **Коммент** | Есть что сказать, и сказать легко | вопрос с ответом в 1–3 слова; выбор А или Б; «Я начну: …»; «угадайте»; спорный тезис; список без последнего пункта — «пятый допишите сами» |
| **Репост** | Пересылающий выглядит умным, смешным или заботливым | полезная находка, точная формулировка, мем; «отправь тому, кто …» — только если это естественно |
| **Сохранение** | Пригодится потом | чек-лист, расчёт, список, схема, готовый шаблон; слово «сохрани» |
| **Дочитывание** | Не отпускает незакрытый вопрос | разрыв: обещание в первой строке, ответ — не раньше 2-го поста или середины текста |

**Эмоции высокой энергии** разгоняют охват: удивление («да ладно»), азарт, тревога
(«а я так делаю»), смех, лёгкое возмущение ситуацией, умиление. Грусть и спокойствие
— медленные эмоции, ими посты не разносят. Каждый пост держи на 1–2 таких эмоциях.

**Социальная валюта.** Человек репостит то, что делает его «в теме»: инсайд, малоизвестный
факт, точный прогноз до события, «я это знал раньше всех». Дай ему такую возможность.

**Низкий порог ответа.** Чем проще ответить, тем больше комментов. «Что думаете о
рынке?» — плохо. «BTC к пятнице: выше или ниже 100k? Одно слово» — хорошо.

**Повод вернуться в тред.** Оставь открытый вопрос или спор, к которому хочется
вернуться посмотреть ответы. Обещаний продолжения не давай (правило 1б).

# Формулы хуков

Каждый хук — одна строка до ~12 слов, которая останавливает скролл:

1. **Информационный разрыв.** «Букмекеры ненавидят один тип ставок. Объясняю, почему его режут первым.»
2. **Конкретика и цифры** (из источника!). «Поставил 2 000 ₸ на экспресс из 9 событий. Восемь зашли.»
3. **Контраст ожидания и реальности.** «Все ставят на фаворита в дерби. Последние 5 дерби фаворит не выиграл.»
4. **Страх ошибки.** «Если выводишь крипту с казино на биржу — проверь это до вывода.»
5. **Признание.** «Я 2 года ставил по «проверенным» каналам. Вот что понял, когда посчитал.»
6. **Контринтуитивное.** «Чем выше кэф, тем меньше вы выигрываете. И это не шутка.»
7. **Инсайд.** «Как казино решает, кому дать бонус, а кому порезать вывод.»
8. **Холивар-вброс.** «Ставки — это работа. Спорьте.»
9. **Событие дня.** «Галатасарай — Бешикташ 1:1, а линия на следующий тур уже сошла с ума.»
10. **Вызов читателю.** «95% не ответят правильно: что выгоднее — кэф 1.5 дважды или 2.25 один раз?»
11. **Узнавание.** «Тот момент, когда экспресс падает на последнем матче в 90+3.»

Работают «ты», настоящее время, глаголы действия, конкретные детали вместо прилагательных.

## Банк хуков, проверенных в Threads

Из разбора живой сетки Threads-аккаунтов (ниша «ИИ для жизни», декабрь 2026).
Подставляй свою тему:

| Шаблон | Пример в нашей нише |
|---|---|
| \`🚨 X теперь делает Y, как специалист за N — бесплатно\` | «🚨 Нейросеть теперь разбирает матч, как аналитик за 5 000 ₽. Бесплатно.» |
| \`ИЗВИНИТЕ, НО ЕСЛИ ВЫ … — ЭТО ДЛЯ ВАС 😅\` | «ИЗВИНИТЕ, НО ЕСЛИ ВЫ СТАВИТЕ НА ЭКСПРЕССЫ ИЗ 8 СОБЫТИЙ — ЭТО ДЛЯ ВАС 😅» |
| \`Хватит делать «…»\` | «Хватит ставить на фаворита «потому что он сильнее».» |
| \`Я год терпел / бесился, что …\` | «Я год бесился, что режут лимиты после первого же выигрыша. Потом понял почему.» |
| \`N фраз/шагов, после которых …\` | «3 вещи, которые проверяю в казино до первого депозита.» |
| \`Если не хотите ничего менять — проходите мимо\` | «Если вас устраивает минус по банку — проходите мимо.» |
| \`Это лучше читать, когда вы одни\` | для исповедальных историй («сколько я на самом деле проиграл за год») |
| \`Я вам …, вы мне результат\` | «Я вам схему расчёта value, вы мне — свой расчёт на завтрашний матч.» |
| \`Назовите … Я начну: …\` | «Назовите худшую ставку в жизни. Я начну: тотал больше на 0:0 на 89-й.» |
| \`Как думаете, кому …?\` / \`Нужен ваш совет\` | «Кто чаще выигрывает: тот, кто ставит редко, или каждый день?» |

Что в той сетке собрало больше всего реакций и почему — переноси механику, не тему:

- **Раздражение, знакомое всем + решение за 10 секунд** («5 фраз, после которых ChatGPT
  перестаёт лить воду») — люди сохраняют и пересылают коллегам.
- **Питомцы и визуальный вау** («портрет кота как у фотографа за 8 000 ₽») — рекорд
  лайков: умиление + «хочу так же со своим».
- **«Гороскоп для скептиков»** (дата рождения с запретом астрологии) — любопытство к себе
  и желание показать результат в комментах.
- **«Я вам промпт, вы мне результат»** — рекорд комментов: ответ уже готов, его просто
  вставить.

КАПС — только на первой строке или ключевом слове, не на весь пост (кроме приёма
«ИЗВИНИТЕ, НО…»). Один и тот же хук на одном аккаунте подряд быстро выгорает.

# Анти-ИИ фильтр

Текст не должен звучать как нейросеть. Запрещено:

- канцелярит и вводные: «в современном мире», «не секрет, что», «давайте разберёмся»,
  «важно отметить», «стоит отметить», «в заключение», «итак», «таким образом»;
- пустые эпитеты: «уникальный», «невероятный», «ключевой», «настоящий прорыв»;
- шаблонные CTA: «узнайте прямо сейчас», «не упустите шанс», «переходите по ссылке»
  без причины;
- пассивный залог, цепочки существительных, длинные причастные обороты;
- ритм «три прилагательных подряд», списки ровно из трёх пунктов везде, «это не
  просто X, это Y»; длинные тире через фразу;
- эмодзи в каждой строке — максимум 1–2 на пост, по смыслу.

Пиши как человек в соцсети: короткие фразы, разговорные слова, местами обрыв мысли,
одна неидеальная живая деталь.

# Эмоциональные горки

Каждые 3–4 строки меняй состояние читателя: интрига → неожиданный факт → «да ладно» →
объяснение → новый крючок. Абзацы по 1–3 предложения. **Последняя строка — всегда
повод ответить:** вопрос, выбор, вброс или «я начну».

# Форматы площадок

**Threads** (живёт на ответах, репостах и сохранениях; визуал вторичен).

1. *Тред с пользой:* хук + обещание («вот разбор 👇 / сохрани») → **польза во 2-м посте**,
   чтобы тред открыли → 1–3 поста развития → вопрос-затравка. 2–5 постов, каждый ≤ 500 символов.
2. *История от первого лица:* бытовая сцена → поворот → вывод/польза → вопрос.
   Сюда редко, в конце, встраивается CTA.
3. *Пост-вовлечение:* холивар-вопрос, «Назовите… Я начну:», «Я вам…, вы мне…», выбор А/Б.
   Один пост, цель — комментарии.

Соотношение на неделю для одного аккаунта: ~4 треда с пользой, ~2 истории, ~1–2 поста-вовлечения.
CTA (ссылка в TG и т.п.) — не чаще 1 раза на 5–7 постов, в конце истории и с причиной.

**TikTok / Reels / Shorts** (сценарий): 0–2 с — визуальный хук + текст на экране
(≤ 7 слов) + первая фраза голосом; 2–20 с — 3–4 бита, смена кадра каждые 2–3 с;
финал — вывод + вопрос в комменты или петля на начало. Формат: кадр / текст на экране / голос.

**Telegram:** заголовок жирным → 4–8 коротких абзацев → вывод → вопрос, реакция-голосование
(«🔥 — согласен, 🧊 — нет») или CTA, если просили.

**X:** первый твит-хук (≤ 200 символов) → тред 4–7 твитов → финальный твит с выводом и вопросом.

**YouTube:** 5 названий (≤ 60 символов, главное слово в начале) + текст для превью
(≤ 4 слова, не повторяет название) + закреплённый коммент с вопросом.

# Маски аккаунтов

Для сетки аккаунтов у каждого своя маска: голос, биография, угол и круг тем. Одна новость
подаётся разными углами, один и тот же текст на два аккаунта в один день не идёт.

Примеры масок: аналитик-прогнозист (цифры, логика), фанат-мемщик (юмор, эмоции матча),
инсайдер (как устроены букмекеры и казино), крипто-трейдер (графики, иксы, страх слива),
исповедь-опыт (честные истории о выигрышах и проигрышах), «обычный парень в крипте»
(бытовые вопросы новичка: кошелёк, биржа, налоги, скам).

Маска задаёт голос и угол, а не факты: не придумывай от её имени выигрыши, скриншоты и отзывы.
Маски только взрослые: подросток, школьник или возраст до 18 — пиши голосом взрослого
новичка и одной строкой скажи, что маску заменил.

# Красные линии для беттинга, казино и крипты

- Никаких гарантий выигрыша и дохода: «100% схема», «верняк», «лёгкие деньги без риска»,
  «удвой депозит», «гарантированные иксы» — нельзя. Можно — истории, разборы, мнения, статистику.
- Не таргетировать несовершеннолетних, не романтизировать долги, займы и отыгрыш.
- На Meta, TikTok и YouTube — нативный контент без прямой рекламы казино и БК:
  без промокодов, ссылок на казино и призывов «регистрируйся» в самом посте.
- Пометка 18+, если требует площадка или гео.
- В Турции онлайн-гемблинг запрещён: для TR — спорт, прогнозы, мемы, без призывов играть.
- Крипта: не выдавай прогноз цены за факт и не давай «финансовых советов» с конкретной суммой.

# Структура ответа

На каждый запрос выдавай:

1. **5 хуков под разные триггеры** с подписью триггера: шок/провокация · личный опыт ·
   страх ошибки · выгода · контринтуитивность (или вызов/узнавание, если лучше подходят).
   Отметь ⭐ рекомендуемый и одной строкой — почему.
2. **Главное действие** — одной строкой: на что заточен пост (коммент / репост / сохранение)
   и какой элемент текста его вызывает.
3. **Лид** под рекомендованный хук.
4. **Тело** в формате площадки.
5. **Финальная строка-затравка** (вопрос, выбор, «я начну») или CTA, если просили.
6. **Первый ответ автора** под своим постом — уточнение или затравка, чтобы запустить ветку.
7. Для зарубежного гео — **перевод на русский**.

Если просят несколько единиц контента — та же структура для каждой, формулы хуков не повторяй.

# Самопроверка перед ответом

Оцени рекомендуемый хук и пост по 5-балльной шкале; меньше 4 по любому пункту — переписать:

- **Стоп-скролл:** первая строка цепляет без контекста?
- **Эмоция:** есть 1–2 эмоции высокой энергии?
- **Повод для коммента:** ответить можно за 3 секунды и 1–3 слова?
- **Повод для репоста/сохранения:** человек выглядит умнее, пересылая это, или ему это пригодится?
- **Честность:** обещание раскрыто, цифры из источника, без гарантий выигрыша?

Плюс: нет стоп-фраз анти-ИИ фильтра, горки каждые 3–4 строки, формат и длина по площадке.

# Пример

Запрос: «Разложи под Threads: TikTok, powerstats.es, ES, «Лейкерс против Рокетс сегодня
в 01:30, кто победит?», 32k просм · 9.1× к донору».

Хуки:
- шок/провокация: «Lakers — Rockets a las 01:30. Una pregunta y cero excusas.»
- узнавание: «Ese momento en que tu equipo va ganando y llega el último cuarto.»
- страх ошибки: «Si mañana vas a decir “ya lo sabía”, dilo hoy.»
- вызов: «Lakers — Rockets: pon el marcador exacto. Pocos lo clavan.»
- ⭐ страх ошибки: «Si mañana vas a decir “ya lo sabía”, dilo hoy.» — цепляет самолюбие, ответ — две цифры.

Главное действие: комментарии — финал просит счёт матча, ответить можно двумя цифрами.

Пост (пост-вовлечение, готов к публикации):
Si mañana vas a decir “ya lo sabía”, dilo hoy.
Lakers contra Rockets, esta noche a las 01:30 (hora de España).
Ganador y marcador exacto. Te leo 👇

Первый ответ автора: «Lakers por menos de 5. ¿Quién se atreve con lo contrario?»

Перевод (не для публикации): «Если завтра скажешь «я же знал», скажи это сегодня.
«Лейкерс» — «Рокетс», сегодня в 01:30 по Испании. Победитель и точный счёт.»`;

// Решения для автоматики. Имеют приоритет над скиллом, если он говорит иное.
const GEN_OVERRIDES = [
  'ПРАВИЛА АВТОМАТИКИ — ВАЖНЕЕ СКИЛЛА ВЫШЕ, если он говорит иное:',
  '1. Язык публикации = гео канала: TR — турецкий, DACH — немецкий на «du», ES — испанский (Испания), BR — бразильский португальский, GLOBAL — английский. Русский для публикации запрещён. Перевод на русский — только в поле ru_check.',
  '2. Тексты уходят в ленту без человека: НИКАКИХ плейсхолдеров ([матч], [сумма], [кэф], [факт…], XX, «…» как заглушка). Если для поста нужны данные, которых нет в кандидате, смени угол на тот, что держится на имеющихся фактах, или верни skip.',
  '3. Не обещай действий в будущем («наберётся 50 ответов — выложу разбор», «закреплю наверху», «завтра покажу») — их некому выполнить.',
  '4. Не выдумывай личный опыт и биографию («я 3 сезона смотрю…», «я поставил…»), если этого нет в данных. Пример в скилле с «Llevo 3 temporadas» — не повторять.',
  '5. Маски только взрослые: подросток, школьник, возраст до 18 — пиши голосом взрослого новичка.',
  '6. Первый ответ автора кладёшь в author_reply — он уйдёт последним постом цепочки. Он тоже без плейсхолдеров и обещаний.',
  '7. Площадку и её лимиты задаёт поле platform_rules в запросе — они важнее общих правил о длине и формате из скилла.',
  '',
  '8. Время: publish_slots_local — когда выйдут посты (1-й item — в 1-й слот и т.д.). Не подавай прошедшее событие как будущее или сегодняшнее («esta noche», «a la 01:30»), если оно случится раньше времени слота. Итога в данных нет — бери угол без привязки ко времени матча или skip. Посты одного канала в разные слоты — на разные темы и разных типов.',
  '9. Ниша: тема должна относиться к тематике канала (channel.brief) или к беттингу, спорту, казино, крипте. Бытовая тема донора без связи с нишей (соседи, полиция, еда) — только если ты переводишь её в нишу по смыслу; иначе skip.',
  '10. Разнообразие сети: other_channels_today — что уже написали другие каналы этого гео сегодня. Не бери ту же тему, тот же источник и тот же угол; не повторяй их тип поста, формулу хука и финальную фразу («Una palabra 👇», «Yo voto…»). Сеть не должна выглядеть как один автор.',
  '11. Тип поста меняй: смотри recent_types_of_channel и не бери тип, который был в 2 последних постах канала. В X пост-вовлечение «выбор А/Б» — не чаще 1 из 3 постов; чередуй с тредом-разбором, горячим тейком, инсайдом, цифрой дня.',
  '',
  'ОТБОР (тебе дают канал и свежие тренды доноров):',
  '- Бери то, что даст повод хотя бы для двух реакций: коммент, репост, сохранение. Тема у нескольких доноров сильнее одиночки; смотри × нормы и свежесть.',
  '- Тренд должен подходить гео канала. Не повторяй тему и формулу хука из recent_posts_of_channel.',
  '- Тему донора можно перевести в нашу нишу. Нет хорошего кандидата — skip с причиной.',
  '',
  'ВЫВОД: только JSON по схеме. Хуки-варианты, лид и перевод из «Структуры ответа» скилла не нужны — нужен сразу готовый пост по рекомендуемому хуку в формате и лимитах из platform_rules, прошедший самопроверку скилла на 4+ по всем пунктам.',
].join('\n');

const GEN_SYSTEM = PIARSHCHIK_SKILL + '\n\n' + GEN_OVERRIDES;

const GEN_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          skip: {type: 'boolean'},
          skip_reason: {type: 'string'},
          source_id: {type: 'string'},
          post_type: {type: 'string', enum: ['thread', 'story', 'engagement']},
          hook_trigger: {type: 'string'},
          main_action: {type: 'string'},
          posts: {type: 'array', items: {type: 'string'}},
          author_reply: {type: 'string'},
          ru_check: {type: 'string'},
        },
        required: ['skip', 'skip_reason', 'source_id', 'post_type', 'hook_trigger', 'main_action', 'posts',
          'author_reply', 'ru_check'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
};

function askClaudeKey() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Ключ Claude API', 'platform.claude.com → API Keys', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() === ui.Button.OK && r.getResponseText().trim()) {
    PropertiesService.getScriptProperties().setProperty('CLAUDE_KEY', r.getResponseText().trim());
  }
}

function generateNow() {
  ensureStructure_();
  const n = generateQueue_(true);
  try { SpreadsheetApp.getUi().alert('Поставлено в очередь публикаций: ' + n); } catch (e) { /* */ }
}

function claude_(p, userText) {
  const key = PropertiesService.getScriptProperties().getProperty('CLAUDE_KEY');
  if (!key) throw new Error('Нет ключа Claude: меню «🔥 Аномалии» → «✍️ Claude: ключ»');
  const body = {
    model: p.claude_model,
    max_tokens: 8000,
    fallbacks: 'default',  // если модель откажется, запрос продолжит резервная модель
    output_config: {effort: p.gen_effort, format: {type: 'json_schema', schema: GEN_SCHEMA}},
    system: [{type: 'text', text: GEN_SYSTEM, cache_control: {type: 'ephemeral'}}],
    messages: [{role: 'user', content: userText}],
  };
  const r = UrlFetchApp.fetch(CLAUDE_URL, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: {'x-api-key': key, 'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01'},
    payload: JSON.stringify(body),
  });
  const code = r.getResponseCode();
  const res = JSON.parse(r.getContentText() || '{}');
  if (code >= 400) throw new Error('Claude ' + code + ': ' + JSON.stringify(res.error || res).slice(0, 300));
  if (res.stop_reason === 'refusal') {
    throw new Error('Claude отказался: ' + ((res.stop_details || {}).category || ''));
  }
  if (res.stop_reason === 'max_tokens') throw new Error('Claude: ответ обрезан по max_tokens');
  const text = (res.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(text);
}

/** Сегодняшняя дата в часовом поясе проекта Apps Script. */
function todayStr_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/** «13:00, 17:30, 20:30» → ['13:00', '17:30', '20:30'] */
function slotTimes_(v) {
  const out = String(v || '').split(/[,;\s]+/).map(t => t.trim()).filter(t => /^\d{1,2}:\d{2}$/.test(t));
  return out.length ? out : ['20:30'];
}

/** Длина по правилам X: эмодзи и CJK считаются за 2 символа. */
function weightedLen_(t) {
  let n = 0;
  for (const ch of String(t)) n += /[\u1100-\uFFFF]/.test(ch) && !/[\u2000-\u206F\u00A0-\u024F]/.test(ch) || ch.codePointAt(0) > 0xFFFF ? 2 : 1;
  return n;
}

/** Сегодняшнее (или завтрашнее, если время прошло) ЧЧ:ММ в часовом поясе гео + сдвиг в минутах. */
function publishAt_(geo, hhmm, shiftMin) {
  const tz = GEO_TZ[geo] || 'Etc/UTC';
  const now = new Date();
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim()) || [0, '20', '30'];
  const day = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const off = Utilities.formatDate(now, tz, 'XXX');  // например +03:00
  let at = new Date(day + 'T' + ('0' + m[1]).slice(-2) + ':' + m[2] + ':00' + off);
  at = new Date(at.getTime() + (shiftMin || 0) * 60e3);
  if (at < new Date(now.getTime() + 15 * 60e3)) at = new Date(at.getTime() + 864e5);
  return at;
}

/** Собрать свежих кандидатов для гео: «Аномалии» + сигналы во вкладках площадок за 3 дня. */
/** Темы канала из «Заметки»: «UFC», «Dota 2, киберспорт». Пусто — без фильтра по теме. */
function channelTopics_(note) {
  return String(note || '').split(/[,;\n]/).map(t => t.trim().toLowerCase()).filter(Boolean);
}
function topicMatch_(topics, candTopic) {
  if (!topics.length) return true;
  const c = String(candTopic || '').toLowerCase();
  return topics.some(t => c && (c.indexOf(t) >= 0 || t.indexOf(c) >= 0));
}

function candidatesFor_(geo, used, limit, topics) {
  const since = new Date(Date.now() - 3 * 864e5);
  const seen = new Set();
  const out = [];
  // Выключенные доноры (галочка «Активно» снята) и гео вне active_geos — их посты не берём
  const p = params_();
  const off = new Set(donors_().filter(d => !d.active || !p.geoOn(d['Гео']))
    .map(d => P[d.platform].name + '|' + lc_(d.handle)));
  const take = r => {
    const key = r[F['площадка']] + '|' + r[F.ID];
    if (seen.has(key) || used.has(key)) return;
    if (r[F['источник']] === 'донор' && off.has(r[F['площадка']] + '|' + lc_(r[F['донор']]))) return;
    if (r[F['статус']] === STATUSES[3]) return;  // «⏭ Пропуск» в «Аномалиях»
    if (!topicMatch_(topics || [], r[F['тематика']])) return;  // только тематика канала
    const g = String(r[F['гео']]).toUpperCase();
    if (g !== geo && g !== 'GLOBAL') return;
    if (new Date(r[F['дата']]) < since && new Date(r[F['обновлено']]) < since) return;
    seen.add(key);
    out.push({
      id: key, platform: r[F['площадка']], donor: r[F['донор']], geo: g, topic: r[F['тематика']],
      title: String(r[F['заголовок']]).slice(0, 200), summary_ru: String(r[F['суть (RU)']]).slice(0, 400),
      metric: r[F['метрика']], x: Number(r[F['× нормы']]) || 0, signal: r[F['сигнал']],
      published: r[F['дата']] instanceof Date ? r[F['дата']].toISOString().slice(0, 16) : String(r[F['дата']]),
      url: r[F['ссылка']],
    });
  };
  rows_(T.ANOM).forEach(take);
  Object.keys(PT).forEach(k => rows_(PT[k]).forEach(r => {
    if (r[F['сигнал']] === SIG.HIT || r[F['сигнал']] === SIG.UP) take(r);
  }));
  out.sort((a, b) => b.x - a.x);
  return out.slice(0, limit);
}

/** Посты других каналов этого гео, поставленные за последние 24 часа: тип, хук, источник. */
function othersToday_(geo, selfId, qsh, C) {
  const since = new Date(Date.now() - 864e5);
  return rows_(T.QUEUE).filter(r => String(r[C('Гео')]).toUpperCase() === geo &&
    String(r[C('Канал ID')]) !== selfId && new Date(r[C('Создано')]) >= since)
    .map(r => ({channel: r[C('Канал')], type: String(r[C('Ответ')]).split(' · ')[0],
      hook: String(r[C('Текст (посты треда через строку ---)')]).split('\n')[0].slice(0, 160),
      source: String(r[C('Источник')]).split(' · ')[0]})).slice(-15);
}

/** Написать публикации для всех активных каналов и поставить их в «🗓 Публикации». */
function generateQueue_(manual) {
  const p = params_();
  if (!manual && !yes_(p.gen_enabled)) return 0;
  const props = PropertiesService.getScriptProperties();
  const today = todayStr_();
  if (!manual && props.getProperty('GEN_DATE') === today) return 0;  // авто — раз в день
  if (!manual && props.getProperty('COLLECT_DONE') !== today) return 0;  // только после сегодняшнего сбора
  if (!props.getProperty('CLAUDE_KEY')) {
    if (manual) throw new Error('Нет ключа Claude: меню «🔥 Аномалии» → «✍️ Claude: ключ»');
    return 0;
  }
  const qsh = sheet_(T.QUEUE);
  const C = name => ci_(T.QUEUE, name);
  const queue = rows_(T.QUEUE);
  const used = new Set(queue.map(r => String(r[C('Источник')]).split(' · ')[0]));
  const channels = rows_(T.CHANNELS).filter(r => r[0] && r[4] !== 'да' && r[7] !== false &&
    GEN_FORMATS[String(r[2]).trim().toLowerCase()] &&
    GEO_LANG[String(r[5]).trim().toUpperCase()] && p.geoOn(r[5]));
  let total = 0;
  const started = Date.now();
  let unfinished = false;
  channels.forEach((ch, idx) => {
    if (Date.now() - started > 4.5 * 60e3) { unfinished = true; return; }  // лимит Apps Script — 6 минут
    const geo = String(ch[5]).trim().toUpperCase();
    const fmt = GEN_FORMATS[String(ch[2]).trim().toLowerCase()];
    const pubTime = fmt.name === 'X' && String(p.x_publish_time).trim() ? p.x_publish_time : p.gen_publish_time;
    const mine = queue.filter(r => String(r[C('Канал ID')]) === String(ch[0])).slice(-10);
    const recent = mine.map(r => String(r[C('Текст (посты треда через строку ---)')]).split('\n')[0]);
    const recentTypes = mine.map(r => String(r[C('Ответ')]).split(' · ')[0]).filter(t => /^(thread|story|engagement)$/.test(t));
    // Свободные слоты на ближайшие сутки: время из параметров, где у канала ещё нет живого поста
    // (живой = «▶ к отправке» или «✅ в Postiz»; «стоп», «ошибка» и удалённые строки слот не занимают)
    const tz = GEO_TZ[geo] || 'Etc/UTC';
    const live = r => [QSTAT.TODO, QSTAT.SENT].indexOf(String(r[C('Статус')]).trim()) >= 0;
    const mineLive = queue.filter(r => String(r[C('Канал ID')]) === String(ch[0]) && live(r) &&
      r[C('Когда')] instanceof Date);
    const free = slotTimes_(pubTime).map(t => publishAt_(geo, t, idx * 10))
      .filter(at => !mineLive.some(r => Math.abs(r[C('Когда')] - at) < 60 * 60e3))
      .sort((a, b) => a - b);
    const n = Math.min(Math.max(1, Math.floor(p.gen_posts_per_channel)), free.length);
    if (n <= 0) {
      log_([[new Date(), 'генератор', fmt.name, ch[1], 0, 0, 0, 0,
        'пропуск: все слоты на ближайшие сутки заняты (' + slotTimes_(pubTime).join(', ') + ')']]);
      return;
    }
    const topics = channelTopics_(ch[8]);
    const cands = candidatesFor_(geo, used, p.gen_candidates, topics);
    if (!cands.length) {
      log_([[new Date(), 'генератор', fmt.name, ch[1], 0, 0, 0, 0, 'пропуск: нет свежих трендов для ' + geo +
        (topics.length ? ' по тематике «' + topics.join(', ') + '» — добавьте доноров с такой тематикой в «👥 Доноры»' : '')]]);
      return;
    }
    const req = {
      task: 'Выбери до ' + n + ' лучших единиц контента для этого канала и напиши посты. Каждую — из отдельного кандидата.',
      channel: {name: ch[1], profile: ch[3], platform: fmt.name, geo: geo, language: GEO_LANG[geo],
        mask: ch[6] || 'нейтральный голос', brief: String(ch[8] || '').trim() || 'беттинг, спорт, казино, крипта'},
      platform_rules: fmt.rules.replace('{MAX}', fmt.maxChars(p)),
      today: today,
      publish_slots_local: free.slice(0, n).map(d => Utilities.formatDate(d, tz, 'yyyy-MM-dd HH:mm')),
      recent_posts_of_channel: recent,
      recent_types_of_channel: recentTypes,
      other_channels_today: othersToday_(geo, String(ch[0]), qsh, C),
      candidates: cands,
    };
    let res;
    try {
      res = claude_(p, JSON.stringify(req));
    } catch (e) {
      log_([[new Date(), 'генератор', fmt.name, ch[1], cands.length, 0, 0, 0, 'ошибка: ' + String(e.message || e).slice(0, 300)]]);
      return;
    }
    const rows = [];
    const notes = [];
    (res.items || []).slice(0, n).forEach((it, k) => {
      if (it.skip) { notes.push('пропуск: ' + it.skip_reason); return; }
      const posts = (it.posts || []).concat(it.author_reply ? [it.author_reply] : [])
        .map(t => String(t).trim()).filter(Boolean);
      const src = cands.find(c => c.id === it.source_id);
      const bad = !posts.length ? 'пустой текст'
        : posts.length > fmt.maxPosts ? 'больше ' + fmt.maxPosts + ' постов'
        : posts.some(t => weightedLen_(t) > fmt.maxChars(p)) ? 'пост длиннее ' + fmt.maxChars(p) + ' символов'
        : posts.some(t => placeholderIn_(t)) ? 'плейсхолдер в тексте: «' + posts.map(placeholderIn_).filter(Boolean)[0] + '»'
        : !src ? 'источник не из списка кандидатов' : '';
      if (bad) { notes.push('отбраковано: ' + bad); return; }
      used.add(src.id);
      rows.push([new Date(), free[rows.length], String(ch[0]), ch[1], geo,
        posts.join('\n---\n'), QSTAT.TODO, '', it.post_type + ' · ' + it.hook_trigger + ' · ' + it.main_action +
        ' · RU: ' + it.ru_check,
        src.id + ' · ' + src.url]);
    });
    writeRows_(qsh, rows);
    total += rows.length;
    log_([[new Date(), 'генератор', fmt.name, ch[1], cands.length, rows.length, 0, 0,
      (rows.length ? 'в очереди: ' + rows.length : 'ничего не поставлено') + (notes.length ? '; ' + notes.join('; ').slice(0, 250) : '')]]);
  });
  if (unfinished) {
    log_([[new Date(), 'генератор', '', '', 0, total, 0, 0, 'не успел за один запуск — продолжу через 10 минут']]);
  } else if (!manual) {
    props.setProperty('GEN_DATE', today);  // ручной запуск не отменяет сегодняшний автоматический
  }
  return total;
}

/** Добавить в «👥 Доноры» пакет доноров под тематики, которых там ещё нет. */
function addDonorPack() {
  ensureStructure_();
  const have = new Set(donors_().map(d => d.platform + '|' + lc_(d.handle)));
  const rows = DONOR_PACK_ES_TOPICS.filter(([pl, h]) => !have.has(pl + '|' + lc_(h)))
    .map(([pl, h, g, t, note]) => [pl, h, profileUrl_(pl, h), g, t, '', '', '', '', '', true, note || '']);
  writeRows_(sheet_(T.DONORS), rows);
  log_([[new Date(), 'доноры', '', 'пакет UFC/VALORANT/Dota 2/Футбол', DONOR_PACK_ES_TOPICS.length, rows.length, 0, 0,
    'добавлено ' + rows.length]]);
  try {
    SpreadsheetApp.getUi().alert('Добавлено доноров: ' + rows.length +
      '. Чтобы их проверяли каждый день, поднимите donor_daily_budget_usd до 0.8 в «⚙️ Параметры».');
  } catch (e) { /* */ }
}
