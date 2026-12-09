"""The gateway: access code, static app, /api proxy and the backend ID token. The backend
and the metadata server are faked with an httpx MockTransport; no network."""

import json

import httpx
import pytest
from starlette.testclient import TestClient

import app as gateway

BACKEND = "https://arctrac-backend-1.us-central1.run.app"
CODE = "open-sesame-42"


class Chunks(httpx.AsyncByteStream):
    """A response body that arrives as a stream, as from the network (a Response built
    with json= or text= is read up front, and the gateway streams what it forwards)."""

    def __init__(self, data: bytes):
        self.data = data

    async def __aiter__(self):
        yield self.data


def streamed(status: int, payload=None, text: str | None = None, headers=None) -> httpx.Response:
    data = text.encode() if text is not None else json.dumps(payload).encode()
    kind = "text/plain" if text is not None else "application/json"
    return httpx.Response(status, stream=Chunks(data),
                          headers={"content-type": kind, "content-length": str(len(data)),
                                   **(headers or {})})


class FakeUpstream:
    """Records every request the gateway makes and answers like the backend and the
    metadata server would."""

    def __init__(self, backend_up=True):
        self.calls: list[httpx.Request] = []
        self.bodies: list[bytes] = []
        self.backend_up = backend_up
        self.tokens = 0

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        body = await request.aread()
        self.calls.append(request)
        self.bodies.append(body)
        if request.url.host == "metadata.google.internal":
            self.tokens += 1
            return streamed(200, text=f"id-token-{self.tokens}\n")
        if not self.backend_up:
            raise httpx.ConnectError("refused", request=request)
        if request.url.path == "/api/v1/health":
            return streamed(200, {"status": "ok", "service": "backend"})
        if request.url.path == "/api/v1/auth/login":
            return httpx.Response(200, stream=Chunks(b"{}"), headers=[
                ("content-type", "application/json"), ("content-length", "2"),
                ("set-cookie", "arctrac_session=tok-1; HttpOnly; Path=/; SameSite=lax"),
                ("set-cookie", "other=1; Path=/")])
        if request.method == "POST" and request.url.path == "/api/v1/sessions":
            return streamed(202, {"id": 7, "status": "queued", "bytes": len(body)},
                            headers={"x-backend": "yes"})
        return streamed(200, {"path": request.url.path, "query": request.url.query.decode()})

    def backend_calls(self):
        return [c for c in self.calls if c.url.host != "metadata.google.internal"]


@pytest.fixture
def static(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<html>ArcTrac app</html>")
    (tmp_path / "assets" / "app.js").write_text("console.log('app')")
    (tmp_path.parent / "secret.txt").write_text("outside the static folder")
    return tmp_path


def make(static, code=CODE, service_auth=False, upstream=None):
    upstream = upstream or FakeUpstream()
    application = gateway.create_app(backend_url=BACKEND, access_code=code,
                                     service_auth=service_auth, static_dir=static,
                                     transport=httpx.MockTransport(upstream))
    return TestClient(application, follow_redirects=False), upstream


def test_without_a_code_the_gate_is_off(static):
    client, upstream = make(static, code="")
    assert client.get("/").text == "<html>ArcTrac app</html>"
    assert client.get("/api/v1/patients/me").json()["path"] == "/api/v1/patients/me"
    assert len(upstream.backend_calls()) == 1


def test_browser_without_the_code_gets_the_code_page(static):
    client, upstream = make(static)
    r = client.get("/sessions/3")
    assert r.status_code == 401
    assert 'action="/access"' in r.text and 'value="/sessions/3"' in r.text
    assert client.get("/assets/app.js").status_code == 401
    assert upstream.calls == []


def test_api_without_the_code_is_refused_and_never_reaches_the_backend(static):
    client, upstream = make(static)
    r = client.post("/api/v1/sessions", files={"video": ("a.mp4", b"x")}, data={"exercise": "flexion"})
    assert r.status_code == 401 and r.json() == {"detail": "access code required"}
    assert client.get("/api/v1/patients/me", headers={"X-Access-Code": "wrong"}).status_code == 401
    assert upstream.calls == []


def test_wrong_code_shows_the_page_again(static):
    client, _ = make(static)
    r = client.post("/access", data={"code": "nope", "next": "/"})
    assert r.status_code == 401 and "not right" in r.text
    assert gateway.COOKIE not in r.cookies


def test_right_code_sets_a_cookie_that_unlocks_everything(static):
    client, upstream = make(static)
    r = client.post("/access", data={"code": f"  {CODE}\r\n", "next": "/sessions/3"})
    assert r.status_code == 303 and r.headers["location"] == "/sessions/3"
    set_cookie = r.headers["set-cookie"]
    assert "HttpOnly" in set_cookie and "SameSite=lax" in set_cookie
    assert CODE not in set_cookie  # an HMAC, never the code itself
    assert r.cookies[gateway.COOKIE] == gateway.cookie_value(CODE)
    assert client.get("/").text == "<html>ArcTrac app</html>"
    assert client.get("/api/v1/progress").status_code == 200
    forwarded = upstream.backend_calls()[0]
    assert "cookie" not in forwarded.headers  # the gateway's cookie stays here


def test_only_the_backends_session_cookie_is_passed_on(static):
    client, upstream = make(static)
    client.post("/access", data={"code": CODE})
    client.cookies.set(gateway.SESSION_COOKIE, "tok-1")
    client.cookies.set("tracker", "abc")
    assert client.get("/api/v1/patients/me").status_code == 200
    assert upstream.backend_calls()[0].headers["cookie"] == "arctrac_session=tok-1"


def test_sign_in_cookies_from_the_backend_reach_the_browser(static):
    client, _ = make(static, code="")
    r = client.post("/api/v1/auth/login", json={"username": "u", "password": "p"})
    assert r.headers.get_list("set-cookie") == [
        "arctrac_session=tok-1; HttpOnly; Path=/; SameSite=lax", "other=1; Path=/"]
    assert r.headers["content-type"] == "application/json" and r.json() == {}


def test_one_browsers_sign_in_is_never_sent_for_another_browser(static):
    """The gateway serves every browser through one HTTP client. That client must not
    remember the session cookie the backend sets at sign-in: it would then send it
    with the next request that has no cookie of its own, signing a stranger in."""
    upstream = FakeUpstream()
    application = gateway.create_app(backend_url=BACKEND, access_code="", static_dir=static,
                                     transport=httpx.MockTransport(upstream))
    first = TestClient(application, follow_redirects=False)
    stranger = TestClient(application, follow_redirects=False)

    first.post("/api/v1/auth/login", json={"username": "u", "password": "p"})
    assert stranger.get("/api/v1/patients/me").status_code == 200
    assert "cookie" not in upstream.backend_calls()[-1].headers

    # A browser with its own session sends that one and nothing from anyone else.
    stranger.cookies.set(gateway.SESSION_COOKIE, "tok-2")
    stranger.get("/api/v1/patients/me")
    assert upstream.backend_calls()[-1].headers["cookie"] == "arctrac_session=tok-2"


def test_cookie_is_secure_behind_https(static):
    client, _ = make(static)
    r = client.post("/access", data={"code": CODE}, headers={"X-Forwarded-Proto": "https"})
    assert "Secure" in r.headers["set-cookie"]


def test_next_cannot_leave_the_site(static):
    client, _ = make(static)
    for target in ("//evil.example", "https://evil.example"):
        r = client.post("/access", data={"code": CODE, "next": target})
        assert r.headers["location"] == "/"


def test_header_code_for_scripts_is_not_forwarded(static):
    client, upstream = make(static)
    r = client.get("/api/v1/sessions?limit=5", headers={"X-Access-Code": CODE})
    assert r.json() == {"path": "/api/v1/sessions", "query": "limit=5"}
    forwarded = upstream.backend_calls()[0]
    assert str(forwarded.url) == f"{BACKEND}/api/v1/sessions?limit=5"
    assert "x-access-code" not in forwarded.headers


def test_code_from_the_environment_ignores_whitespace(static, monkeypatch):
    monkeypatch.setenv("ACCESS_CODE", f"{CODE}\r\n")
    application = gateway.create_app(backend_url=BACKEND, static_dir=static,
                                     transport=httpx.MockTransport(FakeUpstream()))
    client = TestClient(application)
    assert client.get("/api/v1/health", headers={"X-Access-Code": CODE}).status_code == 200


def test_upload_is_streamed_to_the_backend_unchanged(static):
    client, upstream = make(static)
    video = bytes(range(256)) * 4000  # ~1 MB
    r = client.post("/api/v1/sessions", headers={"X-Access-Code": CODE},
                    files={"video": ("clip.mp4", video, "video/mp4")}, data={"exercise": "flexion"})
    assert r.status_code == 202 and r.headers["x-backend"] == "yes"
    forwarded, body = upstream.backend_calls()[0], upstream.bodies[-1]
    assert forwarded.method == "POST"
    assert forwarded.headers["content-type"].startswith("multipart/form-data; boundary=")
    assert video in body and b'name="exercise"' in body
    assert r.json()["bytes"] == len(body) == int(forwarded.headers["content-length"])


def test_get_is_forwarded_without_a_body(static):
    client, upstream = make(static)
    client.get("/api/v1/patients/me", headers={"X-Access-Code": CODE})
    forwarded = upstream.backend_calls()[0]
    assert upstream.bodies[-1] == b""
    assert "transfer-encoding" not in forwarded.headers


def test_backend_calls_carry_a_cached_id_token(static):
    client, upstream = make(static, service_auth=True)
    for _ in range(2):
        client.get("/api/v1/patients/me", headers={"X-Access-Code": CODE,
                                                   "Authorization": "Bearer from-the-browser"})
    meta = [c for c in upstream.calls if c.url.host == "metadata.google.internal"]
    assert len(meta) == 1  # reused, not fetched per request
    assert meta[0].headers["metadata-flavor"] == "Google"
    assert meta[0].url.params["audience"] == BACKEND
    for call in upstream.backend_calls():
        assert call.headers["authorization"] == "Bearer id-token-1"  # the browser's is replaced


def test_static_files_and_spa_routes(static):
    client, _ = make(static, code="")
    assert client.get("/assets/app.js").text == "console.log('app')"
    assert client.get("/record").text == "<html>ArcTrac app</html>"
    r = client.get("/%2e%2e/secret.txt")
    assert "outside" not in r.text  # never a file above the static folder


def test_hashed_assets_are_kept_for_good_and_the_page_is_checked_each_time(static):
    client, _ = make(static, code="")
    assert client.get("/assets/app.js").headers["cache-control"] == "max-age=31536000, immutable"
    # index.html names the current assets, so a stale copy would miss a release.
    for path in ("/", "/record", "/index.html"):
        assert client.get(path).headers["cache-control"] == "no-cache"


def test_the_page_is_not_sent_again_to_a_browser_that_has_it(static):
    client, _ = make(static, code="")
    first = client.get("/record")
    again = client.get("/record", headers={"if-none-match": first.headers["etag"]})
    assert again.status_code == 304 and again.content == b""
    assert again.headers["etag"] == first.headers["etag"]
    assert again.headers["cache-control"] == "no-cache"
    (static / "index.html").write_text("<html>ArcTrac app, next release</html>")
    changed = client.get("/record", headers={"if-none-match": first.headers["etag"]})
    assert changed.status_code == 200 and "next release" in changed.text


def test_pose_model_is_downloaded_once_even_across_releases(static):
    import os

    (static / "models").mkdir()
    (static / "mediapipe" / "wasm").mkdir(parents=True)
    model = static / "models" / "pose_landmarker_full.task"
    model.write_bytes(b"model-bytes")
    (static / "mediapipe" / "wasm" / "vision_wasm_internal.wasm").write_bytes(b"\0asm")
    client, _ = make(static, code="")
    first = client.get("/models/pose_landmarker_full.task")
    assert first.content == b"model-bytes" and first.headers["cache-control"] == "no-cache"
    tag = first.headers["etag"]
    assert client.get("/mediapipe/wasm/vision_wasm_internal.wasm").headers["etag"] != tag

    # A new image has the same file with a new modification time: still the same
    # tag, so the phone keeps its copy. Proxies that compress mark the tag weak.
    os.utime(model, (1_800_000_000, 1_800_000_000))
    for held in (tag, f"W/{tag}", f'"something-else", {tag}'):
        again = client.get("/models/pose_landmarker_full.task", headers={"if-none-match": held})
        assert again.status_code == 304 and again.content == b"" and again.headers["etag"] == tag

    # A different model is a different tag and is sent in full.
    model.write_bytes(b"other-bytes")
    new = client.get("/models/pose_landmarker_full.task", headers={"if-none-match": tag})
    assert new.status_code == 200 and new.content == b"other-bytes" and new.headers["etag"] != tag


def test_health_needs_no_code_and_leaves_the_backend_alone(static):
    # The uptime check calls this every few minutes; touching the backend would keep
    # its (instance-billed) container from ever scaling to zero.
    client, upstream = make(static, service_auth=True)
    r = client.get("/gateway/health")
    assert r.status_code == 200 and r.json() == {"gateway": "ok"}
    assert upstream.calls == []


def test_deep_health_needs_no_code_and_reports_the_backend(static):
    client, _ = make(static, service_auth=True)
    r = client.get("/gateway/health?deep=1")
    assert r.status_code == 200 and r.json() == {"status": "ok", "gateway": "ok"}
    down, _ = make(static, upstream=FakeUpstream(backend_up=False))
    r = down.get("/gateway/health?deep=1")
    assert r.status_code == 503 and r.json()["status"] == "backend unavailable"


def test_unreachable_backend_is_a_502(static):
    client, _ = make(static, upstream=FakeUpstream(backend_up=False))
    r = client.get("/api/v1/patients/me", headers={"X-Access-Code": CODE})
    assert r.status_code == 502 and "ConnectError" in r.json()["detail"]


def test_logout_clears_the_cookie(static):
    client, _ = make(static)
    client.post("/access", data={"code": CODE})
    r = client.get("/access/logout")
    assert r.status_code == 303 and r.headers["location"] == "/access"
    assert f'{gateway.COOKIE}=""' in r.headers["set-cookie"] or "Max-Age=0" in r.headers["set-cookie"]
