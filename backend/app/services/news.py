"""Recovery technology news: recent research articles about technology for
shoulder rehabilitation, from Europe PMC (https://europepmc.org, a free, public
index of biomedical literature that includes PubMed).

One search per topic, newest first. Articles are stored in `news_items` and served
from there; GET /news starts a refresh in the background when the stored ones are
older than settings.news_refresh_hours, so no request ever waits for Europe PMC and
the page still works when it cannot be reached. Run a refresh by hand with
`python -m app.services.news`."""

import html
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DBSession

from app.core.config import settings
from app.core.db import SessionLocal
from app.models import NewsItem

log = logging.getLogger(__name__)

SEARCH_URL = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
ARTICLE_URL = "https://europepmc.org/article/MED/{pmid}"
SOURCE = "europepmc"
SUBJECT = '(TITLE_ABS:"rotator cuff" OR TITLE:shoulder) AND TITLE_ABS:rehabilitation'
LOOKBACK_DAYS = 2 * 365
PER_TOPIC = 12
RETRY_AFTER_S = 15 * 60  # after a refresh attempt, wait this long before the next one

TOPICS = [
    {"key": "telerehab", "label": "Remote and app-based rehab",
     "terms": ["telerehabilitation", "tele-rehabilitation", "digital rehabilitation",
               "mobile app", "smartphone", "digital health"]},
    {"key": "motion", "label": "Camera and AI motion tracking",
     "terms": ["pose estimation", "markerless", "motion capture", "motion tracking",
               "artificial intelligence", "machine learning"]},
    {"key": "wearables", "label": "Wearable sensors",
     "terms": ["wearable", "inertial sensor", "inertial measurement"]},
    {"key": "vr", "label": "Virtual reality and games",
     "terms": ["virtual reality", "augmented reality", "exergame", "gamification"]},
    {"key": "robotics", "label": "Robotics",
     "terms": ["robot", "robotic", "exoskeleton"]},
]

TAG_RE = re.compile(r"<[^>]+>")
_refresh_lock = threading.Lock()
_last_attempt = 0.0


def topic_labels() -> list[dict[str, str]]:
    return [{"key": t["key"], "label": t["label"]} for t in TOPICS]


def build_query(topic: dict, since: date) -> str:
    terms = " OR ".join(f'TITLE_ABS:"{term}"' for term in topic["terms"])
    return f"{SUBJECT} AND ({terms}) AND SRC:MED AND FIRST_PDATE:[{since.isoformat()} TO 2099-12-31]"


def clean(text: str | None) -> str | None:
    """Europe PMC returns titles and abstracts with markup (<i>, <h4>...)."""
    if not text:
        return None
    return " ".join(html.unescape(TAG_RE.sub(" ", text)).split()) or None


def parse(result: dict, topic_key: str) -> dict | None:
    """A Europe PMC search result as NewsItem fields; None if it cannot be linked."""
    pmid = str(result.get("pmid") or "").strip()
    title = clean(result.get("title"))
    if not pmid.isdigit() or not title:
        return None
    published = None
    try:
        published = date.fromisoformat(str(result.get("firstPublicationDate") or ""))
    except ValueError:
        pass
    journal = ((result.get("journalInfo") or {}).get("journal") or {}).get("title")
    return {
        "source": SOURCE,
        "external_id": pmid,
        "topic": topic_key,
        "title": title[:1000],
        "journal": (clean(journal) or "")[:300] or None,
        "authors": (clean(result.get("authorString")) or "")[:300] or None,
        "published_on": published,
        "abstract": (clean(result.get("abstractText")) or "")[:4000] or None,
        "url": ARTICLE_URL.format(pmid=pmid),
        "open_access": result.get("isOpenAccess") == "Y",
    }


def fetch(topic: dict, since: date) -> list[dict]:
    """The newest articles for one topic (raw Europe PMC results)."""
    resp = httpx.get(
        SEARCH_URL,
        params={"query": build_query(topic, since), "format": "json", "resultType": "core",
                "pageSize": PER_TOPIC, "sort": "FIRST_PDATE_D desc"},
        timeout=settings.news_timeout_s,
    )
    resp.raise_for_status()
    return (resp.json().get("resultList") or {}).get("result") or []


def refresh(db: DBSession, today: date | None = None) -> int:
    """Fetch every topic and store what is new or changed. Returns how many
    articles were seen. A topic that fails is skipped; the others still update."""
    since = (today or datetime.now(UTC).date()) - timedelta(days=LOOKBACK_DAYS)

    def results_for(topic: dict) -> list[dict]:
        try:
            return fetch(topic, since)
        except (httpx.HTTPError, ValueError) as exc:
            log.warning("news: topic %s not refreshed: %s", topic["key"], type(exc).__name__)
            return []

    # The topics are asked for at the same time: one search can take ten seconds,
    # and the page is waiting. map() keeps the topic order.
    with ThreadPoolExecutor(max_workers=len(TOPICS)) as pool:
        per_topic = list(pool.map(results_for, TOPICS))
    seen: dict[str, dict] = {}
    for topic, results in zip(TOPICS, per_topic, strict=True):
        for result in results:
            item = parse(result, topic["key"])
            if item:
                seen.setdefault(item["external_id"], item)  # first topic that finds it
    if not seen:
        return 0
    existing = {row.external_id: row for row in db.scalars(
        select(NewsItem).where(NewsItem.source == SOURCE, NewsItem.external_id.in_(seen)))}
    now = datetime.now(UTC)
    for external_id, item in seen.items():
        row = existing.get(external_id)
        if row is None:
            db.add(NewsItem(**item, fetched_at=now))
        else:
            for field, value in item.items():
                if field != "topic":  # keep the topic it was first filed under
                    setattr(row, field, value)
            row.fetched_at = now
    db.commit()
    return len(seen)


def refreshed_at(db: DBSession) -> datetime | None:
    latest = db.scalar(select(func.max(NewsItem.fetched_at)))
    return latest.replace(tzinfo=UTC) if latest is not None and latest.tzinfo is None else latest


def is_stale(db: DBSession) -> bool:
    if not settings.news_enabled:
        return False
    if _last_attempt and time.monotonic() - _last_attempt < RETRY_AFTER_S:
        return False  # just tried: do not ask Europe PMC again on every page view
    latest = refreshed_at(db)
    return latest is None or datetime.now(UTC) - latest > timedelta(hours=settings.news_refresh_hours)


def refresh_in_background() -> None:
    """For a BackgroundTask: its own database session, one refresh at a time."""
    global _last_attempt
    if not _refresh_lock.acquire(blocking=False):
        return
    try:
        _last_attempt = time.monotonic()
        with SessionLocal() as db:
            count = refresh(db)
        log.info("news: refreshed, %d articles seen", count)
    except Exception:
        log.exception("news: refresh failed")
    finally:
        _refresh_lock.release()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    from app.core.db import init_db

    init_db()
    with SessionLocal() as session:
        print(f"{refresh(session)} articles seen")
