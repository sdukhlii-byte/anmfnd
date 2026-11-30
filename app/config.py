"""Environment configuration and default settings."""
import os

APIFY_TOKEN = os.environ.get("APIFY_TOKEN", "")
SPREADSHEET_ID = os.environ.get(
    "SPREADSHEET_ID", "1g2blA1mpksKtV8_VIEWc6tx4kcnvrC-Yw1qgNFry59U"
)
# Full JSON of a Google service account key (paste the file content as-is).
GOOGLE_SERVICE_ACCOUNT_JSON = os.environ.get("GOOGLE_SERVICE_ACCOUNT_JSON", "")

# Defaults for the "Параметры" sheet. Values on the sheet override these.
DEFAULT_PARAMS = [
    # key, value, description
    ("monthly_budget_usd", "4.5", "Потолок трат Apify за календарный месяц, $"),
    ("daily_budget_usd", "0.15", "Сколько можно потратить за один запуск, $"),
    ("results_per_query", "10", "Сколько постов брать на один запрос в одной соцсети"),
    ("platforms", "tiktok,instagram,youtube,twitter,reddit",
     "Включённые соцсети через запятую: tiktok, instagram, youtube, twitter, reddit, threads (дорогой)"),
    ("date_window", "week", "За какой период искать посты: day или week"),
    ("max_age_days", "7", "Посты старше стольких дней отбрасываются"),
    ("anomaly_x_median", "5",
     "Аномалия, если просмотров в час в N раз больше медианы по соцсети и гео"),
    ("anomaly_x_followers", "10",
     "Аномалия, если просмотров в N раз больше, чем подписчиков у автора"),
    ("min_views", "1000", "Минимум просмотров, чтобы пост считался аномалией"),
    ("min_reddit_score", "50", "Минимум апвоутов для Reddit"),
    ("history_rows", "3000", "Сколько последних постов учитывать при расчёте медианы"),
    ("rotation_cursor", "0", "Служебное: с какого задания продолжить ротацию"),
]

# Seed rows for the "Запросы" sheet: geo, language, topic, keywords.
DEFAULT_QUERIES = [
    ("TR", "tr", "Беттинг", "bahis, bahis siteleri"),
    ("TR", "tr", "Казино", "casino, slot oyunları"),
    ("TR", "tr", "Ставки на спорт", "iddaa, maç tahminleri"),
    ("TR", "tr", "Крипта", "kripto para, bitcoin"),
    ("TR", "tr", "Крипто-казино", "kripto casino"),
    ("KZ", "ru", "Беттинг", "букмекер, ставки"),
    ("KZ", "ru", "Казино", "казино, слоты"),
    ("KZ", "ru", "Ставки на спорт", "ставки на спорт, прогнозы на футбол"),
    ("KZ", "ru", "Крипта", "криптовалюта, крипта"),
    ("KZ", "ru", "Крипто-казино", "крипто казино"),
    ("DACH", "de", "Беттинг", "wetten, buchmacher"),
    ("DACH", "de", "Казино", "online casino, spielautomaten"),
    ("DACH", "de", "Ставки на спорт", "sportwetten, wett tipps"),
    ("DACH", "de", "Крипта", "krypto, bitcoin kaufen"),
    ("DACH", "de", "Крипто-казино", "krypto casino"),
    ("ES", "es", "Беттинг", "apuestas, casa de apuestas"),
    ("ES", "es", "Казино", "casino online, tragaperras"),
    ("ES", "es", "Ставки на спорт", "apuestas deportivas, pronósticos fútbol"),
    ("ES", "es", "Крипта", "criptomonedas, cripto"),
    ("ES", "es", "Крипто-казино", "casino cripto"),
    ("BR", "pt", "Беттинг", "bets, casa de apostas"),
    ("BR", "pt", "Казино", "cassino online, tigrinho"),
    ("BR", "pt", "Ставки на спорт", "apostas esportivas, palpites futebol"),
    ("BR", "pt", "Крипта", "criptomoedas, cripto"),
    ("BR", "pt", "Крипто-казино", "cassino cripto"),
]
