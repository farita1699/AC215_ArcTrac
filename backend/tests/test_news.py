"""Recovery technology news: parsing Europe PMC results, storing them, the API."""

from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from sqlalchemy import delete, select

from app.core.config import settings
from app.models import NewsItem
from app.services import news

API = "/api/v1"


def result(pmid="100", title="A <i>markerless</i> system &amp; the shoulder", day="2026-10-01", **extra):
    return {"pmid": pmid, "title": title, "firstPublicationDate": day,
            "authorString": "Lee A, Park B.", "isOpenAccess": "Y",
            "journalInfo": {"journal": {"title": "J Shoulder Elbow Surg"}},
            "abstractText": "<h4>Background</h4>Recovery   was measured.", **extra}


@pytest.fixture(autouse=True)
def empty_news(db):
    db.execute(delete(NewsItem))
    db.commit()
    news._last_attempt = 0.0


def test_parse_cleans_markup_and_links_to_the_article():
    item = news.parse(result(), "motion")
    assert item["title"] == "A markerless system & the shoulder"
    assert item["abstract"] == "Background Recovery was measured."
    assert item["url"] == "https://europepmc.org/article/MED/100"
    assert item["published_on"] == date(2026, 10, 1) and item["open_access"] is True
    assert item["journal"] == "J Shoulder Elbow Surg" and item["topic"] == "motion"


@pytest.mark.parametrize("bad", [{"pmid": None}, {"pmid": "PMC12"}, {"title": ""}, {"title": "<i></i>"}])
def test_parse_skips_results_it_cannot_link_or_title(bad):
    assert news.parse(result(**bad), "motion") is None


def test_parse_tolerates_missing_optional_fields():
    item = news.parse({"pmid": "5", "title": "Bare"}, "vr")
    assert item["published_on"] is None and item["journal"] is None and item["open_access"] is False


def test_query_names_the_subject_the_topic_terms_and_the_start_date():
    query = news.build_query(news.TOPICS[0], date(2025, 1, 2))
    assert '"rotator cuff"' in query and 'TITLE_ABS:"telerehabilitation"' in query
    assert "FIRST_PDATE:[2025-01-02 TO" in query and "SRC:MED" in query


def test_refresh_stores_each_article_once_and_updates_it_later(db, monkeypatch):
    def fetch(topic, since):
        if topic["key"] == "telerehab":
            return [result("1"), result("2", title="Second")]
        if topic["key"] == "motion":
            return [result("2", title="Second, seen again"), result("3", title="Third")]
        if topic["key"] == "wearables":
            raise httpx.ConnectTimeout("slow")  # one topic failing does not stop the rest
        return []

    monkeypatch.setattr(news, "fetch", fetch)
    assert news.refresh(db) == 3
    rows = {r.external_id: r for r in db.scalars(select(NewsItem))}
    assert set(rows) == {"1", "2", "3"}
    assert rows["2"].topic == "telerehab" and rows["3"].topic == "motion"

    monkeypatch.setattr(news, "fetch", lambda topic, since: (
        [result("1", title="Corrected title")] if topic["key"] == "telerehab" else []))
    assert news.refresh(db) == 1
    db.expire_all()
    assert db.scalar(select(NewsItem).where(NewsItem.external_id == "1")).title == "Corrected title"
    assert len(db.scalars(select(NewsItem)).all()) == 3


def test_refresh_with_no_results_changes_nothing(db, monkeypatch):
    monkeypatch.setattr(news, "fetch", lambda topic, since: [])
    assert news.refresh(db) == 0 and db.scalars(select(NewsItem)).all() == []


def _store(db, pmid, topic, day, fetched_at=None):
    db.add(NewsItem(**news.parse(result(pmid, title=f"Article {pmid}", day=day), topic),
                    fetched_at=fetched_at or datetime.now(UTC)))
    db.commit()


def test_news_lists_newest_first_and_filters_by_topic(patient, db):
    client, _ = patient
    _store(db, "1", "vr", "2026-01-05")
    _store(db, "2", "motion", "2026-06-05")
    _store(db, "3", "vr", "2026-03-05")
    out = client.get(f"{API}/news").json()
    assert [i["title"] for i in out["items"]] == ["Article 2", "Article 3", "Article 1"]
    assert {"key": "vr", "label": "Virtual reality and games"} in out["topics"]
    assert out["refreshing"] is False and out["refreshed_at"]
    assert [i["title"] for i in client.get(f"{API}/news?topic=vr").json()["items"]] == [
        "Article 3", "Article 1"]


def test_stale_news_starts_one_background_refresh(patient, db, monkeypatch):
    client, _ = patient
    calls = []
    monkeypatch.setattr(settings, "news_enabled", True)
    monkeypatch.setattr(news, "refresh_in_background", lambda: calls.append(1))

    assert client.get(f"{API}/news").json()["refreshing"] is True  # nothing stored yet
    _store(db, "1", "vr", "2026-01-05")
    assert client.get(f"{API}/news").json()["refreshing"] is False  # fresh
    old = datetime.now(UTC) - timedelta(hours=settings.news_refresh_hours + 1)
    db.execute(delete(NewsItem))
    _store(db, "2", "vr", "2026-01-05", fetched_at=old)
    assert client.get(f"{API}/news").json()["refreshing"] is True
    assert calls == [1, 1]


def test_a_recent_attempt_is_not_repeated_on_every_page_view(db, monkeypatch):
    monkeypatch.setattr(settings, "news_enabled", True)
    monkeypatch.setattr(news, "refresh", lambda session: 0)  # Europe PMC returned nothing
    assert news.is_stale(db) is True
    news.refresh_in_background()
    assert news.is_stale(db) is False
