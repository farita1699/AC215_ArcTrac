from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class NewsItem(Base):
    """A recent research article about rehabilitation technology, fetched from
    Europe PMC (services/news.py). (source, external_id) is unique, so a refresh
    updates an article instead of storing it twice."""

    __tablename__ = "news_items"
    __table_args__ = (UniqueConstraint("source", "external_id", name="uq_news_source_external"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    source: Mapped[str] = mapped_column(String(20))  # europepmc
    external_id: Mapped[str] = mapped_column(String(40))
    topic: Mapped[str] = mapped_column(String(40), index=True)  # services/news.py TOPICS
    title: Mapped[str] = mapped_column(Text)
    journal: Mapped[str | None] = mapped_column(String(300))
    authors: Mapped[str | None] = mapped_column(String(300))
    published_on: Mapped[date | None] = mapped_column(Date, index=True)
    abstract: Mapped[str | None] = mapped_column(Text)
    url: Mapped[str] = mapped_column(String(500))
    open_access: Mapped[bool] = mapped_column(Boolean, default=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
