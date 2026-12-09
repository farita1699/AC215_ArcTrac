"""Fixed content the app shows: the exercise guide, the recovery roadmap and the
official handbooks. Kept here, not in the frontend, so the API serves one reviewed
copy and tests can check it.

Sources:
- Roadmap stages: the ASSET consensus statement in data/literature (thigpen2016_asset),
  whose framework is 2 weeks of strict immobilization, protected passive range of
  motion in weeks 2-6, then restoring active range of motion, and progressive
  strengthening from week 12.
- Coaching cues: the team's movement cards in data/literature/movement_cards
  (drafts, not yet reviewed by a physical therapist).
- Handbook links: checked on 2026-12-02; all are public patient pages."""

from datetime import date

# How each movement check is explained to the patient, with the cue from its card.
MOVEMENT_CUES = {
    "trunk_lean": {
        "title": "Leaning the body",
        "cue": "Stand tall with your weight even on both feet, keep your trunk still, and "
               "lift only as far as the shoulder allows without leaning.",
        "live_cue": "Stand tall. Keep your body still.",
    },
    "shoulder_hiking": {
        "title": "Shrugging the shoulder",
        "cue": "Keep both shoulders level and relaxed, and lift only as high as you can "
               "without the shoulder rising.",
        "live_cue": "Relax your shoulder. Keep it down.",
    },
    "bent_elbow": {
        "title": "Changing the elbow position",
        "cue": "Use the arm position your PT showed you and keep it the same on every "
               "repetition.",
        "live_cue": "Watch your elbow. Keep the arm as your PT showed you.",
    },
    "uneven_reps": {
        "title": "Uneven repetitions",
        "cue": "Move at a steady pace, take a short rest between repetitions, and stop the "
               "set if pain builds instead of pushing through it.",
        "live_cue": None,  # known only once the set is over
    },
    "fast_lowering": {
        "title": "Lowering too fast",
        "cue": "Lower the arm at the same speed you lifted it, for example counting to "
               "three on the way up and three on the way down.",
        "live_cue": "Lower your arm more slowly.",
    },
}

_COMMON_CHECKS = ["trunk_lean", "shoulder_hiking", "bent_elbow", "uneven_reps", "fast_lowering"]

EXERCISE_GUIDE = [
    {
        "exercise": "flexion",
        "name": "Forward raise",
        "clinical_name": "Shoulder flexion",
        "summary": "Raising the arm straight in front of you.",
        "camera": "Stand side-on to the camera, with the exercising arm nearest to it.",
        "steps": [
            "Stand tall with your arm resting at your side.",
            "Raise the arm straight forward and up, as far as your target allows.",
            "Pause for a moment at the top.",
            "Lower the arm slowly back to your side.",
        ],
        "checks": _COMMON_CHECKS,
    },
    {
        "exercise": "abduction",
        "name": "Side raise",
        "clinical_name": "Shoulder abduction",
        "summary": "Raising the arm out to the side.",
        "camera": "Face the camera.",
        "steps": [
            "Stand tall with your arm resting at your side.",
            "Raise the arm straight out to the side, as far as your target allows.",
            "Pause for a moment at the top.",
            "Lower the arm slowly back to your side.",
        ],
        "checks": _COMMON_CHECKS,
    },
    {
        "exercise": "scaption",
        "name": "Diagonal raise",
        "clinical_name": "Scaption (raise in the plane of the shoulder blade)",
        "summary": "Raising the arm between straight ahead and straight out to the side.",
        "camera": "Face the camera.",
        "steps": [
            "Stand tall with your arm resting at your side.",
            ("Raise the arm on a diagonal, about one third of the way from the side "
             "toward the front, as far as your target allows."),
            "Pause for a moment at the top.",
            "Lower the arm slowly back to your side.",
        ],
        "checks": _COMMON_CHECKS,
    },
    {
        "exercise": "external_rotation",
        "name": "Outward rotation",
        "clinical_name": "Shoulder external rotation",
        "summary": "Turning the forearm outward with the elbow at your side.",
        "camera": "Face the camera.",
        "steps": [
            "Stand tall with your elbow bent to a right angle and held at your side.",
            "Turn the forearm outward, away from your body, as far as your target allows.",
            "Pause for a moment.",
            "Bring the forearm slowly back in front of you.",
        ],
        "checks": _COMMON_CHECKS,
    },
]

GUIDE_NOTE = (
    "Only do the exercises your physical therapist prescribed, within the limits they "
    "gave you. The coaching cues are ArcTrac team guidance and have not yet been "
    "reviewed by a physical therapist."
)

ROADMAP_SOURCE = (
    "American Society of Shoulder and Elbow Therapists' consensus statement on "
    "rehabilitation following arthroscopic rotator cuff repair (J Shoulder Elbow Surg, 2016)"
)
ROADMAP_NOTE = (
    "This is a typical framework, not your personal plan. Your surgeon's or physical "
    "therapist's protocol decides your own timing, which also depends on the tear."
)
# to_week None = no end. A stage covers from_week <= week < to_week.
ROADMAP_STAGES = [
    {"key": "immobilization", "title": "Strict immobilization", "from_week": 0, "to_week": 2,
     "summary": "The repair is protected with a period of strict immobilization."},
    {"key": "passive_rom", "title": "Protected passive motion", "from_week": 2, "to_week": 6,
     "summary": "Passive range of motion is introduced in stages: the arm is moved "
                "without using the shoulder's own muscles."},
    {"key": "active_rom", "title": "Restoring active motion", "from_week": 6, "to_week": 12,
     "summary": "Active range of motion is restored: you move the arm with its own "
                "muscles again. This is the motion ArcTrac recordings measure."},
    {"key": "strengthening", "title": "Progressive strengthening", "from_week": 12,
     "to_week": None,
     "summary": "Strengthening begins and is progressed gradually."},
]


def roadmap(surgery_date: date | None, today: date) -> dict:
    """The stages, with the one the patient is in according to their surgery date."""
    weeks = None
    current = None
    if surgery_date is not None and surgery_date <= today:
        weeks = (today - surgery_date).days // 7
        for stage in ROADMAP_STAGES:
            if weeks >= stage["from_week"] and (stage["to_week"] is None or weeks < stage["to_week"]):
                current = stage["key"]
    return {
        "surgery_date": surgery_date,
        "weeks_since_surgery": weeks,
        "current_stage": current,
        "stages": ROADMAP_STAGES,
        "source": ROADMAP_SOURCE,
        "note": ROADMAP_NOTE,
    }


HANDBOOKS = [
    {
        "title": "Rotator Cuff and Shoulder Conditioning Program",
        "publisher": "American Academy of Orthopaedic Surgeons (OrthoInfo)",
        "kind": "Exercise program",
        "url": "https://www.orthoinfo.org/bodypart/shoulder/rotator-cuff-and-shoulder-conditioning-program/",
    },
    {
        "title": "Rotator Cuff Tears: Surgical Treatment Options",
        "publisher": "American Academy of Orthopaedic Surgeons (OrthoInfo)",
        "kind": "Surgery and recovery",
        "url": "https://www.orthoinfo.org/bodypart/shoulder/rotator-cuff-tears-surgical-treatment-options/",
    },
    {
        "title": "Rotator Cuff Tears",
        "publisher": "American Academy of Orthopaedic Surgeons (OrthoInfo)",
        "kind": "About the condition",
        "url": "https://www.orthoinfo.org/bodypart/shoulder/rotator-cuff-tears/",
    },
    {
        "title": "Shoulder surgery - discharge",
        "publisher": "MedlinePlus, U.S. National Library of Medicine",
        "kind": "After surgery",
        "url": "https://medlineplus.gov/ency/patientinstructions/000179.htm",
    },
    {
        "title": "Rotator cuff - self-care",
        "publisher": "MedlinePlus, U.S. National Library of Medicine",
        "kind": "Self-care",
        "url": "https://medlineplus.gov/ency/patientinstructions/000358.htm",
    },
    {
        "title": "Rotator cuff exercises",
        "publisher": "MedlinePlus, U.S. National Library of Medicine",
        "kind": "Exercise program",
        "url": "https://medlineplus.gov/ency/patientinstructions/000357.htm",
    },
    {
        "title": "Rotator Cuff Injuries",
        "publisher": "MedlinePlus, U.S. National Library of Medicine",
        "kind": "About the condition",
        "url": "https://medlineplus.gov/rotatorcuffinjuries.html",
    },
    {
        "title": "Shoulder pain",
        "publisher": "NHS (UK National Health Service)",
        "kind": "Self-care",
        "url": "https://www.nhs.uk/symptoms/shoulder-pain/",
    },
]
