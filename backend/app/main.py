import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import auth, chat, guide, news, patients, sessions, therapist
from app.core.config import settings
from app.core.db import init_db
from app.seed import seed

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.seed_on_start:
        seed()  # creates the tables first, then the demo data; safe to repeat
    else:
        init_db()
    yield


app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

api = APIRouter(prefix=settings.api_prefix)


@api.get("/health", tags=["meta"])
def health():
    return {"status": "ok", "service": "backend"}


api.include_router(auth.router)
api.include_router(patients.router)
api.include_router(sessions.router)
api.include_router(guide.router)
api.include_router(chat.router)
api.include_router(news.router)
api.include_router(therapist.router)
app.include_router(api)
