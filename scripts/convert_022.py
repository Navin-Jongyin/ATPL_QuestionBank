"""Convert data/022_AGK_Instrumentation.json into the app's question bank format.

Writes data/022_instrumentation_question_bank.json and saves embedded figures to
images/022/. Kept: single-answer multiple choice, multiple select ("select all
that apply"), completed statements (fill in the blanks, shown as dropdowns) and
short answers (typed into a box). The skipped ones are listed when the script runs.

The source file has the correct word for each blank but no wrong choices, so
the dropdown choices for every completed statement are set in BLANK_CHOICES
below. Each blank lists its choices with the correct answer first; the quiz
shuffles them. A completed statement without an entry here is skipped.

Run from the project root:  python3 scripts/convert_022.py
"""

import base64
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "022_AGK_Instrumentation.json"
OUT = ROOT / "data" / "022_instrumentation_question_bank.json"
IMG_DIR = ROOT / "images" / "022"
EXT = {"image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp"}
BLANK = re.compile(r"_{2,}")

# Topic for each question, by syllabus area (code: (name, question ids)).
TOPICS = {
    "022-01": ("Sensors and Instruments",
               [1, 2, 14, 23, 27, 35, 51, 55, 74, 94, 109, 117, 137, 167, 168, 171, 177, 189]),
    "022-02": ("Measurement of Air Data Parameters",
               [5, 6, 11, 17, 24, 34, 39, 42, 47, 48, 53, 57, 72, 82, 85, 99, 108, 113, 114, 118,
                135, 138, 139, 149, 157, 174, 186, 196, 200]),
    "022-03": ("Magnetism – Direct Reading Compass and Flux Valve",
               [9, 16, 91, 92, 112, 132, 160, 182]),
    "022-04": ("Gyroscopic Instruments",
               [3, 8, 59, 73, 76, 80, 105, 134, 144, 162, 169, 170, 197]),
    "022-05": ("Inertial Navigation",
               [54, 67, 70, 89, 151, 154, 156, 166, 180]),
    "022-06": ("Aeroplane: Automatic Flight Control Systems",
               [20, 26, 32, 36, 37, 38, 46, 49, 84, 95, 97, 103, 106, 115, 120, 121, 124, 125, 127,
                130, 133, 142, 150, 152, 158, 163, 173, 181, 192]),
    "022-08": ("Trims – Yaw Damper – Flight Envelope Protection",
               [58, 68, 77, 83, 88, 110, 119, 123, 191, 194]),
    "022-09": ("Autothrust – Automatic Thrust Control System",
               [31, 40, 44, 50, 60, 65, 75, 78, 98, 101, 140, 143, 147, 153, 164, 195]),
    "022-10": ("Communication Systems",
               [12, 62, 100, 111, 136, 159, 179]),
    "022-11": ("Flight Management System (FMS)/Flight Management and Guidance System (FMGS)",
               [7, 13, 28, 29, 52, 63, 87, 96, 128, 129, 141, 146, 155, 161, 165, 175]),
    "022-12": ("Alerting Systems, Proximity Systems",
               [4, 10, 15, 19, 21, 25, 41, 43, 45, 64, 66, 69, 71, 81, 86, 102, 116, 122, 126, 131,
                145, 148, 172, 176, 178, 184, 187, 190, 193, 198, 199]),
    "022-13": ("Integrated Instruments – Electronic Displays",
               [18, 30, 33, 61, 90, 93, 104, 107, 185]),
    "022-14": ("Maintenance, Monitoring and Recording Systems",
               [56, 79, 188]),
    "022-15": ("Digital Circuits and Computers",
               [22, 183]),
}
TOPIC_OF = {qid: (code, name) for code, (name, ids) in TOPICS.items() for qid in ids}

# question id -> one list of choices per blank, correct answer first.
BLANK_CHOICES = {
    137: [
        ["one", "two", "three"],
        ["engine noise/vibration", "fuel consumption", "engine temperature"],
    ],
    156: [
        ["acceleration", "velocity", "distance traveled"],
        ["velocity", "acceleration", "distance traveled"],
        ["distance traveled", "velocity", "acceleration"],
    ],
    163: [
        ["temporarily bypassed", "permanently disengaged", "fully engaged"],
        ["the pilot", "the autopilot", "the flight director"],
        ["control column", "mode control panel", "FMS CDU"],
        [
            "be proportional to those used in manual flight",
            "be larger than those used in manual flight",
            "be made with the trim switches only",
        ],
    ],
    196: [
        ["potentiometer", "thermocouple", "capacitor"],
        ["position", "temperature", "density"],
    ],
}


def completed_statement(q):
    """Return the app item fields for a fill-in-the-blanks question, or None."""
    choices = BLANK_CHOICES.get(q["id"])
    text = " ".join(line.strip() for line in q["question"].strip().splitlines())
    if not choices or len(BLANK.findall(text)) != len(choices):
        return None
    return {
        "type": "fill_blanks",
        "question": BLANK.sub("___", text),
        "options": [],
        "blanks": [{"options": c, "answer": 0} for c in choices],
    }


def main():
    questions = json.loads(SRC.read_text(encoding="utf-8"))["questions"]
    bank, skipped = [], []
    IMG_DIR.mkdir(parents=True, exist_ok=True)

    for q in questions:
        letters = list(q.get("options") or {})
        answers = q.get("correct_answers") or []
        kind = q.get("type")

        if kind == "short_answer":
            if not answers:
                skipped.append(f"{q['id']} ({kind}, no answer)")
                continue
            accepted = [str(a).strip() for a in answers]
            # The unit is whatever answer_text adds around the answer, e.g. "4.06 m/s" -> "m/s".
            text = (q.get("answer_text") or "").strip()
            unit = text.replace(accepted[0], "", 1).strip() if accepted[0] in text else ""
            item = {
                "id": q["id"],
                "type": "short_answer",
                "question": q["question"].strip(),
                "options": [],
                "accepted": accepted,
                "unit": unit,
            }
        elif kind == "completed_statement":
            item = completed_statement(q)
            if not item:
                skipped.append(f"{q['id']} ({kind}, no dropdown choices set)")
                continue
            item = {"id": q["id"], **item}
        else:
            usable = answers and all(a in letters for a in answers) and (
                (kind == "multiple_choice" and len(answers) == 1) or kind == "multiple_select"
            )
            if not usable:
                skipped.append(f"{q['id']} ({kind}, {len(answers)} answers)")
                continue
            item = {
                "id": q["id"],
                "question": q["question"].strip(),
                "options": [q["options"][k].strip() for k in letters],
            }
            if kind == "multiple_select":
                item["type"] = "multiple_select"
                item["answers"] = sorted(letters.index(a) for a in answers)
            else:
                item["answer"] = letters.index(answers[0])

        item["topic"], item["topicName"] = TOPIC_OF.get(q["id"], ("022", "Instrumentation"))
        if q["id"] not in TOPIC_OF:
            print(f"Question {q['id']} has no topic in TOPICS; filed under 022 Instrumentation")

        image = q.get("image")
        if image and image.get("base64"):
            name = f"q{q['id']}.{EXT.get(image.get('mime_type'), 'jpg')}"
            (IMG_DIR / name).write_bytes(base64.b64decode(image["base64"]))
            item["image"] = f"../images/022/{name}"  # relative to the data/ folder

        bank.append(item)

    OUT.write_text(json.dumps(bank, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(bank)} questions to {OUT.relative_to(ROOT)}")
    print(f"Skipped {len(skipped)}: {', '.join(skipped)}")


if __name__ == "__main__":
    main()
