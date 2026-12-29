"""Canned Studio data for the Apple TV build check: the real shapes, with made-up people,
drives and numbers. Posters come from the film wall fixture (public TMDB links only).

    python make_studio_fixtures.py
"""
import json, math, os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "data")
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def stats(period, days, wall):
    series, d, m, wd = [], 7, 10, 5            # starts Sat, Nov 7
    for i in range(days):
        plays = max(0, int(18 + 16 * math.sin(i * 0.9) + 9 * math.cos(i * 0.37) + (22 if i % 7 == 1 else 0)))
        series.append({"label": str(d), "full": "%s, %s %d" % (DAYS[wd], MONTHS[m], d), "plays": plays,
                       "hours": round(plays * 0.62, 1)})
        d += 1; wd = (wd + 1) % 7
        if d > 30:
            d, m = 1, m + 1
    plays = sum(p["plays"] for p in series)
    heat = [[max(0, int(6 * math.sin((h - 14) / 3.8) + (5 if dw in (0, 6) else 2) + (4 if h >= 19 else 0) - (5 if 2 <= h <= 6 else 0)))
             for h in range(24)] for dw in range(7)]
    heat[0][22] = 16
    people = [("sam", 0.52, "2h ago"), ("mia", 0.24, "5h ago"), ("leo", 0.13, "1d ago"), ("ava", 0.08, "3d ago"), ("kit", 0.03, "1w ago")]
    return {
        "period": period, "empty": False, "plays": plays, "watchHours": round(plays * 0.62, 1), "activeUsers": len(people),
        "filmPlays": int(plays * 0.2), "episodePlays": plays - int(plays * 0.2),
        "series": series, "prev": {"plays": int(plays * 0.9), "watchHours": round(plays * 0.55, 1)},
        "peak": {"streams": 4, "at": "2w ago"}, "heat": heat,
        "byLibrary": [{"name": "TV Shows", "plays": plays - int(plays * 0.2)}, {"name": "Movies", "plays": int(plays * 0.2)}],
        "topUsers": [{"name": n, "plays": int(plays * s), "hours": round(plays * s * 0.62, 1), "last": last} for n, s, last in people],
        "topTitles": [{"title": w["title"], "plays": 60 - i * 9, "type": "movie", "poster": w.get("poster"),
                       "rk": "movie1" if i == 0 else None} for i, w in enumerate(wall[10:16])],
    }


def main():
    wall = json.load(open(os.path.join(OUT, "api_library_kind_movies_sort_added_genre__unwatched_0_start_0_size_60.json"), encoding="utf-8"))["items"]
    pages = {}
    pages["api_studio_sessions"] = {"items": [
        {"id": "s1", "sessionId": "demo1", "title": wall[5]["title"], "sub": str(wall[5].get("year") or ""), "watcher": "sam",
         "device": "Living Room TV", "quality": "1080p", "transcode": False, "pct": 40, "duration": 5700000},
        {"id": "s2", "sessionId": "demo2", "title": wall[9]["title"], "sub": str(wall[9].get("year") or ""), "watcher": "mia",
         "device": "iPad", "quality": "720p", "transcode": True, "pct": 4, "duration": 5360000}]}
    pages["api_studio_storage"] = {"items": [
        {"label": "Drive 1", "used": 13.6, "total": 14.0, "free": 0.4, "offline": False, "forecast": {"trend": "filling", "weeks": 2.0}},
        {"label": "Drive 2", "used": 9.1, "total": 12.0, "free": 2.9, "offline": False, "forecast": {"trend": "steady", "weeks": None}},
        {"label": "Drive 3", "used": 7.5, "total": 14.0, "free": 6.5, "offline": False, "forecast": {"trend": "filling", "weeks": 52.0}},
        {"label": "Drive 4", "used": 7.9, "total": 8.0, "free": 0.1, "offline": False, "forecast": None}]}
    pages["api_studio_vitals"] = {"cpu": 14, "ram": 81, "gpu": {"util": 0}}
    pages["api_studio_services"] = {"items": [{"name": n, "ok": True} for n in ("Plex", "Sonarr", "Radarr", "Downloads")], "up": 4, "total": 4}
    pages["api_studio_downloads"] = {"arr": [
        {"title": "A.Stalled.Show.S02.1080p.WEB", "warn": True, "msg": "No seeders", "pct": 100, "size": "8.0 GB", "instance": "Sonarr"},
        {"title": "A.Stalled.Show.S02.1080p.WEB", "warn": True, "msg": "No seeders", "pct": 100, "size": "8.0 GB", "instance": "Sonarr"},
        {"title": "A.Healthy.Film.2025.2160p.WEB-DL", "warn": False, "msg": "", "pct": 44, "size": "21.4 GB", "instance": "Radarr"},
        {"title": "Another.Show.S01E03.1080p.WEB", "warn": False, "msg": "", "pct": 100, "size": "1.1 GB", "instance": "Sonarr"}]}
    pages["api_studio_requests"] = {"pending": 1, "counts": {"pending": 1, "approved": 6, "available": 21, "total": 28}, "items": [
        {"id": 1, "pending": True, "title": wall[2]["title"], "year": str(wall[2].get("year") or ""), "type": "movie", "by": "sam", "seasons": 0},
        {"id": 2, "pending": False, "title": wall[3]["title"], "year": str(wall[3].get("year") or ""), "type": "movie", "by": "mia", "seasons": 0},
        {"id": 3, "pending": False, "title": wall[4]["title"], "year": str(wall[4].get("year") or ""), "type": "movie", "by": "leo", "seasons": 0}]}
    pages["api_studio_stats_period_30d"] = stats("30d", 30, wall)
    pages["api_studio_stats_period_7d"] = stats("7d", 7, wall)

    for fname, page in pages.items():
        text = json.dumps(page, ensure_ascii=False, separators=(",", ":"))
        for bad in ("/img?", "/thumb?", "192.168.", "my-own-site", "plex.tv"):
            assert bad not in text, (fname, bad)
        open(os.path.join(OUT, fname + ".json"), "w", encoding="utf-8", newline="\n").write(text)
        print("%-40s %6.1f KB" % (fname, len(text) / 1024))


if __name__ == "__main__":
    main()
