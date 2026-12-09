"""ArcTrac's public entry point, the frontend container: it serves the built React app,
asks for the access code, and proxies /api to the backend (docs/DEPLOYMENT.md).

On Cloud Run this is the only public service. The backend is private: each proxied
request carries an ID token for it, minted by the metadata server for this service's
account, so nothing reaches the backend except through here. Without the access code a
browser gets the code page and an API call gets 401.

Settings (environment variables):
  BACKEND_URL    where /api goes (docker compose: http://backend:8000)
  ACCESS_CODE    the code that unlocks the app; empty = no gate (local development).
                 Surrounding whitespace is ignored.
  SERVICE_AUTH   "true" on Cloud Run: add the backend ID token (off locally)
  STATIC_DIR     the built React app (default: dist next to this file)

A browser proves the code once, on the code page; the gateway then sets an HttpOnly
cookie holding an HMAC of the code (never the code itself) for 30 days. Scripts send
the code in an X-Access-Code header instead. GET /gateway/health needs no code: it
reports that the gateway is up, for the uptime check, without touching the backend, so
the backend can still scale to zero (it is billed while an instance runs). Add ?deep=1 to
also check that the backend answers. (Not /healthz: Cloud Run reserves paths ending in
"z". Not /health: that is a page of the React app.)

The access code only opens the door. Who is signed in is the backend's business: its
session cookie (arctrac_session) is the one cookie passed on to it, and its Set-Cookie
headers go back to the browser untouched."""

import contextlib
import hashlib
import hmac
import html
import os
import time
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from starlette.applications import Starlette
from starlette.background import BackgroundTask
from starlette.requests import Request
from starlette.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    RedirectResponse,
    Response,
    StreamingResponse,
)
from starlette.routing import Route

COOKIE = "arctrac_access"
SESSION_COOKIE = "arctrac_session"  # set by the backend at sign-in (backend/app/api/deps.py)
COOKIE_MAX_AGE = 30 * 24 * 3600
HEADER = "x-access-code"
METADATA_IDENTITY_URL = ("http://metadata.google.internal/computeMetadata/v1/instance/"
                         "service-accounts/default/identity")
TOKEN_REUSE_S = 50 * 60
# How long a browser may keep a file of the app without asking again.
# /assets: Vite puts a hash of the content in every name, so a name never changes meaning.
CACHE_FOREVER = "max-age=31536000, immutable"
# Everything else keeps its name between releases (index.html, the pose model and its
# runtime): the browser keeps a copy but asks each time whether it is still current,
# and a 304 answer saves the download.
CACHE_CHECK_FIRST = "no-cache"
# The 24 MB that live coaching loads in the browser (scripts/pose-assets.mjs).
POSE_ASSETS = ("mediapipe/", "models/")
# Not forwarded either way: per-hop headers, and the gateway's own credentials (the
# access cookie and header must not reach the backend; Authorization is replaced). Of
# the browser's cookies only the backend's own session cookie is passed on.
HOP_BY_HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te",
              "trailer", "trailers", "transfer-encoding", "upgrade", "host"}
DROP_REQUEST = HOP_BY_HOP | {"cookie", HEADER, "authorization"}


class NoCookies(CookieJar):
    """A cookie jar that keeps nothing. One HTTP client serves every browser, and by
    default it would remember the session cookie the backend sets at sign-in and send
    it with the next request that has none: a stranger would be signed in as the last
    person who signed in. Cookies travel only in the headers the gateway copies."""

    def extract_cookies(self, response, request) -> None:
        pass

    def set_cookie(self, cookie) -> None:
        pass


def truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in {"1", "true", "yes", "on"}


def cookie_value(code: str) -> str:
    """What the access cookie holds: an HMAC of the code, so the cookie never carries
    the code and changing the code logs everyone out."""
    return hmac.new(code.encode(), b"arctrac-access-v1", hashlib.sha256).hexdigest()


def audience(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}"


PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ArcTrac</title>
<style>
  body {{ font-family: system-ui, sans-serif; background: #f5f7fa; color: #1f2933;
         display: grid; place-items: center; min-height: 100vh; margin: 0; }}
  form {{ background: #fff; padding: 2rem; border-radius: 12px; width: min(22rem, 90vw);
         box-shadow: 0 4px 24px rgba(0, 0, 0, .08); }}
  h1 {{ margin: 0 0 .25rem; font-size: 1.4rem; }}
  p {{ margin: 0 0 1.25rem; color: #52606d; }}
  input {{ width: 100%; box-sizing: border-box; padding: .6rem .75rem; font-size: 1rem;
          border: 1px solid #cbd2d9; border-radius: 8px; }}
  button {{ margin-top: 1rem; width: 100%; padding: .6rem; font-size: 1rem; border: 0;
           border-radius: 8px; background: #2563eb; color: #fff; cursor: pointer; }}
  .error {{ color: #b91c1c; margin: .75rem 0 0; }}
</style></head>
<body><form method="post" action="/access">
  <h1>ArcTrac</h1>
  <p>Enter the access code to continue.</p>
  <input type="password" name="code" autocomplete="current-password" autofocus required
         aria-label="Access code">
  <input type="hidden" name="next" value="{next}">
  <button type="submit">Continue</button>{error}
</form></body></html>
"""


def create_app(backend_url: str | None = None, access_code: str | None = None,
               service_auth: bool | None = None, static_dir: str | Path | None = None,
               transport: httpx.AsyncBaseTransport | None = None) -> Starlette:
    """The gateway; arguments override the environment (tests pass a fake transport)."""
    backend = (backend_url or os.getenv("BACKEND_URL", "http://backend:8000")).rstrip("/")
    code = (access_code if access_code is not None else os.getenv("ACCESS_CODE", "")).strip()
    auth = truthy(os.getenv("SERVICE_AUTH")) if service_auth is None else service_auth
    static = Path(static_dir or os.getenv("STATIC_DIR", Path(__file__).parent / "dist")).resolve()
    expected_cookie = cookie_value(code) if code else ""
    client = httpx.AsyncClient(transport=transport, timeout=httpx.Timeout(300, connect=10),
                               cookies=NoCookies())
    tokens: dict[str, tuple[str, float]] = {}

    def allowed(request: Request) -> bool:
        if not code:
            return True
        header = request.headers.get(HEADER, "").strip()
        if header and hmac.compare_digest(header.encode(), code.encode()):
            return True
        cookie = request.cookies.get(COOKIE, "")
        return bool(cookie) and hmac.compare_digest(cookie.encode(), expected_cookie.encode())

    def page(next_path: str = "/", error: str = "", status: int = 401) -> HTMLResponse:
        if not next_path.startswith("/") or next_path.startswith("//"):
            next_path = "/"  # only same-site paths: no open redirect
        err = f'\n  <p class="error">{html.escape(error)}</p>' if error else ""
        return HTMLResponse(PAGE.format(next=html.escape(next_path, quote=True), error=err),
                            status_code=status)

    async def backend_headers() -> dict[str, str]:
        if not auth:
            return {}
        aud = audience(backend)
        token, fetched = tokens.get(aud, ("", 0.0))
        if not token or time.monotonic() - fetched > TOKEN_REUSE_S:
            r = await client.get(METADATA_IDENTITY_URL, params={"audience": aud},
                                 headers={"Metadata-Flavor": "Google"})
            r.raise_for_status()
            token = r.text.strip()
            tokens[aud] = (token, time.monotonic())
        return {"Authorization": f"Bearer {token}"}

    async def access(request: Request) -> Response:
        if request.method == "GET":
            return page(request.query_params.get("next", "/"), status=200)
        form = await request.form()
        submitted = str(form.get("code", "")).strip()
        next_path = str(form.get("next", "/"))
        if not code or (submitted and hmac.compare_digest(submitted.encode(), code.encode())):
            target = next_path if next_path.startswith("/") and not next_path.startswith("//") else "/"
            resp = RedirectResponse(target, status_code=303)
            if code:
                secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
                resp.set_cookie(COOKIE, expected_cookie, max_age=COOKIE_MAX_AGE, httponly=True,
                                secure=secure, samesite="lax", path="/")
            return resp
        return page(next_path, error="That code is not right.")

    async def logout(_: Request) -> Response:
        resp = RedirectResponse("/access", status_code=303)
        resp.delete_cookie(COOKIE, path="/")
        return resp

    async def health(request: Request) -> Response:
        if not truthy(request.query_params.get("deep")):
            return JSONResponse({"gateway": "ok"})
        try:
            r = await client.get(f"{backend}/api/v1/health", headers=await backend_headers(),
                                 timeout=10)
            ok = r.status_code == 200
        except httpx.HTTPError:
            ok = False
        return JSONResponse({"status": "ok" if ok else "backend unavailable", "gateway": "ok"},
                            status_code=200 if ok else 503)

    async def api(request: Request) -> Response:
        if not allowed(request):
            return JSONResponse({"detail": "access code required"}, status_code=401)
        url = f"{backend}{request.url.path}"
        if request.url.query:
            url += f"?{request.url.query}"
        headers = {k: v for k, v in request.headers.items() if k.lower() not in DROP_REQUEST}
        session = request.cookies.get(SESSION_COOKIE)
        if session:
            headers["cookie"] = f"{SESSION_COOKIE}={session}"
        # Stream a body through (video uploads) only when there is one; a GET goes bodiless.
        has_body = "content-length" in request.headers or "transfer-encoding" in request.headers
        try:
            headers.update(await backend_headers())
            upstream = await client.send(
                client.build_request(request.method, url, headers=headers,
                                     content=request.stream() if has_body else None),
                stream=True)
        except httpx.HTTPError as exc:
            return JSONResponse({"detail": f"backend unreachable: {type(exc).__name__}"},
                                status_code=502)
        resp = StreamingResponse(upstream.aiter_raw(), status_code=upstream.status_code,
                                 background=BackgroundTask(upstream.aclose))
        # Header by header, not as a dict: a response may carry several Set-Cookie lines.
        resp.raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1"))
                            for k, v in upstream.headers.multi_items()
                            if k.lower() not in HOP_BY_HOP]
        return resp

    fingerprints: dict[tuple[str, float, int], str] = {}

    def fingerprint(path: Path, stat: os.stat_result) -> str:
        """An ETag from what is in the file. Starlette's comes from the modification
        time, which changes with every image build: the same model in a new release
        would be downloaded again by every phone."""
        key = (str(path), stat.st_mtime, stat.st_size)
        if key not in fingerprints:
            with path.open("rb") as f:
                fingerprints[key] = f'"{hashlib.file_digest(f, "sha256").hexdigest()[:32]}"'
        return fingerprints[key]

    def file(request: Request, path: Path, rel: str = "") -> Response:
        stat = path.stat()
        if rel.startswith("assets/"):
            return FileResponse(path, stat_result=stat, headers={"cache-control": CACHE_FOREVER})
        headers = {"cache-control": CACHE_CHECK_FIRST}
        if rel.startswith(POSE_ASSETS):
            headers["etag"] = fingerprint(path, stat)
        resp = FileResponse(path, stat_result=stat, headers=headers)
        held = {tag.strip().removeprefix("W/")
                for tag in request.headers.get("if-none-match", "").split(",")}
        if resp.headers["etag"] in held:  # the browser's copy is current
            return Response(status_code=304, headers={"etag": resp.headers["etag"], **headers})
        return resp

    async def spa(request: Request) -> Response:
        if not allowed(request):
            return page(request.url.path)
        rel = request.path_params.get("path", "")
        target = (static / rel).resolve()
        if rel and target.is_file() and target.is_relative_to(static):
            return file(request, target, target.relative_to(static).as_posix())
        return file(request, static / "index.html")  # SPA routing: the app picks the page

    @contextlib.asynccontextmanager
    async def lifespan(_: Starlette):
        yield
        await client.aclose()

    return Starlette(
        routes=[
            Route("/gateway/health", health, methods=["GET"]),
            Route("/access", access, methods=["GET", "POST"]),
            Route("/access/logout", logout, methods=["GET", "POST"]),
            Route("/api/{path:path}", api,
                  methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]),
            Route("/{path:path}", spa, methods=["GET", "HEAD"]),
        ],
        lifespan=lifespan,
    )


app = create_app()
