# Retrieval evaluation

- Date: 2026-10-12 15:33 UTC
- Embedder: `hash`
- Knowledge base: 564 chunks from 13 sources
- Questions: 28, top-k = 5

| Questions | n | hit@1 | hit@5 | MRR |
|---|---|---|---|---|
| all | 28 | 0.29 | 0.75 | 0.46 |
| clinical wording | 16 | 0.44 | 0.94 | 0.64 |
| patient wording | 12 | 0.08 | 0.50 | 0.23 |

## Per question

| id | question | first correct rank | retrieved sources (best first) |
|---|---|---|---|
| q01 | Is early motion better than delayed motion after arthroscopic rotator cuff repair? | 1 | **chen2015_ijcem**, **chen2015_ijcem**, **chen2015_ijcem**, **chen2015_ijcem**, **chen2015_ijcem** |
| q02 | Does starting exercises early increase the risk of the repaired tendon tearing again? | 3 | correia2022_digital_rct, vandermeijden2012_ijspt, **bmc2023_early_vs_delayed**, aoj2023_stiffness, **thigpen2016_asset** |
| q03 | What are the risk factors for shoulder stiffness after rotator cuff surgery? | 1 | **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness**, **cho2022_stiffness** |
| q04 | Does diabetes make shoulder stiffness after rotator cuff repair more likely? | 2 | mgh_large_massive_protocol, **aoj2023_stiffness**, **aoj2023_stiffness**, **cho2022_stiffness**, vandermeijden2012_ijspt |
| q05 | How reliable are goniometer measurements of shoulder range of motion? | 1 | **muir2010_goniometry**, correia2022_digital_rct, **muir2010_goniometry**, bmc2023_early_vs_delayed, thigpen2016_asset |
| q06 | How much measurement error should we expect when measuring external rotation between two raters? | 3 | correia2022_digital_rct, bmc2023_early_vs_delayed, **muir2010_goniometry**, **muir2010_goniometry**, correia2022_digital_rct |
| q07 | Does a digital home exercise program work as well as conventional physical therapy after rotator cuff repair? | 1 | **correia2022_digital_rct**, **correia2022_digital_rct**, chen2015_ijcem, mgh_large_massive_protocol, yi2015_sports_health |
| q08 | How long do I need to wear the sling with the abduction pillow after surgery? | miss | vandermeijden2012_ijspt, cho2022_stiffness, correia2022_digital_rct, vandermeijden2012_ijspt, correia2022_digital_rct |
| q09 | What extra precautions apply after repair of a large or massive rotator cuff tear? | 1 | **mgh_large_massive_protocol**, **mgh_large_massive_protocol**, chen2015_ijcem, vandermeijden2012_ijspt, vandermeijden2012_ijspt |
| q10 | When should I call my surgeon about fever or numbness after shoulder surgery? | 3 | correia2022_digital_rct, thigpen2016_asset, **mgh_large_massive_protocol**, thigpen2016_asset, thigpen2016_asset |
| q11 | Is continuous passive motion better than manual therapy after rotator cuff repair? | 3 | chen2015_ijcem, chen2015_ijcem, **yi2015_sports_health**, chen2015_ijcem, **yi2015_sports_health** |
| q12 | When can strengthening exercises for the rotator cuff begin after repair? | 1 | **thigpen2016_asset**, **vandermeijden2012_ijspt**, **vandermeijden2012_ijspt**, **thigpen2016_asset**, yi2015_sports_health |
| q13 | How does the repaired tendon heal over the first weeks and months after surgery? | 1 | **vandermeijden2012_ijspt**, aoj2023_stiffness, chen2015_ijcem, **vandermeijden2012_ijspt**, **vandermeijden2012_ijspt** |
| q14 | When can I move from active-assisted to active range of motion exercises? | 2 | bmc2023_early_vs_delayed, **thigpen2016_asset**, **mgh_large_massive_protocol**, muir2010_goniometry, bmc2023_early_vs_delayed |
| q15 | flexion exercise after rotator cuff repair; phase 2; 8 weeks after surgery; range of motion below target; mild pain | 2 | chen2015_ijcem, **mgh_large_massive_protocol**, chen2015_ijcem, **mgh_large_massive_protocol**, **norberg2023_standard_protocol** |
| q16 | external rotation exercise after rotator cuff repair; phase 2; range of motion decreased since last session; moderate pain during exercise | 3 | chen2015_ijcem, chen2015_ijcem, **vandermeijden2012_ijspt**, **vandermeijden2012_ijspt**, **vandermeijden2012_ijspt** |
| p01 | My shoulder feels tight and stuck a few weeks after the operation. Is that normal? | miss | thigpen2016_asset, thigpen2016_asset, thigpen2016_asset, thigpen2016_asset, correia2022_digital_rct |
| p02 | When am I allowed to lift my arm above my head by myself? | 4 | muir2010_goniometry, muir2010_goniometry, yi2015_sports_health, **vandermeijden2012_ijspt**, **vandermeijden2012_ijspt** |
| p03 | How long do I have to keep my arm strapped up in the brace? | miss | vandermeijden2012_ijspt, muir2010_goniometry, correia2022_digital_rct, vandermeijden2012_ijspt, muir2010_goniometry |
| p04 | Is it safer to wait longer before moving my arm so the stitches hold? | 2 | vandermeijden2012_ijspt, **thigpen2016_asset**, correia2022_digital_rct, **thigpen2016_asset**, muir2010_goniometry |
| p05 | Can an app with exercise videos at home replace going to the physio clinic? | 3 | vandermeijden2012_ijspt, vandermeijden2012_ijspt, **correia2022_digital_rct**, vandermeijden2012_ijspt, thigpen2016_asset |
| p06 | I have sugar diabetes. Will my recovery be harder? | 3 | thigpen2016_asset, muir2010_goniometry, **cho2022_stiffness**, muir2010_goniometry, bmc2023_early_vs_delayed |
| p07 | How accurate is it when my therapist checks how far my arm can move? | 3 | vandermeijden2012_ijspt, mgh_large_massive_protocol, **muir2010_goniometry**, correia2022_digital_rct, correia2022_digital_rct |
| p08 | My tear was very big. Do I need to go slower than other people? | miss | correia2022_digital_rct, aoj2023_stiffness, correia2022_digital_rct, bmc2023_early_vs_delayed, correia2022_digital_rct |
| p09 | When can I start using weights or resistance bands? | 1 | **thigpen2016_asset**, **norberg2023_standard_protocol**, **mgh_large_massive_protocol**, correia2022_digital_rct, **thigpen2016_asset** |
| p10 | I have a fever and my fingers feel tingly since the surgery. What should I do? | miss | vandermeijden2012_ijspt, thigpen2016_asset, vandermeijden2012_ijspt, vandermeijden2012_ijspt, thigpen2016_asset |
| p11 | Does a machine that moves my arm for me help more than hands-on therapy? | miss | muir2010_goniometry, muir2010_goniometry, mgh_large_massive_protocol, thigpen2016_asset, correia2022_digital_rct |
| p12 | How many months until the tendon is properly healed? | miss | muir2010_goniometry, correia2022_digital_rct, aoj2023_stiffness, muir2010_goniometry, correia2022_digital_rct |

## Example q01: query -> retrieved context

**Query:** Is early motion better than delayed motion after arthroscopic rotator cuff repair?  
**Phase filter:** phase_2  
**Expected:** bmc2023_early_vs_delayed, chen2015_ijcem, yi2015_sports_health

1. `chen2015_ijcem` p. 1, score 0.714 ✓
   > and demonstrated that delayed motion after arthroscopic rotator cuff repair resulted in higher healing rates and ASES scores than early motion. Alternatively, early motion increased range of motion (ROM) recovery, but also increased the rate of recurrence compared to delayed motion. Keywords: Rehabilitation protocol, arthroscopic rotator cuff …
2. `chen2015_ijcem` p. 6, score 0.679 ✓
   > higher ASES score at 12 months post-operation, compared to early motion (-1.67, 95% CI: -2.79 to -0.55, P = 0.004, I 2 = 0%; Figure 3C). Secondary outcomes External rotation strength at 12 months postoperation: Data pooled from two studies [12, 14] (n = 178 shoulders) revealed no statistical difference between early motion and delayed motion after …
3. `chen2015_ijcem` p. 9, score 0.637 ✓
   > avoid starting rehabilitation too early after arthroscopic rotator cuff repair in order to initi - ate healing and reduce the rate of recurrence. Conclusion In summary, our meta-analysis included data from randomized controlled trials demonstrat - ing that delayed motion following arthroscopic rotator cuff repair resulted in both increased healing …
4. `chen2015_ijcem` p. 2, score 0.603 ✓
   > trial); (“Rotator Cuff/injuries” [Mesh] OR “Rotator Cuff/surgery” [Mesh] OR “Rotator Cuff/therapy” [Mesh]) AND Randomized Controlled Trial [ptyp]. The inclusion criteria were: (1) target population: patients with arthroscop - ic rotator cuff repair; (2) intervention: early motion with rehabilitation exercises immedi - ately following arthroscopic …
5. `chen2015_ijcem` p. 5, score 0.556 ✓
   > Figure 2. Forest plots showing the development of external rotation from pre-operation to (A) 3 months, (B) 6 months, and (C) 12 months post-operation of early motion and delayed motion for rehabilitation after arthroscopic rotator cuff repair. SD, standard deviation. Figure 3. Forest plots showing the development of forward elevation from …

## Example q15: query -> retrieved context

**Query:** flexion exercise after rotator cuff repair; phase 2; 8 weeks after surgery; range of motion below target; mild pain  
**Phase filter:** phase_2  
**Expected:** mgh_large_massive_protocol, norberg2023_massive_protocol, norberg2023_standard_protocol, thigpen2016_asset, vandermeijden2012_ijspt

1. `chen2015_ijcem` p. 2, score 0.430
   > trial); (“Rotator Cuff/injuries” [Mesh] OR “Rotator Cuff/surgery” [Mesh] OR “Rotator Cuff/therapy” [Mesh]) AND Randomized Controlled Trial [ptyp]. The inclusion criteria were: (1) target population: patients with arthroscop - ic rotator cuff repair; (2) intervention: early motion with rehabilitation exercises immedi - ately following arthroscopic …
2. `mgh_large_massive_protocol` p. 1, score 0.415 ✓
   > • Use of abduction pillow in 30-45 degrees of abduction. Precautions • Do not actively move surgical arm. • No weight bearing through surgical arm. • No passive or active range of motion of shoulder. • No reaching overhead or behind back. • No pushing and pulling. Intervention • Hand, wrist, elbow AROM (no active elbow ROM for 4 weeks if biceps …
3. `chen2015_ijcem` p. 1, score 0.397
   > and demonstrated that delayed motion after arthroscopic rotator cuff repair resulted in higher healing rates and ASES scores than early motion. Alternatively, early motion increased range of motion (ROM) recovery, but also increased the rate of recurrence compared to delayed motion. Keywords: Rehabilitation protocol, arthroscopic rotator cuff …
4. `mgh_large_massive_protocol` p. 2, score 0.385 ✓
   > • Good safety adherence to precautions. • Adequate range of motion gains determined by physical therapist and surgeon: At least 100120 degrees of passive forward elevation, 25-45 degrees of passive external rotation with arm at neutral, 90 degrees passive abduction. • Inflammation and pain controlled. • Compliance with home exercise program. PHASE …
5. `norberg2023_standard_protocol` p. 1, score 0.383 ✓
   > Rehabilitation Protocol Standard Rotator Cuff Repair Frank B. Norberg, MD Kayla Brown, PA-C Office: 952-456-7000 Post-Op Appointments: 1 WEEK, 5 WEEKS, 10 WEEKS, 16 WEEKS PHASE I (WEEKS 0 – 4) PROTECTION PHASE – HOME EXERCISES Immobilization • Sling immobilization with supporting abduction pillow to be worn at all times except for showering and …
