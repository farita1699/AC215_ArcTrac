"""The pose models the UCO evaluation scores: the pretrained ones params.yaml selects
(`uco:` models, yolo, movenet), run as their authors ship them, and one YOLO26-pose
fine-tuned on UCO (params `uco.finetune`, eval/uco_finetune.py), scored only on the
subjects it never saw, in its own section of the report.

MediaPipe Pose Landmarker (lite, full, heavy) is ArcTrac's own model: app/pose.py runs
it in production. The others are scored the same way for comparison, through the
same app/pose.py with only its landmarker swapped (eval/coco_pose.py):

- YOLO26-pose: Ultralytics' newest YOLO (release v8.4.0, January 2026), a person
  detector that also predicts 17 COCO keypoints per person. n, s and m are its three
  smallest sizes; l and x were left out to keep the run to a few hours (by Ultralytics'
  CPU timings l takes ~1.3x and x ~2.6x as long as m, which took 80 min here).
- MoveNet single-pose: Google's 17-keypoint model for one person, Lightning (fast)
  and Thunder (more accurate), from TensorFlow Hub.
- <base>_uco: a YOLO26-pose fine-tuned on UCO (models/finetuned/<base>-pose-uco.pt).
  It is the same network as its base with other weights, so it runs the same way.

Each pretrained file is pinned by sha256, so no other bytes can be scored under a
model's name. A fine-tuned file is not pinned here: every training run makes new bytes,
so its sha256 is the one its run recorded in metrics/uco_finetune.json
(uco_poses.finetune_record), and every landmark file scored under its name must carry it.
YOLO26 (code and weights) is AGPL-3.0: fine for this evaluation on our own machines,
but shipping it in the ArcTrac service would mean releasing the service under the
AGPL or buying an Ultralytics licence. MediaPipe and MoveNet are Apache-2.0."""

from dataclasses import dataclass

MEDIAPIPE_URL = ("https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
                 "pose_landmarker_{m}/float16/1/pose_landmarker_{m}.task")
YOLO_URL = "https://github.com/ultralytics/assets/releases/download/v8.4.0/{m}-pose.pt"
MOVENET_URL = ("https://tfhub.dev/google/lite-model/movenet/singlepose/{m}/tflite/float16/4"
               "?lite-format=tflite")

FAMILIES = {
    "mediapipe": "MediaPipe Pose Landmarker (release 1, float16; Apache-2.0)",
    "yolo": "YOLO26-pose (Ultralytics release v8.4.0; AGPL-3.0)",
    "movenet": "MoveNet single-pose (TensorFlow Hub v4, float16; Apache-2.0)",
}


@dataclass(frozen=True)
class PoseModel:
    name: str  # params.yaml / --model name and landmark-cache folder
    family: str  # a FAMILIES key
    file: str  # under models/, next to its `dvc import-url` pointer (fine-tuned: a stage output)
    url: str  # where that pointer imports it from ("" for a fine-tuned model)
    sha256: str | None  # None for a fine-tuned model: metrics/uco_finetune.json has it
    size: int | None  # bytes; None for a fine-tuned model
    base: str | None = None  # the pretrained model a fine-tuned one starts from

    @property
    def finetuned(self) -> bool:
        return self.base is not None

    @property
    def sources(self) -> tuple[str, ...]:
        """Angle sources the model can be scored on: only MediaPipe estimates 3-D world
        landmarks; YOLO26 and MoveNet give image keypoints only."""
        return ("image", "world") if self.family == "mediapipe" else ("image",)


MODELS = {m.name: m for m in (
    PoseModel("lite", "mediapipe", "pose_landmarker_lite.task", MEDIAPIPE_URL.format(m="lite"),
              "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a", 5777746),
    PoseModel("full", "mediapipe", "pose_landmarker_full.task", MEDIAPIPE_URL.format(m="full"),
              "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1", 9398198),
    PoseModel("heavy", "mediapipe", "pose_landmarker_heavy.task", MEDIAPIPE_URL.format(m="heavy"),
              "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b", 30664242),
    PoseModel("yolo26n", "yolo", "yolo26n-pose.pt", YOLO_URL.format(m="yolo26n"),
              "eb3bb8268828aeaf515cec23a4bfafd793944a86fe9af94ba7823609c14522a9", 7878574),
    PoseModel("yolo26s", "yolo", "yolo26s-pose.pt", YOLO_URL.format(m="yolo26s"),
              "a083adb42303728ae14c4bd6bd56d80da46f82fb2564dbd6f31dcc92ea321646", 24151790),
    PoseModel("yolo26m", "yolo", "yolo26m-pose.pt", YOLO_URL.format(m="yolo26m"),
              "2fbf16367022256a226035695c5c389384c6706e8bb8ab8fcd0e7976f05443c4", 49036866),
    PoseModel("movenet_lightning", "movenet", "movenet_lightning.tflite",
              MOVENET_URL.format(m="lightning"),
              "0fac2226112d0371903ca86e3853cec24ef603a0b2f96f589b180f0ebdd135ab", 4758512),
    PoseModel("movenet_thunder", "movenet", "movenet_thunder.tflite",
              MOVENET_URL.format(m="thunder"),
              "41641538679ec79b07d4101e591dda47d098c09af29607674b2a40b8a3798dd3", 12584128),
    # Static, not added at run time: uco_poses' spawned workers re-import this module.
    *(PoseModel(f"{b}_uco", "yolo", f"finetuned/{b}-pose-uco.pt", "", None, None, base=b)
      for b in ("yolo26n", "yolo26s", "yolo26m")),
)}


def get(name: str) -> PoseModel:
    try:
        return MODELS[name]
    except KeyError:
        raise ValueError(f"unknown pose model {name!r}; known: {', '.join(MODELS)}") from None


def selected(prm: dict) -> list[str]:
    """Every pretrained model params.yaml selects, in report order: MediaPipe, YOLO26,
    MoveNet. These are scored on every selected subject; a fine-tuned model is not."""
    names = [*prm.get("models", []), *(prm.get("yolo") or []), *(prm.get("movenet") or [])]
    if tuned := [m for m in names if m in MODELS and MODELS[m].finetuned]:
        raise ValueError(f"{', '.join(tuned)}: a fine-tuned model is scored only on the subjects "
                         "it never saw, set by uco.finetune, not listed in uco.models, yolo or "
                         "movenet")
    return names


def finetuned_name(prm: dict) -> str | None:
    """The fine-tuned model params `uco.finetune` makes (<base>_uco), or None without it."""
    if not prm.get("finetune"):
        return None
    name = f"{prm['finetune']['base']}_uco"
    if name not in MODELS:
        raise ValueError(f"uco.finetune.base {prm['finetune']['base']!r} has no fine-tuned entry "
                         "in eval/pose_models.py (the YOLO26-pose n, s and m have one)")
    return name
