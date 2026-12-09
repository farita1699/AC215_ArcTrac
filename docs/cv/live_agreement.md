# Live coaching against the CV service (REHAB24-6 arm abduction)

Live coaching counts repetitions and judges the movement in the browser while the person moves (`frontend/src/live`). The report of a recording comes from the CV service (`services/cv-pipeline/app`). Both follow the same rules, and both count a repetition as a swing of the arm up and down again, which does not depend on what comes later (`docs/cv/README.md`, "Counting repetitions"). This report replays each video's landmarks through the live tracker. What live coaching records is a set, from the moment its set-up check passes until the set ends, so each set is compared with the service's analysis of the same frames: the two numbers a patient would see for one recording.

- Selection: REHAB24-6 exercise 1 (abduction), 26 videos of 9 subjects, cameras 17, 18; landmarks from the cache of `eval/rehab24_poses.py`, model `full` (sha256 `5134a3aad27a…`, mediapipe 1.1.0), 15.0 frames per second
- Live tracker `live-3`, repetition rule `reps-0.2`, movement checks `checks-0.2`, code git `ba9fd3f-dirty`
- Both sides count with a plan target of 150°: a repetition is a swing of at least 40°
- The same landmarks go to both sides. The browser's own run of the pose model is not part of this comparison.
- Written by `services/cv-pipeline/eval/live_agreement.py` (`make eval-live`); rows in `metrics/live_agreement.json`.

## Headline

*View* is the dataset's label for the camera. Patients are asked to film abduction facing the camera, and the live set-up check does not start on a side view. *Started* = videos in which the set-up check passed at some point (in the picture, joints visible, not side-on, arm at rest for 1.5 s). A *set* runs from there to a pause of 20 s or the end of the video, and has at least one repetition; the columns after it count sets. *Reps exact* and *within 1* compare the two counts with each other; *= labelled* compares each with the repetitions the dataset marks inside the set. *Peak* = the highest repetition. *Matched* = repetitions of the service that the tracker ended within 1.5 s of.

| View | Videos | Started | Sets | Same arm | Reps exact | Reps within 1 | Live reps = labelled | Service reps = labelled | Median |peak diff| ° | Max |peak diff| ° | Matched reps | Mean per-rep |peak diff| ° | Per-rep within 1° |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| all | 26 | 23/26 | 29 | 24/29 | 25/29 | 25/29 | 13/29 | 13/29 | 0.0 | 74.51 | 249/266 | 0.2 | 245/249 |
| front | 9 | 9/9 | 11 | 11/11 | 11/11 | 11/11 | 3/11 | 3/11 | 0.0 | 0.0 | 133/133 | 0.0 | 133/133 |
| oblique | 8 | 8/8 | 8 | 8/8 | 8/8 | 8/8 | 6/8 | 6/8 | 0.0 | 0.0 | 78/78 | 0.0 | 78/78 |
| side | 9 | 6/9 | 10 | 5/10 | 6/10 | 6/10 | 4/10 | 4/10 | 0.0 | 74.51 | 38/55 | 1.34 | 34/38 |

Not started: 3 of 26 videos (3 not facing the camera). For those nothing would have been recorded; the patient would have been told what to change.

## Movement checks

Per check, over the sets: flagged by both, by one side only, or by neither. The live list of a check holds the repetitions it showed in; here a check counts as flagged when it has any.

| Check | Sets | Both | Service only | Live only | Neither | Agree | Not assessed by the service |
|---|---|---|---|---|---|---|---|
| trunk lean | 29 | 0 | 0 | 1 | 28 | 28/29 | 0 |
| shoulder hiking | 29 | 6 | 0 | 0 | 23 | 29/29 | 0 |
| bent elbow | 29 | 4 | 0 | 0 | 25 | 29/29 | 0 |
| uneven reps | 29 | 11 | 4 | 0 | 14 | 25/29 | 1 |
| fast lowering | 29 | 0 | 0 | 0 | 29 | 29/29 | 1 |

## Per set

Reps: live / service / labelled in the set. Peak: live / service.

| Video | Subject | View | Set | From s | To s | Ended by | Arm | Reps | Peak ° | Peak diff ° | Matched | Flagged live | Flagged service |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PM_000_cam17 | 1 | front | 1 | 4.1 | 43.4 | end of video | right / right | 5 / 5 / 5 | 172 / 172 | +0.0 | 5/5 | uneven reps | uneven reps |
| PM_001_cam17 | 1 | front | 1 | 4.5 | 54.9 | pause | right / right | 5 / 5 / 4 | 139 / 139 | +0.0 | 5/5 | none | none |
| PM_001_cam17 | 1 | front | 2 | 56.5 | 100.5 | end of video | right / right | 5 / 5 / 4 | 128 / 128 | +0.0 | 5/5 | shoulder hiking | shoulder hiking |
| PM_002_cam17 | 1 | oblique | 1 | 3.6 | 66.5 | end of video | right / right | 9 / 9 / 9 | 167 / 167 | +0.0 | 9/9 | shoulder hiking | shoulder hiking |
| PM_002_cam18 | 1 | oblique | 1 | 3.8 | 66.5 | end of video | right / right | 9 / 9 / 9 | 129 / 129 | +0.0 | 9/9 | none | none |
| PM_012_cam17 | 2 | front | 1 | 4.1 | 53.1 | pause | right / right | 5 / 5 / 5 | 123 / 123 | +0.0 | 5/5 | none | none |
| PM_012_cam17 | 2 | front | 2 | 54.7 | 80.1 | end of video | right / right | 5 / 5 / 5 | 152 / 152 | +0.0 | 5/5 | uneven reps | uneven reps |
| PM_016_cam17 | 2 | oblique | 1 | 4.3 | 68.1 | end of video | right / right | 10 / 10 / 10 | 169 / 169 | +0.0 | 10/10 | bent elbow, shoulder hiking, uneven reps | bent elbow, shoulder hiking, uneven reps |
| PM_016_cam18 | 2 | oblique | 1 | 4.5 | 68.1 | end of video | right / right | 10 / 10 / 10 | 144 / 144 | +0.0 | 10/10 | none | none |
| PM_023_cam17 | 3 | front | 1 | 1.9 | 56.9 | end of video | right / right | 11 / 11 / 9 | 157 / 157 | +0.0 | 11/11 | uneven reps | uneven reps |
| PM_023_cam18 | 3 | side | 1 | 54.9 | 56.9 | end of video | left / left | 1 / 1 / 0 | 104 / 104 | +0.0 | 1/1 | none | none |
| PM_024_cam17 | 3 | oblique | 1 | 6.2 | 70.1 | end of video | right / right | 10 / 10 / 10 | 180 / 180 | +0.0 | 10/10 | shoulder hiking, uneven reps | shoulder hiking, uneven reps |
| PM_024_cam18 | 3 | oblique | 1 | 6.2 | 70.1 | end of video | right / right | 10 / 10 / 10 | 146 / 146 | +0.0 | 10/10 | none | none |
| PM_032_cam17 | 4 | front | 1 | 21.8 | 98.3 | end of video | right / right | 16 / 16 / 15 | 163 / 163 | +0.0 | 16/16 | uneven reps | uneven reps |
| PM_032_cam18 | 4 | side | 1 | 46.0 | 71.1 | pause | left / right | 1 / 6 / 5 | 103 / 146 | -43.3 | 1/6 | none | uneven reps |
| PM_032_cam18 | 4 | side | 2 | 72.7 | 98.3 | end of video | right / right | 5 / 5 / 5 | 147 / 147 | +0.0 | 5/5 | none | none |
| PM_039_cam17 | 5 | front | 1 | 7.6 | 126.7 | end of video | right / right | 21 / 21 / 19 | 177 / 177 | +0.0 | 21/21 | bent elbow, uneven reps | bent elbow, uneven reps |
| PM_039_cam18 | 5 | side | 1 | 73.1 | 99.3 | pause | left / right | 1 / 5 / 4 | 104 / 140 | -36.6 | 1/5 | none | uneven reps |
| PM_039_cam18 | 5 | side | 2 | 105.5 | 126.7 | end of video | right / right | 5 / 5 / 5 | 123 / 123 | +0.0 | 5/5 | none | none |
| PM_101_cam17 | 6 | oblique | 1 | 1.5 | 43.5 | end of video | right / right | 10 / 10 / 9 | 178 / 178 | +0.0 | 10/10 | none | none |
| PM_101_cam18 | 6 | oblique | 1 | 1.5 | 43.5 | end of video | right / right | 10 / 10 / 9 | 135 / 135 | +0.0 | 10/10 | none | none |
| PM_122_cam17 | 7 | front | 1 | 26.8 | 124.6 | end of video | right / right | 16 / 16 / 15 | 180 / 180 | +0.0 | 16/16 | trunk lean, uneven reps | uneven reps |
| PM_122_cam18 | 7 | side | 1 | 63.2 | 86.5 | pause | left / right | 1 / 6 / 5 | 94 / 168 | -74.5 | 1/6 | none | uneven reps |
| PM_122_cam18 | 7 | side | 2 | 90.6 | 124.6 | end of video | right / right | 5 / 5 / 5 | 149 / 149 | +0.0 | 5/5 | none | none |
| PM_109_cam17 | 8 | front | 1 | 4.4 | 174.1 | end of video | right / right | 21 / 21 / 20 | 179 / 180 | +0.0 | 21/21 | bent elbow, shoulder hiking, uneven reps | bent elbow, shoulder hiking, uneven reps |
| PM_109_cam18 | 8 | side | 1 | 95.5 | 122.9 | pause | left / right | 1 / 4 / 3 | 101 / 133 | -31.5 | 1/4 | none | uneven reps |
| PM_109_cam18 | 8 | side | 2 | 126.1 | 174.1 | end of video | right / right | 7 / 7 / 6 | 125 / 125 | +0.0 | 7/7 | none | none |
| PM_114_cam17 | 9 | front | 1 | 6.7 | 172.2 | end of video | right / right | 23 / 23 / 22 | 174 / 174 | +0.0 | 23/23 | bent elbow, shoulder hiking, uneven reps | bent elbow, shoulder hiking, uneven reps |
| PM_114_cam18 | 9 | side | 1 | 102.5 | 172.2 | end of video | left / right | 11 / 11 / 11 | 153 / 153 | +0.0 | 11/11 | uneven reps | uneven reps |

Videos with no set: PM_000_cam18 (side: not facing the camera), PM_001_cam18 (side: not facing the camera), PM_012_cam18 (side: not facing the camera).

## What this shows, and what it does not

- It shows how far the live numbers are from the report's numbers when both read the same landmarks: the cost of judging the movement while it happens.
- It does not show how well either side measures the true angle; [eval_rehab24.md](eval_rehab24.md) does that for the service.
- It does not include the browser's pose model, the camera or the frame rate of a real device. The end-to-end test `e2e/tests/live.spec.ts` covers that path when it is given a clip.
- The videos are 36 to 165 s long with many repetitions. The app records a live set for at most 120 s; that cap is not applied here.
