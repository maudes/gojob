"""Only this computer's own pages may use the API: no other web site, and no other host name.

Through the web app the backend sees Host = its own address, x-forwarded-host = what the browser asked for,
and Origin = the page that sent the request (browsers leave it out on a same-origin GET)."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from gojob.api import app
from gojob.store import read_db

PROXY = {"host": "127.0.0.1:8000", "x-forwarded-host": "localhost:3210"}
BANK = '{"text": "' + "A story about shipping a connected device with partners. " * 3 + '"}'


@pytest.fixture
def client():
    return TestClient(app, base_url="http://127.0.0.1:8000", raise_server_exceptions=False)


@pytest.mark.parametrize("origin", ["https://evil.example", "http://localhost:5000", "null"])
def test_another_page_cannot_write(client, origin):
    # text/plain needs no preflight, so the browser would send this without asking first.
    res = client.post("/api/coach/bank", content=BANK, headers={**PROXY, "content-type": "text/plain", "origin": origin})
    assert res.status_code == 403
    assert res.json()["error"]
    assert read_db()["coach"]["storyBank"]["text"] == ""


@pytest.mark.parametrize(
    "headers",
    [
        {"host": "127.0.0.1:8000", "x-forwarded-host": "attacker.example:3210"},  # a rebound name, through the web app
        {"host": "attacker.example:8000"},  # or straight to the backend
        {"host": "127.0.0.1:8000", "x-forwarded-host": "192.168.1.20:3210"},  # another device on the network
    ],
)
def test_another_host_name_cannot_read(client, headers):
    assert client.get("/api/state", headers=headers).status_code == 403


@pytest.mark.parametrize("name", ["localhost:3210", "127.0.0.1:3210", "[::1]:3210"])
def test_the_app_itself_can_read_and_write(client, name):
    headers = {"host": "127.0.0.1:8000", "x-forwarded-host": name}
    assert client.get("/api/state", headers=headers).status_code == 200
    res = client.post("/api/coach/bank", content=BANK, headers={**headers, "content-type": "application/json", "origin": f"http://{name}"})
    assert res.status_code == 200
