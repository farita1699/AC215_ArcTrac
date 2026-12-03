from fastapi import APIRouter, BackgroundTasks, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from app.api.deps import current_user
from app.core.db import get_db
from app.models import NewsItem, User
from app.schemas import NewsOut
from app.services import news

router = APIRouter(tags=["news"])

PAGE_SIZE = 40


@router.get("/news", response_model=NewsOut)
def list_news(
    background: BackgroundTasks,
    topic: str | None = None,
    _: User = Depends(current_user),
    db: DBSession = Depends(get_db),
):
    """Recent articles, newest first. Answers from the database at once; when what
    is stored has grown old, a refresh from Europe PMC starts after the response."""
    q = select(NewsItem).order_by(NewsItem.published_on.desc().nulls_last(), NewsItem.id.desc())
    if topic:
        q = q.where(NewsItem.topic == topic)
    refreshing = news.is_stale(db)
    if refreshing:
        background.add_task(news.refresh_in_background)
    return NewsOut(
        items=db.scalars(q.limit(PAGE_SIZE)).all(),
        topics=news.topic_labels(),
        refreshed_at=news.refreshed_at(db),
        refreshing=refreshing,
    )
