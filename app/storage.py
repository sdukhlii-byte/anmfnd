"""Storage backends: Google Sheets (production) and local CSV files (dry run).

Both expose the same tiny tab API; Store builds the app logic on top of it.
"""
import csv
import json
import os

from . import config

TAB_ANOMALIES = "Аномалии"
TAB_POSTS = "Все посты"
TAB_QUERIES = "Запросы"
TAB_PARAMS = "Параметры"
TAB_LOG = "Лог"

POST_FIELDS = ["Соцсеть", "Гео", "Тематика", "Запрос", "Ссылка", "Автор", "Текст",
               "Опубликовано", "Просмотры", "Лайки", "Комментарии", "Репосты",
               "Подписчики", "Просмотров/час"]
HEADERS = {
    TAB_ANOMALIES: ["Найдено", "Скор", "Причина"] + POST_FIELDS + ["Статус"],
    TAB_POSTS: ["Собрано", "ID"] + POST_FIELDS + ["Скор", "Аномалия"],
    TAB_QUERIES: ["Гео", "Язык", "Тематика", "Ключевые слова (через запятую)",
                  "Активно (да/нет)"],
    TAB_PARAMS: ["Параметр", "Значение", "Описание"],
    TAB_LOG: ["Время", "Соцсеть", "Гео", "Тематика", "Запрос", "Собрано", "Новых",
              "Аномалий", "Стоимость, $", "Статус"],
}
TAB_ORDER = [TAB_ANOMALIES, TAB_POSTS, TAB_QUERIES, TAB_PARAMS, TAB_LOG]


class SheetsBackend:
    def __init__(self, spreadsheet_id: str, sa_json: str):
        import gspread
        from google.oauth2.service_account import Credentials

        creds = Credentials.from_service_account_info(
            json.loads(sa_json),
            scopes=["https://www.googleapis.com/auth/spreadsheets"],
        )
        self.book = gspread.authorize(creds).open_by_key(spreadsheet_id)
        self._ws = {}

    def ensure_tab(self, name, header):
        """Create the tab with a header if missing. Returns True if created."""
        titles = {ws.title: ws for ws in self.book.worksheets()}
        if name in titles:
            self._ws[name] = titles[name]
            return False
        # Reuse the empty default first sheet instead of leaving it around.
        default = titles.get("Sheet1") or titles.get("Лист1")
        if default is not None and not default.get_all_values():
            default.update_title(name)
            ws = default
        else:
            ws = self.book.add_worksheet(name, rows=1000, cols=len(header))
        ws.update([header], "A1", value_input_option="RAW")
        ws.freeze(rows=1)
        ws.format("1:1", {"textFormat": {"bold": True}})
        self._ws[name] = ws
        return True

    def rows(self, name):
        return self._ws[name].get_all_values()[1:]

    def append(self, name, rows):
        if rows:
            self._ws[name].append_rows(rows, value_input_option="RAW",
                                       insert_data_option="INSERT_ROWS")

    def set_cell(self, name, row_idx, col_idx, value):
        """row_idx/col_idx are 0-based over data rows (header excluded)."""
        self._ws[name].update_cell(row_idx + 2, col_idx + 1, value)


class LocalBackend:
    """Writes each tab to <dir>/<tab>.csv. Used for --dry-run and tests."""

    def __init__(self, directory):
        self.dir = directory
        os.makedirs(directory, exist_ok=True)

    def _path(self, name):
        return os.path.join(self.dir, f"{name}.csv")

    def _read(self, name):
        with open(self._path(name), newline="", encoding="utf-8") as f:
            return list(csv.reader(f))

    def _write(self, name, data):
        with open(self._path(name), "w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows(data)

    def ensure_tab(self, name, header):
        if os.path.exists(self._path(name)):
            return False
        self._write(name, [header])
        return True

    def rows(self, name):
        return self._read(name)[1:]

    def append(self, name, rows):
        data = self._read(name)
        data.extend([["" if v is None else v for v in r] for r in rows])
        self._write(name, data)

    def set_cell(self, name, row_idx, col_idx, value):
        data = self._read(name)
        row = data[row_idx + 1]
        row.extend([""] * (col_idx + 1 - len(row)))
        row[col_idx] = value
        self._write(name, data)


class Store:
    def __init__(self, backend):
        self.b = backend

    def ensure_structure(self):
        for tab in TAB_ORDER:
            created = self.b.ensure_tab(tab, HEADERS[tab])
            if created and tab == TAB_QUERIES:
                self.b.append(tab, [[g, l, t, k, "да"]
                                    for g, l, t, k in config.DEFAULT_QUERIES])
        # Add any parameter that is missing (e.g. after an upgrade).
        have = {r[0] for r in self.b.rows(TAB_PARAMS) if r}
        missing = [list(p) for p in config.DEFAULT_PARAMS if p[0] not in have]
        self.b.append(TAB_PARAMS, missing)

    # ----- settings -----
    def params(self) -> dict:
        return {r[0].strip(): (r[1].strip() if len(r) > 1 else "")
                for r in self.b.rows(TAB_PARAMS) if r and r[0].strip()}

    def set_param(self, key, value):
        for i, r in enumerate(self.b.rows(TAB_PARAMS)):
            if r and r[0].strip() == key:
                self.b.set_cell(TAB_PARAMS, i, 1, str(value))
                return
        self.b.append(TAB_PARAMS, [[key, str(value), ""]])

    def queries(self):
        """Yields dicts geo, lang, topic, keyword for every active keyword."""
        out = []
        for r in self.b.rows(TAB_QUERIES):
            r = (r + [""] * 5)[:5]
            geo, lang, topic, kws, active = (c.strip() for c in r)
            if not kws or active.lower() in ("нет", "no", "0", "false"):
                continue
            for kw in (k.strip() for k in kws.split(",")):
                if kw:
                    out.append(dict(geo=geo, lang=lang or "en", topic=topic, keyword=kw))
        return out

    # ----- history -----
    def history(self, limit: int):
        """Recent collected posts as (platform, geo, id, views_per_hour)."""
        rows = self.b.rows(TAB_POSTS)[-limit:] if limit else self.b.rows(TAB_POSTS)
        out = []
        i_platform, i_geo = 2, 3
        i_vph = 2 + POST_FIELDS.index("Просмотров/час")
        for r in rows:
            if len(r) <= i_vph:
                continue
            try:
                vph = float(r[i_vph])
            except ValueError:
                vph = None
            out.append((r[i_platform], r[i_geo], r[1], vph))
        return out

    def known_ids(self):
        return {(r[2], r[1]) for r in self.b.rows(TAB_POSTS) if len(r) > 2}

    def append_posts(self, rows):
        self.b.append(TAB_POSTS, rows)

    def append_anomalies(self, rows):
        self.b.append(TAB_ANOMALIES, rows)

    def log(self, rows):
        self.b.append(TAB_LOG, rows)
