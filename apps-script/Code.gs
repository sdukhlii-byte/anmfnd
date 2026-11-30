/**
 * Поиск аномалий и хитов доноров в соцсетях → Google Таблица.
 *
 * Как поставить:
 *   1. В таблице: Расширения → Apps Script. Вставьте этот файл вместо Code.gs, сохраните.
 *   2. Обновите таблицу. Появится меню «🔥 Аномалии» → «⚙️ Первичная настройка».
 *      Скрипт спросит ключ Apify, создаст листы и поставит расписание.
 *
 * Как работает:
 *   - каждый день в DAILY_HOUR скрипт планирует задания на дневной бюджет
 *     (доноры, которых дольше всего не проверяли, плюс порция поисковых запросов);
 *   - триггер раз в 10 минут запускает задания в Apify и забирает готовые результаты
 *     (так мы обходим лимит Apps Script в 6 минут на запуск).
 */

// ===================== НАСТРОЙКИ =====================
const SPREADSHEET_ID = '1g2blA1mpksKtV8_VIEWc6tx4kcnvrC-Yw1qgNFry59U'; // для отдельного проекта
const DAILY_HOUR = 9;      // час запуска (часовой пояс проекта: Настройки проекта)
const MAX_RUNNING = 2;     // одновременных запусков в Apify (на бесплатном тарифе мало памяти)
const APIFY = 'https://api.apify.com/v2';

// ===================== ЛИСТЫ =====================
const T = {
  HITS: '🔥 Хиты доноров', ANOM: '🔎 Аномалии поиска', SUMMARY: '📊 Сводка',
  DONORS: '👥 Доноры', QUERIES: '📝 Запросы', PARAMS: '⚙️ Параметры',
  DPOSTS: '🗂 Посты доноров', SPOSTS: '🗂 Посты поиска', LOG: '🧾 Лог',
};
const STATUSES = ['🆕 Новое', '🛠 В работу', '✅ Сделано', '⏭ Пропуск'];
const STATUS_COLORS = ['#dbeafe', '#fef3c7', '#d1fae5', '#e5e7eb'];
const PLATFORM_KEYS = ['tiktok', 'instagram', 'youtube', 'twitter', 'reddit', 'threads'];

// [заголовок, ширина, тип]: text (обрезать), num (1 234), score (цветная шкала),
// status (выпадающий статус), platform (выпадающий список), check (галочка), date
const COLS = {
  [T.HITS]: [['Найдено', 125, 'date'], ['× медианы', 85, 'score'], ['Соцсеть', 85, ''],
    ['Донор', 150, ''], ['Гео', 55, ''], ['Тематика', 120, ''], ['Ссылка', 230, ''],
    ['Текст', 330, 'text'], ['Опубликовано', 125, 'date'], ['Метрика', 85, ''],
    ['Значение', 95, 'num'], ['Медиана донора', 100, 'num'], ['Просмотры', 95, 'num'],
    ['Лайки', 80, 'num'], ['Комментарии', 95, 'num'], ['Статус', 125, 'status'],
    ['Заметка', 230, 'text'], ['ID', 70, '']],
  [T.ANOM]: [['Найдено', 125, 'date'], ['Скор', 70, 'score'], ['Причина', 270, 'text'],
    ['Соцсеть', 85, ''], ['Гео', 55, ''], ['Тематика', 120, ''], ['Запрос', 140, ''],
    ['Ссылка', 230, ''], ['Автор', 130, ''], ['Текст', 330, 'text'],
    ['Опубликовано', 125, 'date'], ['Просмотры', 95, 'num'], ['Лайки', 80, 'num'],
    ['Комментарии', 95, 'num'], ['Подписчики', 95, 'num'], ['Статус', 125, 'status'],
    ['Заметка', 230, 'text'], ['ID', 70, '']],
  [T.SUMMARY]: [['📊 Сводка', 330, ''], ['', 150, ''], ['', 150, ''], ['', 170, ''],
    ['', 330, '']],
  [T.DONORS]: [['Соцсеть', 95, 'platform'], ['Аккаунт', 170, ''], ['Ссылка', 240, ''],
    ['Гео', 60, ''], ['Тематика', 150, ''], ['Подписчики', 100, 'num'],
    ['Медиана', 95, 'num'], ['Постов в базе', 85, 'num'], ['Хитов за 30 дн', 85, 'num'],
    ['Последняя проверка', 135, 'date'], ['Активно', 70, 'check'], ['Заметка', 280, 'text']],
  [T.QUERIES]: [['Гео', 60, ''], ['Язык', 60, ''], ['Тематика', 150, ''],
    ['Ключевые слова (через запятую)', 380, ''], ['Активно', 70, 'check']],
  [T.PARAMS]: [['Параметр', 210, ''], ['Значение', 120, ''], ['Описание', 560, 'text']],
  [T.DPOSTS]: [['Обновлено', 125, 'date'], ['Соцсеть', 85, ''], ['Донор', 150, ''],
    ['ID', 120, ''], ['Ссылка', 230, ''], ['Текст', 300, 'text'],
    ['Опубликовано', 125, 'date'], ['Просмотры', 95, 'num'], ['Лайки', 80, 'num'],
    ['Комментарии', 95, 'num'], ['Репосты', 80, 'num'], ['× медианы', 85, 'score']],
  [T.SPOSTS]: [['Собрано', 125, 'date'], ['ID', 120, ''], ['Соцсеть', 85, ''],
    ['Гео', 55, ''], ['Тематика', 120, ''], ['Запрос', 140, ''], ['Ссылка', 230, ''],
    ['Автор', 130, ''], ['Текст', 300, 'text'], ['Опубликовано', 125, 'date'],
    ['Просмотры', 95, 'num'], ['Лайки', 80, 'num'], ['Комментарии', 95, 'num'],
    ['Репосты', 80, 'num'], ['Подписчики', 95, 'num'], ['Просмотров/час', 95, 'num'],
    ['Скор', 70, 'score']],
  [T.LOG]: [['Время', 135, 'date'], ['Режим', 80, ''], ['Соцсеть', 85, ''],
    ['Объект', 260, ''], ['Собрано', 75, 'num'], ['Новых', 70, 'num'], ['Хитов', 70, 'num'],
    ['Стоимость, $', 90, ''], ['Статус', 360, 'text']],
};
const TAB_ORDER = [T.HITS, T.ANOM, T.SUMMARY, T.DONORS, T.QUERIES, T.PARAMS, T.DPOSTS,
  T.SPOSTS, T.LOG];
const TAB_COLORS = {[T.HITS]: '#f26b43', [T.ANOM]: '#f9bc2e', [T.SUMMARY]: '#4d99f2',
  [T.DONORS]: '#73bf66', [T.QUERIES]: '#9e80d9', [T.PARAMS]: '#8c8c8c'};

const DEFAULT_PARAMS = [
  ['monthly_budget_usd', 4.5, 'Потолок трат Apify за календарный месяц, $ (считается по аккаунту Apify)'],
  ['donor_daily_budget_usd', 0.13, 'Сколько тратить в день на проверку доноров, $'],
  ['search_daily_budget_usd', 0.02, 'Сколько тратить в день на поиск по ключевым словам, $ (0 — выключить)'],
  ['donor_first_posts', 10, 'Сколько последних постов брать у донора при первой проверке'],
  ['donor_daily_posts', 5, 'Сколько последних постов брать у донора при следующих проверках'],
  ['donor_x_median', 3, 'Хит донора: пост набрал в N раз больше медианы этого донора'],
  ['donor_max_age_days', 4, 'Хитами считаем только посты не старше стольких дней'],
  ['donor_mature_hours', 48, 'Медиана донора считается по постам старше стольких часов'],
  ['min_views', 1000, 'Минимум просмотров для хита/аномалии (TikTok, YouTube, X)'],
  ['min_likes', 200, 'Минимум лайков для хита (Instagram, Threads считаются по лайкам)'],
  ['min_reddit_score', 50, 'Минимум апвоутов для Reddit'],
  ['search_platforms', 'tiktok,instagram,youtube,twitter,reddit', 'Соцсети для поиска: tiktok, instagram, youtube, twitter, reddit, threads (дорогой)'],
  ['results_per_query', 8, 'Сколько постов брать на один поисковый запрос'],
  ['date_window', 'week', 'Период поиска: day или week'],
  ['max_age_days', 7, 'Поиск: посты старше стольких дней отбрасываются'],
  ['anomaly_x_median', 5, 'Поиск: аномалия, если просмотров/час в N раз больше медианы соцсети и гео'],
  ['anomaly_x_followers', 10, 'Поиск: аномалия, если просмотров в N раз больше подписчиков автора'],
  ['history_rows', 3000, 'Поиск: сколько последних постов учитывать в медиане'],
  ['rotation_cursor', 0, 'Служебное: с какого поискового задания продолжить'],
];

const DEFAULT_QUERIES = [
  ['TR', 'tr', 'Беттинг', 'bahis, bahis siteleri'], ['TR', 'tr', 'Казино', 'casino, slot oyunları'],
  ['TR', 'tr', 'Ставки на спорт', 'iddaa, maç tahminleri'], ['TR', 'tr', 'Крипта', 'kripto para, bitcoin'],
  ['TR', 'tr', 'Крипто-казино', 'kripto casino'],
  ['KZ', 'ru', 'Беттинг', 'букмекер, ставки'], ['KZ', 'ru', 'Казино', 'казино, слоты'],
  ['KZ', 'ru', 'Ставки на спорт', 'ставки на спорт, прогнозы на футбол'],
  ['KZ', 'ru', 'Крипта', 'криптовалюта, крипта'], ['KZ', 'ru', 'Крипто-казино', 'крипто казино'],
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
const DONOR_SEED = [
  ["tiktok", "parodiailesi", "TR", "Ставки на спорт", "скетчи про iddaa"],
  ["tiktok", "traderemredere", "TR", "Крипта", ""],
  ["tiktok", "aidafromkzz", "KZ", "Казино", "блог из казино"],
  ["tiktok", "cryptoniyofficial", "KZ", "Крипто-казино", "мемы крипта/казик"],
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
  ["youtube", "zCaxap", "KZ", "Крипто-казино", "стримы Stake"],
  ["youtube", "dodepov", "KZ", "Казино", ""],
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
  ["reddit", "KafkaBTC", "KZ", "Крипта", "рус."],
  ["reddit", "fulbo", "ES", "Ставки на спорт", "Латам"]
];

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
const METRIC_LABEL = {views: 'просмотры', likes: 'лайки'};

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
    .addItem('📊 Обновить сводку', 'refreshSummary')
    .addSeparator()
    .addItem('🔑 Сменить ключ Apify', 'askToken')
    .addItem('🧹 Очистить очередь', 'clearQueue')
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
function header_(tab) { return COLS[tab].map(c => c[0]); }
function ci_(tab, name) { return header_(tab).indexOf(name); }  // 0-based
function sheet_(tab) { return book_().getSheetByName(tab); }

function ensureStructure_() {
  const ss = book_();
  let created = false;
  TAB_ORDER.forEach((tab, pos) => {
    let sh = ss.getSheetByName(tab);
    if (sh) return;
    created = true;
    const first = ss.getSheets()[0];
    if (ss.getSheets().length === 1 && first.getLastRow() === 0 &&
        /^(Sheet1|Лист1)$/.test(first.getName())) {
      sh = first.setName(tab);
    } else {
      sh = ss.insertSheet(tab, pos);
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
  });
  // Новые параметры после обновления скрипта
  const ps = sheet_(T.PARAMS);
  const have = new Set(rows_(T.PARAMS).map(r => String(r[0]).trim()));
  const missing = DEFAULT_PARAMS.filter(p => !have.has(p[0]));
  if (missing.length) writeRows_(ps, missing);
  if (created) {
    TAB_ORDER.forEach((tab, i) => {
      ss.setActiveSheet(ss.getSheetByName(tab));
      ss.moveActiveSheet(i + 1);
    });
    ss.setActiveSheet(ss.getSheetByName(T.HITS));
  }
}

function styleSheet_(sh, tab) {
  const cols = COLS[tab];
  const n = cols.length;
  sh.getRange(1, 1, 1, n).setValues([header_(tab)])
    .setBackground('#2b3345').setFontColor('#ffffff').setFontWeight('bold')
    .setVerticalAlignment('middle').setWrap(true);
  sh.setFrozenRows(1);
  sh.setRowHeight(1, 36);
  if (TAB_COLORS[tab]) sh.setTabColor(TAB_COLORS[tab]);
  if (sh.getMaxColumns() > n) sh.deleteColumns(n + 1, sh.getMaxColumns() - n);
  const rules = [];
  cols.forEach(([, width, kind], i) => {
    const c = i + 1;
    sh.setColumnWidth(c, width);
    const body = sh.getRange(2, c, sh.getMaxRows() - 1, 1);
    body.setVerticalAlignment('top');
    if (kind === 'text') body.setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    if (kind === 'num') body.setNumberFormat('#,##0');
    if (kind === 'date') body.setNumberFormat('dd.mm.yyyy hh:mm');
    if (kind === 'score') {
      body.setNumberFormat('0.0').setFontWeight('bold').setHorizontalAlignment('center');
      rules.push(SpreadsheetApp.newConditionalFormatRule()
        .setGradientMinpointWithValue('#ffffff', SpreadsheetApp.InterpolationType.NUMBER, '0')
        .setGradientMidpointWithValue('#ffd966', SpreadsheetApp.InterpolationType.NUMBER, '5')
        .setGradientMaxpointWithValue('#f05a4d', SpreadsheetApp.InterpolationType.NUMBER, '30')
        .setRanges([body]).build());
    }
    if (kind === 'status') {
      body.setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInList(STATUSES, true).setAllowInvalid(true).build());
      STATUSES.forEach((s, k) => rules.push(SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo(s).setBackground(STATUS_COLORS[k]).setRanges([body]).build()));
    }
    if (kind === 'platform') {
      body.setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInList(PLATFORM_KEYS, true).setAllowInvalid(true).build());
    }
  });
  if (rules.length) sh.setConditionalFormatRules(rules);
  if (tab !== T.SUMMARY && !sh.getFilter()) sh.getRange(1, 1, sh.getMaxRows(), n).createFilter();
}

function rows_(tab) {
  const sh = sheet_(tab);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, COLS[tab].length).getValues();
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
  const spec = COLS[sh.getName()] || [];
  spec.forEach(([, , kind], i) => {
    if (kind === 'check') sh.getRange(start, i + 1, rows.length, 1).insertCheckboxes();
  });
}

function sortDesc_(tab, colNames) {
  const sh = sheet_(tab);
  const last = sh.getLastRow();
  if (last < 3) return;
  sh.getRange(2, 1, last - 1, COLS[tab].length)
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
    const spent = monthlySpent_();
    let left = p.monthly_budget_usd - spent;
    if (left <= 0.005) {
      log_([[now, 'план', '', '', '', '', '', '', 'Месячный бюджет исчерпан: потрачено $' +
        spent.toFixed(2)]]);
      st.queue = [];
      saveState_(st);
      return;
    }
    const donorBudget = Math.min(p.donor_daily_budget_usd, left);
    const donorJobs = planDonors_(p, donorBudget);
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
  rows_(T.DPOSTS).forEach(r => {
    const k = r[1] + '|' + lc_(r[2]);
    counts[k] = (counts[k] || 0) + 1;
  });
  const ds = donors_().filter(d => d.active);
  ds.sort((a, b) => (a['Последняя проверка'] ? new Date(a['Последняя проверка']).getTime() : 0) -
    (b['Последняя проверка'] ? new Date(b['Последняя проверка']).getTime() : 0));
  const groups = {};
  let spent = 0;
  for (const d of ds) {
    const pl = P[d.platform];
    const n = (counts[pl.name + '|' + lc_(d.handle)] || 0) < 8 ? p.donor_first_posts
      : p.donor_daily_posts;
    const isNewGroup = !groups[d.platform + n] ||
      groups[d.platform + n][groups[d.platform + n].length - 1].donors.length >= pl.donor.batch;
    const cost = n * pl.donor.price + (isNewGroup ? pl.start : 0);
    if (spent + cost > budget) continue;  // дорогой пропускаем, дешёвые могут влезть
    spent += cost;
    const key = d.platform + n;
    groups[key] = groups[key] || [];
    if (isNewGroup) groups[key].push({mode: 'donor', platform: d.platform, n: n, donors: [], est: pl.start});
    const job = groups[key][groups[key].length - 1];
    job.donors.push({handle: d.handle, url: d.url, row: d.row, geo: String(d['Гео']),
      topic: String(d['Тематика'])});
    job.est += n * pl.donor.price;
  }
  return Object.keys(groups).reduce((a, k) => a.concat(groups[k]), []);
}

function planSearch_(p, budget) {
  const qs = queries_();
  let jobs = [];
  qs.forEach(q => p.search_platforms.forEach(pk => jobs.push({q: q, platform: pk})));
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
    if (!st.queue.length && !st.running.length && !st.finalize) return;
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
    const done = !st.queue.length && !st.running.length && st.finalize;
    if (done) st.finalize = false;
    saveState_(st);
    if (done) refreshSummary();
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

// ----- доноры -----
function median_(xs) {
  const a = xs.filter(x => typeof x === 'number' && x > 0).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function processDonors_(job, items) {
  const p = params_();
  const pl = P[job.platform];
  const now = new Date();
  const metricIdx = pl.metric === 'likes' ? 8 : 7;  // колонки «Лайки» / «Просмотры» в DPOSTS
  const minMetric = job.platform === 'reddit' ? p.min_reddit_score
    : pl.metric === 'likes' ? p.min_likes : p.min_views;

  // Посты из ответа по владельцам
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

  // База постов доноров: обновляем метрики, добавляем новые
  const dsh = sheet_(T.DPOSTS);
  const db = rows_(T.DPOSTS);
  const index = {};
  db.forEach((r, i) => { index[r[1] + '|' + r[3]] = i; });
  const added = [];
  const hitIds = new Set(rows_(T.HITS).map(r => r[2] + '|' + r[ci_(T.HITS, 'ID')]));
  const hitRows = [];
  const donorStats = [];
  let fresh = 0;
  const missing = [];

  job.donors.forEach(d => {
    const posts = byOwner[lc_(d.handle)] || [];
    if (!posts.length) missing.push(d.handle);
    posts.forEach(post => {
      const row = [now, pl.name, d.handle, post.id, post.url, post.text.slice(0, 500),
        post.published, post.views, post.likes, post.comments, post.shares, ''];
      const k = pl.name + '|' + post.id;
      if (k in index) db[index[k]] = row;
      else { index[k] = db.length + added.length; added.push(row); fresh++; }
    });
    // Медиана по зрелым постам донора (старше donor_mature_hours), иначе по всем
    const all = db.concat(added).filter(r => r[1] === pl.name && lc_(r[2]) === lc_(d.handle));
    const mature = all.filter(r => now - new Date(r[6]) >= p.donor_mature_hours * 3600e3);
    const base = (mature.length >= 5 ? mature : all).map(r => Number(r[metricIdx]) || 0);
    const med = median_(base);
    posts.forEach(post => {
      const value = pl.metric === 'likes' ? post.likes : post.views;
      const k = pl.name + '|' + post.id;
      const x = med && value ? value / med : 0;
      const target = db[index[k]] || added[index[k] - db.length];
      if (target) target[11] = x ? Math.round(x * 10) / 10 : '';
      const ageDays = (now - post.published) / 864e5;
      if (x >= p.donor_x_median && value >= minMetric && ageDays <= p.donor_max_age_days &&
          !hitIds.has(k)) {
        hitIds.add(k);
        hitRows.push([now, Math.round(x * 10) / 10, pl.name, d.handle, d.geo, d.topic,
          post.url, post.text.slice(0, 500), post.published, METRIC_LABEL[pl.metric],
          value, Math.round(med), post.views, post.likes, post.comments, STATUSES[0], '',
          post.id]);
      }
    });
    donorStats.push({d: d, med: med, count: all.length, followers: followers[lc_(d.handle)]});
  });

  if (db.length) dsh.getRange(2, 1, db.length, COLS[T.DPOSTS].length).setValues(db.map(r => r.map(safe_)));
  writeRows_(dsh, added);
  if (hitRows.length) {
    writeRows_(sheet_(T.HITS), hitRows);
    sortDesc_(T.HITS, ['Найдено', '× медианы']);
  }

  // Статистика в листе доноров
  const monthAgo = new Date(now - 30 * 864e5);
  const hits30 = {};
  rows_(T.HITS).forEach(r => {
    if (new Date(r[0]) >= monthAgo) {
      const k = r[2] + '|' + lc_(r[3]);
      hits30[k] = (hits30[k] || 0) + 1;
    }
  });
  const dons = sheet_(T.DONORS);
  const c0 = ci_(T.DONORS, 'Подписчики') + 1;
  donorStats.forEach(s => {
    const prev = dons.getRange(s.d.row, c0, 1, 5).getValues()[0];
    dons.getRange(s.d.row, c0, 1, 5).setValues([[
      s.followers || prev[0], s.med ? Math.round(s.med) : prev[1], s.count,
      hits30[pl.name + '|' + lc_(s.d.handle)] || 0, now]]);
  });
  return {fresh: fresh, hits: hitRows.length,
    note: missing.length ? 'нет постов у: ' + missing.join(', ') + ' (проверьте аккаунт)' : ''};
}

// ----- поиск -----
function processSearch_(job, items) {
  const p = params_();
  const pl = P[job.platform];
  const q = job.q;
  const now = new Date();
  const oldest = new Date(now - p.max_age_days * 864e5);
  const ssh = sheet_(T.SPOSTS);
  const hist = rows_(T.SPOSTS);
  const known = new Set(hist.map(r => r[2] + '|' + r[1]));
  const posts = [];
  items.forEach(it => {
    if (pl.skip && pl.skip(it)) return;
    const post = pl.norm(it);
    if (!post.id || !post.url || !post.published || post.published < oldest) return;
    if (known.has(pl.name + '|' + post.id)) return;
    known.add(pl.name + '|' + post.id);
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

  const unit = job.platform === 'reddit' ? 'апвоутов' : 'просмотров';
  const minViews = job.platform === 'reddit' ? p.min_reddit_score : p.min_views;
  const postRows = [];
  const anomRows = [];
  posts.forEach(x => {
    let score = 0;
    const why = [];
    if ((x.views || 0) >= minViews) {
      if (x.vph && med) {
        const r = x.vph / med;
        if (r >= p.anomaly_x_median) { score = Math.max(score, r); why.push(unit + '/час в ' + Math.round(r) + '× выше медианы (' + segName + ')'); }
      }
      if (x.followers !== null) {
        const r = x.views / Math.max(x.followers, 100);
        if (r >= p.anomaly_x_followers) { score = Math.max(score, r); why.push(unit + ' в ' + Math.round(r) + '× больше подписчиков (' + x.followers + ')'); }
      }
    }
    score = Math.round(score * 10) / 10;
    postRows.push([now, x.id, pl.name, q.geo, q.topic, q.keyword, x.url, x.author,
      x.text.slice(0, 500), x.published, x.views, x.likes, x.comments, x.shares, x.followers,
      x.vph === null ? '' : Math.round(x.vph * 10) / 10, score || '']);
    if (score) {
      anomRows.push([now, score, why.join('; '), pl.name, q.geo, q.topic, q.keyword, x.url,
        x.author, x.text.slice(0, 500), x.published, x.views, x.likes, x.comments,
        x.followers, STATUSES[0], '', x.id]);
    }
  });
  writeRows_(ssh, postRows);
  if (anomRows.length) {
    writeRows_(sheet_(T.ANOM), anomRows);
    sortDesc_(T.ANOM, ['Найдено', 'Скор']);
  }
  return {fresh: postRows.length, hits: anomRows.length};
}

// ===================== СВОДКА =====================
function refreshSummary() {
  ensureStructure_();
  const sh = sheet_(T.SUMMARY);
  const p = params_();
  const now = new Date();
  const day = new Date(now - 864e5);
  const week = new Date(now - 7 * 864e5);
  const hits = rows_(T.HITS);
  const anom = rows_(T.ANOM);
  const donors = donors_();
  let spent = '';
  try { spent = monthlySpent_(); } catch (e) { spent = null; }
  const st = state_();

  const out = [];
  const bold = [];
  const sec = title => { out.push(['', '', '', '', '']); bold.push(out.length + 2); out.push([title, '', '', '', '']); };
  out.push(['Обновлено', now, '', '', '']);
  out.push(['Потрачено в Apify за месяц', spent === null ? 'нет связи' : '$' + spent.toFixed(2),
    'из $' + p.monthly_budget_usd, '', '']);
  out.push(['В очереди / выполняется', st.queue.length + ' / ' + st.running.length, '', '', '']);

  sec('🔥 Хиты доноров');
  out.push(['За 24 часа', hits.filter(r => new Date(r[0]) >= day).length, '', '', '']);
  out.push(['За 7 дней', hits.filter(r => new Date(r[0]) >= week).length, '', '', '']);
  out.push(['Ждут разбора (🆕 Новое)', hits.filter(r => r[15] === STATUSES[0]).length, '', '', '']);
  sec('По соцсетям за 7 дней: хиты доноров / аномалии поиска');
  PLATFORM_KEYS.forEach(k => {
    const n = P[k].name;
    const a = hits.filter(r => r[2] === n && new Date(r[0]) >= week).length;
    const b = anom.filter(r => r[3] === n && new Date(r[0]) >= week).length;
    if (a || b) out.push([n, a, b, '', '']);
  });

  sec('🏆 Топ-10 хитов за 7 дней (× медианы, соцсеть, донор, ссылка)');
  hits.filter(r => new Date(r[0]) >= week).sort((a, b) => b[1] - a[1]).slice(0, 10)
    .forEach(r => out.push([String(r[7]).slice(0, 80), r[1], r[2], r[3], r[6]]));

  sec('👥 Самые «хитовые» доноры за 30 дней (хитов, соцсеть, медиана)');
  donors.slice().sort((a, b) => (Number(b['Хитов за 30 дн']) || 0) - (Number(a['Хитов за 30 дн']) || 0))
    .slice(0, 10).filter(d => Number(d['Хитов за 30 дн']) > 0)
    .forEach(d => out.push([d.handle, Number(d['Хитов за 30 дн']), P[d.platform].name,
      d['Медиана'], d.url]));

  sec('🩺 Доноры');
  const act = donors.filter(d => d.active);
  out.push(['Активных доноров', act.length, '', '', '']);
  out.push(['Ещё ни разу не проверены', act.filter(d => !d['Последняя проверка']).length, '', '', '']);
  out.push(['Не проверялись больше 7 дней', act.filter(d => d['Последняя проверка'] &&
    new Date(d['Последняя проверка']) < week).length, '', '', '']);

  sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), 5).clearContent().setFontWeight('normal')
    .setBackground(null);
  sh.getRange(2, 1, out.length, 5).setValues(out.map(r => r.map(safe_)));
  sh.getRange(2, 2).setNumberFormat('dd.mm.yyyy hh:mm');
  bold.forEach(r => sh.getRange(r, 1, 1, 5).setFontWeight('bold').setBackground('#eef2ff'));
}
