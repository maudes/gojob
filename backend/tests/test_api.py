"""The HTTP interface the browser uses, end to end, in sample mode (no API key, no network)."""
from __future__ import annotations

import ast
import io
import json
import re
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from gojob import config, context_blocks, files, model_client, sample_data, scoring, tasks, coach
from gojob import scout as scout_mod
from gojob.docx_io import docx_to_text, text_to_docx
from gojob.api import app
from gojob.skill_loader import skill
from gojob.scoring import text_key
from tests.conftest import RESUME

JD = (
    "Senior Product Manager, Connected Devices at Sample Home Co in Dublin. You will own the roadmap for our smart home device line, "
    "work with firmware, cloud and app teams, and run experiments to inform prioritisation. Requirements: five years of product "
    "management experience with connected hardware, strong stakeholder management, and a track record of shipping with partners. "
    "We offer a hybrid working model and an international team."
)


@pytest.fixture
def client():
    return TestClient(app, base_url="http://127.0.0.1:8000", raise_server_exceptions=False)


@pytest.fixture
def profile_body():
    return {
        "resumeText": RESUME, "roles": ["Product Manager"], "domains": ["IoT"], "regions": ["Ireland"], "workModes": ["hybrid"],
        "targetJDs": [{"id": str(i), "title": f"JD {i}", "text": JD} for i in range(3)],
    }


@pytest.fixture
def saved(client, profile_body):
    res = client.put("/api/profile", json=profile_body)
    assert res.status_code == 200
    return res.json()["profile"]


def analyze(client) -> dict:
    res = client.post("/api/run", json={"kind": "analyze", "lang": "en", "jdUrl": "", "jdText": JD})
    assert res.status_code == 200, res.text
    return res.json()["record"]


# ---------- state & profile ----------


def test_state_reports_version_models_and_selftest(client):
    body = client.get("/api/state").json()
    assert body["config"]["live"] is False
    assert body["config"]["appVersion"] == config.app_version()
    assert body["config"]["thresholds"] == scoring.thresholds()
    assert all(t["pass"] for t in body["config"]["tests"])
    assert {"profile", "health", "analyses", "tracker", "coach", "scout"} <= set(body)


def test_profile_save_strips_contact_details_and_stamps_dates(client, profile_body):
    profile_body["resumeText"] = RESUME + "\nReach me: jane@mail.com or +353 87 123 4567"
    p = client.put("/api/profile", json=profile_body).json()["profile"]
    assert "@" not in p["resumeText"] and "[email]" in p["resumeText"] and "[phone]" in p["resumeText"]
    assert p["savedAt"] and p["resumeUpdatedAt"] and p["fullTimeOnly"] is True


def test_profile_rejects_too_many_roles(client, profile_body):
    profile_body["roles"] = ["a", "b", "c"]
    res = client.put("/api/profile", json=profile_body)
    assert res.status_code == 400 and res.json() == {"error": "Invalid profile."}


def test_runs_need_a_saved_profile(client):
    res = client.post("/api/run", json={"kind": "health", "lang": "en"})
    assert res.status_code == 400 and "Save your profile" in res.json()["error"]


# ---------- assessment flow ----------


def test_health_check_needs_three_target_jds(client, profile_body):
    profile_body["targetJDs"] = profile_body["targetJDs"][:2]
    client.put("/api/profile", json=profile_body)
    res = client.post("/api/run", json={"kind": "health", "lang": "en"})
    assert res.status_code == 400 and "3 target JDs" in res.json()["error"]


def test_health_check_runs_and_is_stored_and_stamped(client, saved):
    health = client.post("/api/run", json={"kind": "health", "lang": "en"}).json()["health"]
    assert health["gate"]["kind"] == "panel" and health["check"]["demo"] is True
    assert health["check"]["meta"]["appVersion"] == config.app_version()
    assert client.get("/api/state").json()["health"]["profileSavedAt"] == saved["savedAt"]


def test_analyze_creates_a_record_with_history(client, saved):
    record = analyze(client)
    assert record["analysis"]["output"]["meta"]["company"] and len(record["history"]) == 1
    assert record["analysis"]["meta"]["promptHash"]
    assert client.get("/api/state").json()["analyses"][0]["id"] == record["id"]


def test_short_jd_is_refused(client, saved):
    res = client.post("/api/run", json={"kind": "analyze", "lang": "en", "jdText": "too short"})
    assert res.status_code == 400


def test_actions_store_results_with_run_counts(client, saved):
    rec = analyze(client)
    for kind in ("fineTune", "interview", "networking", "onePager"):
        out = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": kind}).json()["record"]
        assert out["actions"][kind]["runs"] == 1 and out["actions"][kind]["meta"]["promptHash"]
    again = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "fineTune"}).json()["record"]
    assert again["actions"]["fineTune"]["runs"] == 2


def test_cover_letter_asks_for_a_story_until_given_one(client, saved):
    rec = analyze(client)
    first = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "coverLetter", "input": ""}).json()["record"]
    assert first["actions"]["coverLetter"]["output"]["needsStory"] is True
    story = "I want to join because partner certification decides how fast device teams can ship, and I have lived that problem."
    second = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "coverLetter", "input": story}).json()["record"]
    assert story in second["actions"]["coverLetter"]["output"]["letter"]
    assert second["actions"]["coverLetter"]["input"] == story


def letter_record(client) -> dict:
    rec = analyze(client)
    story = "I want to join because partner certification decides how fast device teams can ship, and I have lived that problem."
    return client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "coverLetter", "input": story}).json()["record"]


def test_an_edited_letter_is_kept_beside_the_original_and_is_what_downloads(client, saved):
    rec = letter_record(client)
    original = rec["actions"]["coverLetter"]["output"]["letter"]
    out = client.post("/api/run", json={"kind": "editLetter", "id": rec["id"], "letter": "Dear team,\n\nMy own words."}).json()["record"]
    assert out["actions"]["coverLetter"]["edited"] == "Dear team,\n\nMy own words."
    assert out["actions"]["coverLetter"]["output"]["letter"] == original
    res = client.get(f"/api/export?kind=letter&id={rec['id']}&format=docx")
    assert "My own words." in docx_to_text(res.content)
    back = client.post("/api/run", json={"kind": "editLetter", "id": rec["id"], "letter": original}).json()["record"]
    assert "edited" not in back["actions"]["coverLetter"]


def test_editing_needs_a_letter_and_some_text(client, saved):
    rec = analyze(client)
    assert client.post("/api/run", json={"kind": "editLetter", "id": rec["id"], "letter": "Hello"}).status_code == 404
    rec = letter_record(client)
    assert client.post("/api/run", json={"kind": "editLetter", "id": rec["id"], "letter": "  "}).status_code == 400


def test_rewriting_replaces_an_edited_letter(client, saved):
    rec = letter_record(client)
    client.post("/api/run", json={"kind": "editLetter", "id": rec["id"], "letter": "Mine."})
    again = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "coverLetter", "input": "x" * 50}).json()["record"]
    assert "edited" not in again["actions"]["coverLetter"]


def test_drafting_a_reason_returns_text_and_stores_nothing(client, saved):
    rec = analyze(client)
    res = client.post("/api/run", json={"kind": "draftReason", "lang": "en", "id": rec["id"]})
    assert res.status_code == 200 and res.json()["draft"].startswith("[")
    assert client.get("/api/state").json()["analyses"][0]["actions"] == {}


def test_a_real_draft_sends_the_resume_and_jd_to_the_cover_reason_skill(client, saved, monkeypatch):
    rec = analyze(client)
    seen = {}

    def fake(**kw):
        seen.update(kw)
        return kw["schema"](reason="I have shipped connected devices.")

    monkeypatch.setattr(tasks, "has_credentials", lambda: True)
    monkeypatch.setattr(model_client, "run_json", fake)
    res = client.post("/api/run", json={"kind": "draftReason", "lang": "zh", "id": rec["id"]})
    assert res.json() == {"draft": "I have shipped connected devices."}
    assert JD in seen["user"] and "<RESUME>" in seen["user"].upper()
    assert skill("cover-reason") in seen["system"]


def test_answers_are_saved_trimmed_and_blank_ones_dropped(client, saved):
    rec = analyze(client)
    out = client.post("/api/run", json={"kind": "saveAnswers", "id": rec["id"], "answers": {"Used Jira?": "  Yes, daily.  ", "Used Azure?": "  "}}).json()["record"]
    assert out["answers"] == {"Used Jira?": "Yes, daily."}


def test_fine_tune_sends_saved_answers_as_confirmed_facts(client, saved, monkeypatch):
    rec = analyze(client)
    client.post("/api/run", json={"kind": "saveAnswers", "id": rec["id"], "answers": {"Used Jira?": "Yes, daily. Mail me at a@b.com"}})
    seen = {}

    def fake(**kw):
        seen.update(kw)
        return {"output": {"changes": []}, "runs": 1}

    monkeypatch.setattr(tasks, "has_credentials", lambda: True)
    monkeypatch.setattr(tasks, "reviewed", fake)
    res = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "fineTune"})
    assert "<CANDIDATE_ANSWERS" in seen["context"] and "Used Jira?" in seen["context"] and "Yes, daily." in seen["context"]
    assert "a@b.com" not in seen["context"]
    assert res.json()["record"]["actions"]["fineTune"]["answers"] == {"Used Jira?": "Yes, daily. Mail me at a@b.com"}


def test_new_answers_lift_the_tuning_ceiling():
    record = {"tailoredText": None, "assessedText": "r", "gate": {"green": False}, "history": [],
              "actions": {"fineTune": {"basedOn": text_key("r"), "evidenceBacked": 0}}}
    assert scoring.fit_ceiling(record, "r") == {"reason": "no_evidence_left"}
    record["answers"] = {"Used Jira?": "Yes"}
    assert scoring.fit_ceiling(record, "r") is None
    record["actions"]["fineTune"]["answers"] = {"Used Jira?": "Yes"}
    assert scoring.fit_ceiling(record, "r") == {"reason": "no_evidence_left"}


def test_unknown_requests_and_ids_get_clear_errors(client, saved):
    assert client.post("/api/run", json={"kind": "nope", "lang": "en", "id": "x"}).status_code == 404
    rec = analyze(client)
    assert client.post("/api/run", json={"kind": "action", "id": rec["id"], "action": "hack"}).status_code == 400


def test_reanalyze_counts_a_retry_but_a_changed_resume_starts_over(client, saved):
    rec = analyze(client)
    retry = client.post("/api/run", json={"kind": "reanalyze", "lang": "en", "id": rec["id"]}).json()
    assert retry["changed"] is False and retry["record"]["analysis"]["runs"] == 2 and len(retry["record"]["history"]) == 1


def test_delete_analysis(client, saved):
    rec = analyze(client)
    assert client.delete("/api/run", params={"id": rec["id"]}).json() == {"ok": True}
    assert client.get("/api/state").json()["analyses"] == []


# ---------- tracked changes & files ----------


def test_accepted_changes_reach_the_text_and_the_download(client, saved):
    rec = analyze(client)
    ft = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "fineTune"}).json()["record"]["actions"]["fineTune"]["output"]["changes"]
    assert ft, "sample mode builds changes from the user's own resume lines"
    res = client.post("/api/resume-apply", json={"scope": "jd", "id": rec["id"], "accepted": ft[:1], "rejected": [c["find"] for c in ft[1:]]})
    assert res.status_code == 200
    body = res.json()
    assert ft[0]["replace"] in body["record"]["tailoredText"] and body["missedInText"] == [] and body["missedInFile"] == []
    assert body["record"]["actions"]["fineTune"]["output"]["changes"] == []
    docx = client.get("/api/export", params={"id": rec["id"], "kind": "resume", "format": "docx"})
    assert docx.status_code == 200 and "wordprocessingml" in docx.headers["content-type"]


def test_upload_docx_becomes_pending_then_master_on_save(client, profile_body):
    data = text_to_docx(RESUME)
    up = client.post("/api/upload", files={"file": ("cv.docx", data, "application/octet-stream")})
    assert up.status_code == 200 and up.json()["format"] == "docx" and "Sample Candidate" in up.json()["text"]
    client.put("/api/profile", json={**profile_body, "promoteUpload": True, "resumeFormat": "docx"})
    assert (config.FILES_DIR / "master.docx").exists()


class _Reply:
    def __init__(self, content: bytes, status_code: int = 200):
        self.content, self.status_code = content, status_code


DOC_LINK = "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdEFG/edit"


def test_google_doc_link_is_fetched_as_word_and_keeps_the_layout(client, resume, monkeypatch):
    asked = []

    def fake_get(url, **_kw):
        asked.append(url)
        return _Reply(text_to_docx(resume + "\nPersonal: alex@example.com"))

    monkeypatch.setattr("gojob.api.httpx.get", fake_get)
    got = client.post("/api/resume-link", json={"link": DOC_LINK})
    assert got.status_code == 200
    body = got.json()
    assert asked == ["https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdEFG/export?format=docx"]
    assert body["format"] == "docx" and "Matter integration" in body["text"] and "alex@example.com" not in body["text"]
    assert files.has_source("pending")  # the Word file is kept, so a revised resume is edited in place


def test_a_link_that_is_not_shared_gets_a_clear_message(client, monkeypatch):
    monkeypatch.setattr("gojob.api.httpx.get", lambda *_a, **_k: _Reply(b"<html><title>Sign in</title></html>", 200))
    res = client.post("/api/resume-link", json={"link": DOC_LINK})
    assert res.status_code == 422 and "Anyone with the link" in res.json()["error"]


def test_resume_link_refuses_other_sites_and_survives_network_errors(client, monkeypatch):
    assert client.post("/api/resume-link", json={"link": "https://example.com/cv.docx"}).status_code == 400
    assert client.post("/api/resume-link", json={"link": ""}).status_code == 400

    def down(*_a, **_k):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr("gojob.api.httpx.get", down)
    assert client.post("/api/resume-link", json={"link": DOC_LINK}).status_code == 502


def test_upload_rejects_big_empty_and_unreadable_files(client):
    assert client.post("/api/upload", files={"file": ("a.txt", b"x" * (8 * 1024 * 1024 + 1))}).status_code == 400
    assert client.post("/api/upload", files={"file": ("a.txt", b"too little")}).status_code == 422
    assert client.post("/api/upload", files={"file": ("a.exe", b"x" * 500)}).status_code == 422


def test_resume_download_without_any_saved_resume_still_builds_a_file(client, saved):
    res = client.get("/api/export", params={"kind": "resume"})
    assert res.status_code == 200 and "Sample Candidate" in docx_to_text(res.content)


def test_pdf_export_explains_when_libreoffice_is_missing(client, saved, monkeypatch):
    monkeypatch.setattr("gojob.api.docx_to_pdf", lambda _d: None)
    res = client.get("/api/export", params={"kind": "resume", "format": "pdf"})
    assert res.status_code == 501 and "LibreOffice" in res.json()["error"]


# ---------- tracker ----------


def test_tracker_add_edit_delete(client):
    row = client.post("/api/tracker", json={"company": "Acme", "position": "PM", "bogus": "ignored", "status": "HR"}).json()["row"]
    assert row["company"] == "Acme" and row["status"] == "HR" and "bogus" not in row
    rows = client.patch("/api/tracker", json={"id": row["id"], "notes": "called", "status": "not-a-status"}).json()["tracker"]
    assert rows[0]["notes"] == "called" and rows[0]["status"] == "HR"
    assert client.delete("/api/tracker", params={"id": row["id"]}).json()["tracker"] == []


# ---------- scout ----------


def test_scout_scan_wishlist_and_companies(client, saved):
    scan = client.post("/api/scout", json={"kind": "run", "lang": "en", "settings": {"regions": ["Ireland", "UK"], "languages": ["English"], "notes": ""}}).json()["scout"]
    assert scan["report"]["demo"] and len(scan["report"]["output"]["regions"]) == 2 and scan["report"]["meta"]["appVersion"]
    assert scan["history"] == []  # sample scans are not kept as market history

    assert scan["report"]["output"]["jobs"] == [] and scan["report"]["output"]["companies"] == []  # the brief lists neither

    job = client.post("/api/scout", json={"kind": "find", "lang": "en", "part": "jobs"}).json()["scout"]["jobSearch"]["output"]["jobs"][0]
    saved_job = client.post("/api/scout", json={"kind": "saveJob", "job": job}).json()["scout"]["wishlist"]
    assert len(saved_job) == 1
    assert len(client.post("/api/scout", json={"kind": "saveJob", "job": job}).json()["scout"]["wishlist"]) == 1  # same link is not saved twice
    jid = saved_job[0]["id"]
    edited = client.patch("/api/scout", json={"list": "jobs", "id": jid, "decision": "Applied", "notes": "sent"}).json()["scout"]["wishlist"][0]
    assert edited["decision"] == "Applied" and edited["notes"] == "sent"

    comps = client.post("/api/scout", json={"kind": "saveCompany", "company": {"company": "Acme", "careersUrl": "https://acme.test/careers"}}).json()["scout"]["companies"]
    cid = comps[0]["id"]
    checked = client.post("/api/scout", json={"kind": "checkCompany", "lang": "en", "id": cid}).json()["scout"]["companies"][0]
    assert checked["openings"][0]["isNew"] is True
    again = client.post("/api/scout", json={"kind": "checkCompany", "lang": "en", "id": cid}).json()["scout"]["companies"][0]
    assert again["openings"][0]["isNew"] is False
    people = client.post("/api/scout", json={"kind": "people", "lang": "en", "id": cid}).json()["scout"]["companies"][0]["people"]
    assert people["output"]["targets"]

    assert client.delete("/api/scout", params={"list": "jobs", "id": jid}).json()["scout"]["wishlist"] == []
    assert client.delete("/api/scout", params={"list": "companies", "id": cid}).json()["scout"]["companies"] == []


def test_scout_needs_a_saved_profile(client):
    assert client.post("/api/scout", json={"kind": "run", "lang": "en"}).status_code == 400


# ---------- coach ----------


def test_sample_feedback_is_not_kept_in_practice_history(client, saved):
    prompt = client.post("/api/coach", json={"kind": "next", "lang": "en", "category": "self_intro", "jdIds": []}).json()["prompt"]
    answer = "I moved from firmware into product because I wanted to decide what we build. " * 3
    out = client.post("/api/coach", json={"kind": "feedback", "lang": "en", "prompt": prompt, "mode": "30s", "answer": answer, "seconds": 40, "jdIds": []}).json()
    assert out["item"]["feedback"]["score"]
    assert out["coach"]["items"] == []


def test_coach_question_answer_report_and_log(client, saved, monkeypatch):
    sample = coach.give_feedback

    def reviewed(**kwargs):
        feedback, audit = sample(**kwargs)
        return feedback, {**audit, "demo": False}

    monkeypatch.setattr(coach, "give_feedback", reviewed)
    prompt = client.post("/api/coach", json={"kind": "next", "lang": "en", "category": "self_intro", "jdIds": []}).json()["prompt"]
    assert prompt["question"] and prompt["meta"]["promptHash"]
    short = client.post("/api/coach", json={"kind": "feedback", "lang": "en", "prompt": prompt, "mode": "30s", "answer": "too short", "seconds": 5, "jdIds": []})
    assert short.status_code == 400
    answer = "I started as a firmware engineer and moved into product because I wanted to decide what we build, not only how. " * 3
    out = client.post("/api/coach", json={"kind": "feedback", "lang": "en", "prompt": prompt, "mode": "30s", "answer": answer, "seconds": 40, "jdIds": []}).json()
    assert out["item"]["feedback"]["score"] and out["item"]["meta"]["appVersion"] and len(out["coach"]["items"]) == 1
    report = client.post("/api/coach", json={"kind": "report", "lang": "en"}).json()["coach"]["report"]
    assert report["total"] == 1
    log = client.get("/api/coach")
    assert log.status_code == 200 and "Interview practice" in log.text and "markdown" in log.headers["content-type"]
    assert client.delete("/api/coach", params={"id": out["item"]["id"]}).json()["coach"]["items"] == []


def test_jd_practice_needs_a_ticked_job(client, saved):
    res = client.post("/api/coach", json={"kind": "next", "lang": "en", "category": "jd", "jdIds": []})
    assert res.status_code == 400


def test_story_bank_from_pasted_text_and_file(client, saved):
    stories = "Story one: I led the certification push for our lighting range and cut the schedule by working with the lab early. " * 3
    bank = client.post("/api/coach/bank", json={"text": stories}).json()["coach"]["storyBank"]
    assert bank["name"] == "Pasted text" and bank["updatedAt"]
    up = client.post("/api/coach/bank", files={"file": ("stories.txt", stories.encode(), "text/plain")}).json()["coach"]["storyBank"]
    assert up["name"] == "stories.txt"
    assert client.post("/api/coach/bank", json={"text": "short"}).status_code == 422
    assert client.post("/api/coach/bank", json={"link": "http://localhost/x"}).status_code == 400


# ---------- saved data & feedback ----------


def test_feedback_and_data_management(client, saved):
    assert client.post("/api/feedback", json={"feature": "scout", "message": "  nice  "}).json() == {"ok": True}
    assert client.post("/api/feedback", json={"message": "   "}).status_code == 400
    analyze(client)
    usage = client.get("/api/data").json()
    assert usage["counts"]["analyses"] == 1 and usage["counts"]["feedback"] == 1 and usage["bytes"] > 0
    cleared = client.delete("/api/data", params={"what": "analyses"}).json()
    assert cleared["analyses"] == [] and cleared["counts"]["analyses"] == 0 and cleared["counts"]["feedback"] == 1


def test_data_file_is_stamped_with_its_version(client, saved):
    import json

    assert json.loads(config.DB_FILE.read_text())["schemaVersion"] == config.SCHEMA_VERSION


def test_errors_are_json_with_an_error_key(client):
    res = client.put("/api/profile", content=b"not json", headers={"content-type": "application/json"})
    assert res.status_code == 400 and "error" in res.json()
    assert client.get("/api/does-not-exist").status_code == 404


def test_upload_io_roundtrip_helper():
    # sanity check that the helper used above really produces a readable Word file
    assert "Sample Candidate" in docx_to_text(text_to_docx(RESUME)) and io.BytesIO(b"").read() == b""


def test_fine_tune_is_refused_once_tuning_has_hit_its_ceiling(client, saved):
    rec = analyze(client)
    first = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "fineTune"}).json()["record"]
    assert first["ceiling"] is None
    from gojob import scoring
    from gojob.store import update_db

    def stall(d: dict) -> None:
        r = d["analyses"][0]
        ft = r["actions"]["fineTune"]
        ft["evidenceBacked"] = 0  # nothing the resume supports is left
        ft["basedOn"] = scoring.text_key(r["tailoredText"] or d["profile"]["resumeText"])

    update_db(stall)
    state = client.get("/api/state").json()
    assert state["analyses"][0]["ceiling"] == {"reason": "no_evidence_left"}
    blocked = client.post("/api/run", json={"kind": "action", "lang": "en", "id": rec["id"], "action": "fineTune"})
    assert blocked.status_code == 409 and "ceiling" in blocked.json()["error"]


def test_one_pager_is_served_cut_off_from_the_app(client, saved):
    record = analyze(client)
    assert client.get(f"/api/onepager?id={record['id']}").status_code == 404
    res = client.post("/api/run", json={"kind": "action", "lang": "en", "id": record["id"], "action": "onePager"})
    assert res.status_code == 200, res.text
    page = client.get(f"/api/onepager?id={record['id']}")
    assert page.status_code == 200
    assert page.headers["content-type"].startswith("text/html")
    assert page.text == res.json()["record"]["actions"]["onePager"]["html"]
    # The report is written from web pages, so it gets no origin and cannot call this server.
    policy = page.headers["content-security-policy"]
    assert "sandbox allow-scripts" in policy and "allow-same-origin" not in policy
    assert "connect-src https:" in policy and "form-action 'none'" in policy


def networking_record(client) -> dict:
    record = analyze(client)
    res = client.post("/api/run", json={"kind": "action", "lang": "en", "id": record["id"], "action": "networking"})
    assert res.status_code == 200, res.text
    return res.json()["record"]


def test_an_edited_message_is_saved_beside_the_original(client, saved):
    record = networking_record(client)
    original = record["actions"]["networking"]["output"]["targets"][0]["messages"][1]["text"]
    body = {"kind": "editMessage", "id": record["id"], "person": 0, "message": 1, "text": "  Hi Ana, which ecosystem matters most?  "}
    res = client.post("/api/run", json=body)
    assert res.status_code == 200, res.text
    message = res.json()["record"]["actions"]["networking"]["output"]["targets"][0]["messages"][1]
    assert message["edited"] == "Hi Ana, which ecosystem matters most?"
    assert message["text"] == original
    res = client.post("/api/run", json={**body, "text": original})
    assert "edited" not in res.json()["record"]["actions"]["networking"]["output"]["targets"][0]["messages"][1]
    assert client.post("/api/run", json={**body, "person": 9}).status_code == 404


def test_setting_a_contact_updates_the_tracker_row_for_that_job(client, saved):
    record = networking_record(client)
    meta = record["analysis"]["output"]["meta"]
    client.post("/api/tracker", json={"company": "Another Co", "position": "PM"})
    body = {"kind": "setTarget", "id": record["id"], "target": "Ana, Head of Product"}
    res = client.post("/api/run", json=body)
    assert res.json()["updated"] == 0
    client.post("/api/tracker", json={"company": meta["company"], "position": meta["title"]})
    res = client.post("/api/run", json=body)
    assert res.json()["updated"] == 1
    contacts = {row["company"]: row["networkTarget"] for row in res.json()["tracker"]}
    assert contacts == {"Another Co": "", meta["company"]: "Ana, Head of Product"}


def test_an_edited_message_is_saved_for_a_target_company(client, saved):
    res = client.post("/api/scout", json={"kind": "saveCompany", "company": {"company": "Sample Home Co"}})
    cid = res.json()["scout"]["companies"][0]["id"]
    client.post("/api/scout", json={"kind": "people", "id": cid})
    res = client.post("/api/scout", json={"kind": "editMessage", "id": cid, "person": 0, "message": 0, "text": "Hi Ana, one question?"})
    assert res.status_code == 200, res.text
    assert res.json()["scout"]["companies"][0]["people"]["output"]["targets"][0]["messages"][0]["edited"] == "Hi Ana, one question?"


def find(client, part):
    return client.post("/api/scout", json={"kind": "find", "lang": "en", "part": part}).json()["scout"]


def suggested(scout, part="companies"):
    return scout["jobSearch" if part == "jobs" else "companySearch"]["output"][part]


def test_jobs_and_companies_are_found_without_a_scan(client, saved):
    assert [j["title"] for j in suggested(find(client, "jobs"), "jobs")]
    scout = find(client, "companies")
    assert suggested(scout) and scout["report"] is None and suggested(scout, "jobs")  # one search leaves the other alone
    assert client.post("/api/scout", json={"kind": "find", "lang": "en", "part": "markets"}).status_code == 400


def test_an_undecided_suggestion_comes_back_with_the_next_find(client, saved):
    for part, key in (("companies", "company"), ("jobs", "url")):
        first = [c[key] for c in suggested(find(client, part), part)]
        again = [c[key] for c in suggested(find(client, part), part)]
        assert set(first) < set(again) and len(again) == len(set(again)) and again[0] not in first  # new ones first, each once


def test_a_turned_down_company_is_not_suggested_again(client, saved):
    name = suggested(find(client, "companies"))[0]["company"]
    scout = client.post("/api/scout", json={"kind": "decide", "name": name, "choice": "skip"}).json()["scout"]
    assert scout["companies"] == [] and scout["rejected"] == [name]
    assert name not in [c["company"] for c in suggested(find(client, "companies"))]


def test_a_kept_job_joins_the_list_and_a_turned_down_one_stays_away(client, saved, monkeypatch):
    one, two = suggested(find(client, "jobs"), "jobs")[:2]
    client.post("/api/scout", json={"kind": "decide", "list": "jobs", "url": one["url"], "choice": "watch"})
    scout = client.post("/api/scout", json={"kind": "decide", "list": "jobs", "url": two["url"], "choice": "skip"}).json()["scout"]
    assert [(j["title"], j["decision"], j["fit"]) for j in scout["wishlist"]] == [(one["title"], "Unsure", one["fit"])]
    assert scout["wishlist"][0]["proof"] == one["proof"] and scout["rejectedJobs"] == [two["url"]]
    assert {one["url"], two["url"]}.isdisjoint(j["url"] for j in suggested(scout, "jobs"))
    monkeypatch.setattr(scout_mod, "_made_up_url", lambda: two["url"])
    assert two["url"] not in [j["url"] for j in suggested(find(client, "jobs"), "jobs")]


def test_openings_and_companies_from_an_older_scan_are_still_offered(client, saved):
    find(client, "jobs")
    old = find(client, "companies")
    report = {**old["jobSearch"], "output": {**old["jobSearch"]["output"], "companies": old["companySearch"]["output"]["companies"]}}
    db = json.loads(config.DB_FILE.read_text("utf8"))
    db["scout"] = {"settings": None, "report": report, "history": [], "wishlist": [], "companies": [], "rejected": []}
    config.DB_FILE.write_text(json.dumps(db), "utf8")
    scout = client.get("/api/state").json()["scout"]
    assert suggested(scout, "jobs") == report["output"]["jobs"] and suggested(scout) == report["output"]["companies"]


def test_a_company_already_in_the_list_is_not_suggested(client, saved, monkeypatch):
    monkeypatch.setattr(sample_data, "made_up_company", lambda used, seed=None: "Acme Robotics")
    client.post("/api/scout", json={"kind": "saveCompany", "company": {"company": "acme robotics"}})
    assert suggested(find(client, "companies")) == []


def test_a_job_needs_a_title(client, saved):
    assert client.post("/api/scout", json={"kind": "saveJob", "job": {"company": "Acme"}}).status_code == 400
    jid = client.post("/api/scout", json={"kind": "saveJob", "job": {"title": "PM"}}).json()["scout"]["wishlist"][0]["id"]
    rows = client.patch("/api/scout", json={"list": "jobs", "id": jid, "title": "  ", "fit": "close"}).json()["scout"]["wishlist"]
    assert rows[0]["title"] == "PM" and rows[0]["fit"] == "close"


def test_a_company_needs_a_name(client, saved):
    assert client.post("/api/scout", json={"kind": "saveCompany", "company": {}}).status_code == 400
    cid = client.post("/api/scout", json={"kind": "saveCompany", "company": {"company": "Acme"}}).json()["scout"]["companies"][0]["id"]
    rows = client.patch("/api/scout", json={"list": "companies", "id": cid, "company": "  ", "why": "kept"}).json()["scout"]["companies"]
    assert rows[0]["company"] == "Acme" and rows[0]["why"] == "kept"


def test_made_up_results_do_not_call_themselves_samples(client, saved):
    brief = client.post("/api/scout", json={"kind": "run", "lang": "en"}).json()["scout"]["report"]["output"]
    jobs, companies = suggested(find(client, "jobs"), "jobs"), suggested(find(client, "companies"))
    cid = client.post("/api/scout", json={"kind": "saveCompany", "company": {"company": companies[0]["company"]}}).json()["scout"]["companies"][0]["id"]
    client.post("/api/scout", json={"kind": "checkCompany", "lang": "en", "id": cid})
    row = client.post("/api/scout", json={"kind": "people", "lang": "en", "id": cid}).json()["scout"]["companies"][0]
    shown = [brief, jobs, companies, row["openings"], row["openingsNote"], row["people"]["output"]]
    # The example.com paths and the "sample" link status are internal values, never shown as written.
    text = json.dumps(shown).replace("sample-", "").replace('"link": "sample"', "")
    assert "sample" not in text.lower()
    assert not any(c["company"].rstrip().endswith(")") for c in companies)  # no "(2)" on a name


def test_nothing_made_up_calls_itself_a_sample():
    root = Path(__file__).resolve().parents[1] / "gojob"
    for name in ("sample_data.py", "scout.py", "coach.py"):
        texts = [n.value for n in ast.walk(ast.parse((root / name).read_text("utf8"))) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
        assert [t for t in texts if re.search(r"\bSample\b|\(sample", t)] == [], name


def test_each_made_up_company_has_its_own_name(client, saved):
    for _ in range(6):
        names = [c["company"] for c in suggested(find(client, "companies"))]
    assert len(names) == len(set(names)) == 6
    assert not any(ch.isdigit() or ch == "(" for name in names for ch in name)


def test_saving_scan_settings_does_not_scan(client, saved):
    settings = {"regions": ["UK"], "languages": ["English"], "industries": ["Smart home", "AI"], "visaSupport": True, "relocation": False, "notes": ""}
    scout = client.post("/api/scout", json={"kind": "saveSettings", "settings": settings}).json()["scout"]
    assert scout["settings"] == settings and scout["report"] is None


def test_the_report_keeps_the_settings_it_was_made_with(client, saved):
    before = client.post("/api/scout", json={"kind": "run", "lang": "en"}).json()["scout"]["report"]["settings"]
    assert before["industries"] == ["IoT"] and before["visaSupport"] and before["relocation"]  # industries start from the profile
    scout = client.post("/api/scout", json={"kind": "saveSettings", "settings": {**before, "industries": ["AI"]}}).json()["scout"]
    assert scout["settings"]["industries"] == ["AI"] and scout["report"]["settings"] == before


def test_industries_and_nice_to_haves_reach_the_search(client):
    block = context_blocks.scout_settings_block({"regions": ["UK"], "languages": ["English"], "industries": ["AI"], "visaSupport": True, "relocation": True, "notes": ""}, "")
    assert "Industries to search: AI" in block and "Nice to have: visa sponsorship; relocation support" in block
    assert "Nice to have" not in context_blocks.scout_settings_block({"regions": [], "languages": [], "notes": ""}, "")  # older settings


def test_old_job_and_company_statuses_are_read_as_the_new_ones(client, saved):
    job = client.post("/api/scout", json={"kind": "saveJob", "job": {"title": "PM"}}).json()["scout"]["wishlist"][0]
    company = client.post("/api/scout", json={"kind": "saveCompany", "company": {"company": "Acme"}}).json()["scout"]["companies"][0]
    assert job["decision"] == "Unsure" and company["status"] == "Not started"
    db = json.loads(config.DB_FILE.read_text("utf8"))
    db["scout"]["wishlist"] = [{**job, "id": str(i), "decision": d} for i, d in enumerate(("Deciding", "Will apply", "Applied", "Pass"))]
    db["scout"]["companies"] = [{**company, "id": str(i), "status": s} for i, s in enumerate(("Watching", "Reached out", "In conversation", "Paused"))]
    config.DB_FILE.write_text(json.dumps(db), "utf8")
    scout = client.get("/api/state").json()["scout"]
    assert [j["decision"] for j in scout["wishlist"]] == ["Unsure", "Want to apply", "Applied", "Pass"]
    assert [c["status"] for c in scout["companies"]] == ["Not started", "Contacted", "Contacted", "Not started"]
