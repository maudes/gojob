"""Invented sample output for when there is no API key, so the whole flow can be clicked through."""
from __future__ import annotations

import random

from .text_tools import editable_lines

_HEADS = ["Hearth", "Lumen", "Tide", "Bright", "Quill", "Fern", "Kestrel", "Cedar", "Harbor", "Juniper", "Slate", "Maple", "Orchard", "Beacon", "Copper", "Willow"]
_TAILS = ["line", "fold", "well", "moor", "mere", "ridge", "bay", "stone", "field", "gate"]
_KINDS = ["Robotics", "Energy", "Devices", "Labs", "Systems", "Sensors", "Networks", "Health"]
_FIRST = ["Alex", "Priya", "Jonas", "Maeve", "Tomas", "Ines", "Ravi", "Nora", "Luca", "Hana", "Owen", "Sofia"]
_LAST = ["Rivera", "Walsh", "Becker", "Nair", "Costa", "Lindqvist", "Moreau", "Kovac", "Byrne", "Sato", "Varga", "Ortiz"]


def made_up_company(used: set[str], seed: str | None = None) -> str:
    """A company name not in `used` (lower case). The same seed gives the same name."""
    pick = random.Random(seed) if seed is not None else random.SystemRandom()
    while True:
        name = f"{pick.choice(_HEADS)}{pick.choice(_TAILS)} {pick.choice(_KINDS)}"
        if name.lower() not in used:
            return name


def made_up_person(seed: str) -> str:
    pick = random.Random(seed)
    return f"{pick.choice(_FIRST)} {pick.choice(_LAST)}"

NONE = {"source": "none", "quote": ""}


def _jd(quote: str) -> dict:
    return {"source": "jd", "quote": quote}


def _all_checks(ok: bool = True) -> dict:
    return {"resumeQuotesVerbatim": ok, "jdQuotesVerbatim": True, "noInventedFacts": True, "labelsCorrect": True, "alignedWithProfile": True}


AUDITS = [{"score": s, "checks": _all_checks(), "issues": []} for s in (97, 96, 98, 96, 99)]


def panel(scores: list[float]) -> list[dict]:
    return [
        {"reviewer": r, "score": scores[i], "verdict": "Add an API key to get a real verdict.", "strengths": [], "gaps": []}
        for i, r in enumerate(["ATS", "Recruiter", "Hiring manager"])
    ]


def _sample_changes(resume: str) -> list[dict]:
    """Two sample tracked changes on real sentence or bullet lines of the resume, never on the
    name, contact, section title, employer, job title, date or school lines."""
    lines = [ln for ln in editable_lines(resume) if len(ln.split()) >= 10 and len(ln) < 220 and "[" not in ln]
    out: list[dict] = []
    if len(lines) > 0:
        words = lines[0].split(" ")
        out.append(
            {
                "section": "Resume",
                "find": lines[0],
                "replace": f"{' '.join(words[:3])} [reworded] {' '.join(words[3:])}",
                "reason": "A real run explains which JD requirement this serves.",
                "label": "inference",
            }
        )
    if len(lines) > 1:
        out.append(
            {
                "section": "Resume",
                "find": lines[1],
                "replace": f"{lines[1].rstrip('.;')}, resulting in [X%] improvement",
                "reason": "Outcome missing; replace [X%] with your real number or reject.",
                "label": "needs_confirmation",
            }
        )
    return out


def health(resume: str) -> dict:
    return {
        "roleConflict": {"conflict": False, "reason": "A real run checks whether your roles share a job family."},
        "positioning": {
            "statement": "The resume positions you by technology rather than by product outcome.",
            "closeToTruth": "Close to the experience shown.",
            "closeToTarget": "Target JDs ask for terms the resume does not yet use.",
        },
        "keywords": [
            {"keyword": "Roadmap", "jdCount": 3, "status": "covered", "proof": NONE},
            {"keyword": "Stakeholder management", "jdCount": 3, "status": "terminology_gap", "proof": NONE},
            {"keyword": "A/B testing", "jdCount": 2, "status": "needs_confirmation", "proof": NONE},
        ],
        "changes": _sample_changes(resume),
    }


def jd_analysis(jd_text: str) -> dict:
    return {**_JD_ANALYSIS, "meta": {**_JD_ANALYSIS["meta"], "company": made_up_company(set(), jd_text)}}


_JD_ANALYSIS = {
    "meta": {
        "company": "",
        "title": "Senior Product Manager, Connected Devices",
        "location": "Dublin, Ireland (Hybrid)",
        "oneLine": "Own the roadmap for a smart home device line and its partner integrations.",
    },
    "companyContext": "A real run summarises the company and product from the JD you supplied.",
    "strategy": {"verdict": "yellow", "instruction": "Fine-tune the summary and two bullets, then re-assess."},
    "atsMatch": {"score": 68, "basis": "Add an API key for the reasoning."},
    "recruiterProbability": {"score": 62, "basis": "Rough diagnostic only."},
    "projectedAts": {"score": 81, "basis": "Add an API key for the reasoning."},
    "requirements": [
        {
            "requirement": _jd("5+ years of product management experience with connected hardware"),
            "evidence": NONE,
            "label": "inference",
            "note": "A real run quotes your resume here.",
        },
        {
            "requirement": _jd("Experience running experiments to inform prioritisation"),
            "evidence": NONE,
            "label": "needs_confirmation",
            "note": "No line in the resume shows this yet.",
        },
    ],
    "missingKeywords": [
        {"keyword": "Go-to-market", "whereToAdd": "Summary", "reason": "The JD names it and the resume does not.", "label": "inference"},
        {"keyword": "Experimentation", "whereToAdd": "Do not add yet", "reason": "No resume evidence.", "label": "needs_confirmation"},
    ],
    "profileFit": [
        {"item": "region", "status": "ok", "note": "Matches your profile."},
        {"item": "sponsorship", "status": "unknown", "note": "The JD does not mention sponsorship."},
        {"item": "work_mode", "status": "ok", "note": "Matches your profile."},
        {"item": "full_time", "status": "ok", "note": "Matches your profile."},
    ],
}


def fine_tune(resume: str) -> dict:
    return {
        "headlineTags": ["Connected Devices", "Partner Integrations", "Roadmap"],
        "changes": _sample_changes(resume),
        "bulletOrder": [],
        "additions": [
            {
                "type": "project",
                "suggestion": "Have you run a pricing or packaging experiment you could describe?",
                "basis": "Add an API key for the reasoning.",
                "label": "needs_confirmation",
            }
        ],
    }


REASON_DRAFT = "[A real run writes two or three sentences from your resume and this JD for you to rewrite.]"


def cover_letter(story: str) -> dict:
    if len(story.strip()) < 40:
        return {
            "needsStory": True,
            "storyRequest": "Say in your own words why this company and why this role. The letter opens with it.",
            "coreProblem": {"text": "A real run names the problem this role is there to solve.", "label": "inference"},
            "letter": "",
            "factCheck": [],
        }
    return {
        "needsStory": False,
        "storyRequest": "",
        "coreProblem": {"text": "A real run names the problem this role is there to solve.", "label": "inference"},
        "letter": f"Dear Hiring Team,\n\n{story.strip()}\n\n(A real run writes 250 to 400 words from your story and resume, then lists every claim for you to check.)\n\nKind regards,",
        "factCheck": [{"claim": "Opening story", "label": "confirmed", "proof": {"source": "profile", "quote": "Provided by you"}}],
    }


_INTERVIEW_QUESTIONS = [
    ("Product lead", "Walk me through a product decision where a firmware constraint forced you to change the roadmap. What did you give up?"),
    ("Product lead", "How did factory realities such as yield, test time or lead times change a requirement you wrote?"),
    ("Product lead", "Look at our flow from unboxing to the first automation. What would you change first, and how would you prove it worked?"),
    ("Product lead", "From the outside, where does our product process most need adjusting?"),
    ("Product lead", "A partner changes its certification requirement three weeks before launch. Talk me through your first 48 hours."),
    ("Product lead", "How do you choose between a feature a partner demands and one our data says users need?"),
    ("Product lead", "Which part of our roadmap would you stop investing in, and why?"),
    ("Engineering lead", "How do you write requirements for firmware differently from cloud or app?"),
    ("Designer", "Tell me about a time feasibility and the ideal experience conflicted. Who decided?"),
    ("Peer PM", "Which metric would you add to the device team's dashboard, and which would you remove?"),
    ("QA", "A field issue shows on 2% of devices only. How do you handle it?"),
    ("Product lead", "Why this move now, and what would make you leave after a year?"),
]

_ASKED_BECAUSE = {
    "Product lead": ("They want to see how you decide under constraints.", "Product judgement", "The answer stays general."),
    "Engineering lead": ("They need to know you can work with firmware teams.", "Technical fluency", "Requirements that ignore hardware limits."),
    "Designer": ("They want to hear how you settle design trade-offs.", "Collaboration", "Feasibility always wins without a reason."),
    "Peer PM": ("They check how you measure a product.", "Use of metrics", "Vanity numbers."),
    "QA": ("Field issues are costly in hardware.", "Handling incidents", "No plan for devices already shipped."),
}

INTERVIEW = {
    "riskMap": [
        {
            "requirement": _jd("Experience running experiments to inform prioritisation"),
            "evidence": NONE,
            "likelyQuestion": "Tell me about a decision you changed because of data.",
            "risk": "High, because it is a listed requirement and the resume shows no experiment.",
            "preparation": "Prepare one real decision with the data you used.",
        }
    ],
    "questions": [
        {
            "category": "hiring_manager",
            "interviewer": who,
            "question": q,
            "why": _ASKED_BECAUSE[who][0],
            "mustProve": _ASKED_BECAUSE[who][1],
            "keyElements": ["The constraint", "Options you weighed", "The call you made", "Result"],
            "evidence": NONE,
            "concern": _ASKED_BECAUSE[who][2],
        }
        for who, q in _INTERVIEW_QUESTIONS
    ],
}

def networking(company: str) -> dict:
    person = {**_NETWORKING["targets"][0], "name": made_up_person(company)}
    return {**_NETWORKING, "targets": [person]}


_NETWORKING = {
    "targets": [
        {
            "type": "hiring_manager_or_hr",
            "name": "",
            "title": "Head of Product, Connected Devices",
            "profileUrl": "https://www.linkedin.com/search/results/people/?keywords=Head%20of%20Product%20Connected%20Devices",
            "why": "One level above the role and likely the hiring manager.",
            "messages": [
                {
                    "angle": "Content follower",
                    "text": "Hi [Name], your post on [topic of their recent post] made me rethink how partner certification shapes a device roadmap. You have led connected devices through several ecosystem shifts. I would value your view on where device teams lose the most time today. Would you be open to a 20-minute call in the next two weeks?",
                },
                {
                    "angle": "Quick question",
                    "text": "Hi [Name], I am reaching out cold because your path from [previous role] to leading connected devices stood out. One question I think you can answer in a minute: which partner ecosystem shapes your roadmap the most right now?",
                },
            ],
        }
    ],
    "note": "A real run searches the web for people at the company and returns their names, titles and LinkedIn links.",
}

ONE_PAGER_HTML = (
    '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:system-ui;margin:40px;color:#374151}h1{color:#DC2626}</style></head>'
    "<body><h1>Company one-pager</h1><p>This is placeholder output. Add an API key to generate the researched company one-pager with cited sources.</p></body></html>"
)
