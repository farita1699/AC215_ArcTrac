# Retrieval evaluation

- Date: 2026-11-05 22:20 UTC
- Embedder: `vertex`
- Reranker: `vertex:semantic-ranker-default-005`
- Knowledge base: 1263 chunks from 37 sources
- Questions: 39, top-k = 5
- Reranked: 39/39 questions

| Questions | n | Search | hit@1 | hit@5 | MRR |
|---|---|---|---|---|---|
| all | 39 | vector | 0.82 | 0.97 | 0.87 |
| all | 39 | reranked | 0.95 | 1.00 | 0.97 |
| clinical wording | 22 | vector | 0.95 | 1.00 | 0.97 |
| clinical wording | 22 | reranked | 1.00 | 1.00 | 1.00 |
| patient wording | 17 | vector | 0.65 | 0.94 | 0.74 |
| patient wording | 17 | reranked | 0.88 | 1.00 | 0.94 |

Reranking moved the first correct source up for 7 question(s) (q08, p02, p03, p05, p08, p11, p12) and down for 1 (p16).

## Per question

| id | question | first correct rank (vector → reranked) | retrieved sources (best first) |
|---|---|---|---|
| q01 | Is early motion better than delayed motion after arthroscopic rotator cuff repair? | 1 → 1 | **chen2015_ijcem**, **chen2015_ijcem**, **bmc2023_early_vs_delayed**, **bmc2023_early_vs_delayed** |
| q02 | Does starting exercises early increase the risk of the repaired tendon tearing again? | 1 → 1 | **longo2021_retear_rates**, **longo2021_retear_rates**, gao2023_sling_vs_brace, hao2025_early_exercise_immobilization, **yi2015_sports_health** |
| q03 | What are the risk factors for shoulder stiffness after rotator cuff surgery? | 1 → 1 | **cho2022_stiffness**, **cho2022_stiffness**, guo2022_tear_size_stiffness |
| q04 | Does diabetes make shoulder stiffness after rotator cuff repair more likely? | 1 → 1 | **cho2022_stiffness**, **cho2022_stiffness**, berglund2018_comorbidity_recovery, berglund2018_comorbidity_recovery, hong2020_diabetes_retear |
| q05 | How reliable are goniometer measurements of shoulder range of motion? | 1 → 1 | **muir2010_goniometry**, **muir2010_goniometry**, beshara2021_sensor_rom_reliability, beshara2021_sensor_rom_reliability |
| q06 | How much measurement error should we expect when measuring external rotation between two raters? | 1 → 1 | **muir2010_goniometry**, **muir2010_goniometry** |
| q07 | Does a digital home exercise program work as well as conventional physical therapy after rotator cuff repair? | 1 → 1 | **correia2022_digital_rct**, **correia2022_digital_rct** |
| q08 | How long do I need to wear the sling with the abduction pillow after surgery? | 3 → 1 | **norberg2023_standard_protocol**, longo2021_retear_rates, cho2022_stiffness, **norberg2023_massive_protocol**, tirefort2019_sling_vs_no_sling |
| q09 | What extra precautions apply after repair of a large or massive rotator cuff tear? | 1 → 1 | **mgh_large_massive_protocol**, **mgh_large_massive_protocol**, **norberg2023_massive_protocol** |
| q10 | When should I call my surgeon about fever or numbness after shoulder surgery? | 1 → 1 | **mgh_large_massive_protocol**, thigpen2016_asset, audige2015_complications, kunze2020_sleep_quality, cho2022_stiffness |
| q11 | Is continuous passive motion better than manual therapy after rotator cuff repair? | 1 → 1 | **yi2015_sports_health**, **yi2015_sports_health**, **vandermeijden2012_ijspt**, bmc2023_early_vs_delayed |
| q12 | When can strengthening exercises for the rotator cuff begin after repair? | 1 → 1 | **vandermeijden2012_ijspt**, **norberg2023_standard_protocol**, longo2021_retear_rates, **thigpen2016_asset**, **vandermeijden2012_ijspt** |
| q13 | How does the repaired tendon heal over the first weeks and months after surgery? | 1 → 1 | **vandermeijden2012_ijspt**, wylie2018_healing_rom_strength, wylie2018_healing_rom_strength, longo2021_retear_rates, guo2022_tear_size_stiffness |
| q14 | When can I move from active-assisted to active range of motion exercises? | 1 → 1 | **mgh_large_massive_protocol**, **vandermeijden2012_ijspt**, **thigpen2016_asset**, **thigpen2016_asset**, **norberg2023_standard_protocol** |
| q15 | flexion exercise after rotator cuff repair; phase 2; 8 weeks after surgery; range of motion below target; mild pain | 1 → 1 | **norberg2023_standard_protocol**, **vandermeijden2012_ijspt**, **norberg2023_standard_protocol**, **thigpen2016_asset**, **norberg2023_massive_protocol** |
| q16 | external rotation exercise after rotator cuff repair; phase 2; range of motion decreased since last session; moderate pain during exercise | 1 → 1 | **vandermeijden2012_ijspt**, **mgh_large_massive_protocol**, **vandermeijden2012_ijspt**, **thigpen2016_asset**, **thigpen2016_asset** |
| p01 | My shoulder feels tight and stuck a few weeks after the operation. Is that normal? | 1 → 1 | **audige2015_complications**, **audige2015_complications**, **cho2022_stiffness**, **cho2022_stiffness**, **aoj2023_stiffness** |
| p02 | When am I allowed to lift my arm above my head by myself? | 2 → 1 | **thigpen2016_asset**, **thigpen2016_asset**, **mgh_large_massive_protocol**, **norberg2023_standard_protocol**, **mgh_large_massive_protocol** |
| p03 | How long do I have to keep my arm strapped up in the brace? | 3 → 1 | **norberg2023_standard_protocol**, **norberg2023_massive_protocol**, **norberg2023_standard_protocol**, gao2023_sling_vs_brace, hao2025_early_exercise_immobilization |
| p04 | Is it safer to wait longer before moving my arm so the stitches hold? | 1 → 1 | **chen2015_ijcem**, **chen2015_ijcem**, **thigpen2016_asset**, vandermeijden2012_ijspt, **longo2021_retear_rates** |
| p05 | Can an app with exercise videos at home replace going to the physio clinic? | 3 → 1 | **correia2022_digital_rct**, **correia2022_digital_rct**, burns2021_adherence, burns2021_adherence |
| p06 | I have sugar diabetes. Will my recovery be harder? | 1 → 1 | **berglund2018_comorbidity_recovery**, **berglund2018_comorbidity_recovery**, **hong2020_diabetes_retear**, **hong2020_diabetes_retear**, **cho2022_stiffness** |
| p07 | How accurate is it when my therapist checks how far my arm can move? | 1 → 1 | **muir2010_goniometry**, **muir2010_goniometry**, beshara2021_sensor_rom_reliability, lee2025_markerless_rom, beshara2021_sensor_rom_reliability |
| p08 | My tear was very big. Do I need to go slower than other people? | 4 → 1 | **mgh_large_massive_protocol**, vandermeijden2012_ijspt, guo2022_tear_size_stiffness, **mgh_large_massive_protocol**, thigpen2016_asset |
| p09 | When can I start using weights or resistance bands? | 1 → 1 | **norberg2023_massive_protocol**, **norberg2023_standard_protocol**, **thigpen2016_asset**, **mgh_large_massive_protocol**, **thigpen2016_asset** |
| p10 | I have a fever and my fingers feel tingly since the surgery. What should I do? | 1 → 1 | **mgh_large_massive_protocol**, audige2015_complications, berglund2018_comorbidity_recovery, cho2022_stiffness, cho2022_stiffness |
| p11 | Does a machine that moves my arm for me help more than hands-on therapy? | 5 → 2 | correia2022_digital_rct, **yi2015_sports_health**, correia2022_digital_rct, burns2021_adherence, burns2021_adherence |
| p12 | How many months until the tendon is properly healed? | miss → 1 | **thigpen2016_asset**, **vandermeijden2012_ijspt**, longo2021_retear_rates, longo2021_retear_rates, berglund2018_comorbidity_recovery |
| q17 | Is a standard sling or an abduction brace better after arthroscopic rotator cuff repair? | 1 → 1 | **gao2023_sling_vs_brace**, **gao2023_sling_vs_brace**, **tirefort2019_sling_vs_no_sling** |
| q18 | How common is retear after rotator cuff repair and at what time point does it occur? | 1 → 1 | **longo2021_retear_rates**, **longo2021_retear_rates**, **guo2022_tear_size_stiffness**, **khazzam2020_age_retear** |
| q19 | Does diabetes mellitus increase the risk of tendon retear after rotator cuff repair? | 1 → 1 | **hong2020_diabetes_retear**, **hong2020_diabetes_retear** |
| q20 | What return-to-sport criteria are used after rotator cuff repair in athletes? | 1 → 1 | **griffith2021_return_to_sport**, **griffith2021_return_to_sport** |
| q21 | How valid are single-camera markerless motion capture systems for measuring shoulder range of motion? | 1 → 1 | **lee2025_markerless_rom**, **lee2025_markerless_rom** |
| q22 | Do comorbidities slow the speed of recovery after arthroscopic rotator cuff repair? | 1 → 1 | **berglund2018_comorbidity_recovery**, **berglund2018_comorbidity_recovery** |
| p13 | Do I really have to wear the sling or can I take it off early? | 1 → 1 | **tirefort2019_sling_vs_no_sling**, **tirefort2019_sling_vs_no_sling**, **gao2023_sling_vs_brace**, **gao2023_sling_vs_brace**, longo2021_retear_rates |
| p14 | I'm 68. Am I more likely to tear it again than a younger person? | 1 → 1 | **khazzam2020_age_retear**, **khazzam2020_age_retear**, aoj2023_stiffness, **longo2021_retear_rates**, **longo2021_retear_rates** |
| p15 | My shoulder keeps me awake at night. Will my sleep get better after the operation? | 1 → 1 | **longo2019_sleep_disturbance**, **longo2019_sleep_disturbance**, **kunze2020_sleep_quality**, **kunze2020_sleep_quality** |
| p16 | Does it matter if I skip some of my home exercises? | 1 → 2 | vandermeijden2012_ijspt, **burns2021_adherence**, **burns2021_adherence**, correia2022_digital_rct, correia2022_digital_rct |
| p17 | Which exercises work the muscles that turn my arm outward? | 1 → 1 | **alizadehkhaiyat2015_er_emg**, **alizadehkhaiyat2015_er_emg** |

## Example q01: query -> retrieved context

**Query:** Is early motion better than delayed motion after arthroscopic rotator cuff repair?  
**Phase filter:** phase_2  
**Expected:** bmc2023_early_vs_delayed, chen2015_ijcem, yi2015_sports_health

1. `chen2015_ijcem` p. 6, score 0.775, rerank 0.985 ✓
   > shoulders), indicated that early motion after arthroscopic rotator cuff repair resulted in sig - nificantly better recovery of shoulder forward elevation from pre-operation to 6 months post - operatively than delayed motion (8.61°, 95% CI: 2.92 to 14.29, P = 0.003, I2 = 0%; Figure 3A). Development of forward elevation from preoperation to 12 …
2. `chen2015_ijcem` p. 1, score 0.787, rerank 0.985 ✓
   > Of these, two were rated as high quality and two were rated as moderate quality. No significant publication bias was detected by Egger’s test and sensitivity analysis demonstrates a statistically robust result. Our meta-analysis indicated that early motion after arthroscopic rotator cuff repair resulted in a significantly greater recovery of …
3. `bmc2023_early_vs_delayed` p. 1, score 0.795, rerank 0.978 ✓
   > on the outcomes of early active/passive versus delayed active/passive postoperative arthroscopic rotator cuff repair rehabilitation protocols. Methods A systematic review and meta-analysis of randomized controlled trials (RCTs) published up to April 2022 comparing early motion (EM) versus delayed motion (DM) rehabilitation protocols after …
4. `bmc2023_early_vs_delayed` p. 2, score 0.783, rerank 0.954 ✓
   > (EAM) versus delayed active motion (DAM) and early passive motion (EPM) versus delayed passive motion (DPM), respectively after rotator cuff repair. Methods Research protocol and search question We conducted this study following the Preferred Report - ing Items for Systematic Reviews and Meta-Analyses (PRISMA) guidelines. The study protocol of …

## Example q15: query -> retrieved context

**Query:** flexion exercise after rotator cuff repair; phase 2; 8 weeks after surgery; range of motion below target; mild pain  
**Phase filter:** phase_2  
**Expected:** mgh_large_massive_protocol, norberg2023_massive_protocol, norberg2023_standard_protocol, thigpen2016_asset, vandermeijden2012_ijspt

1. `norberg2023_standard_protocol` p. 1, score 0.747, rerank 0.713 ✓
   > Therapeutic Exercise • No canes or pulleys during this phase • Elbow/wrist/hand ROM and grip strengthening • Isometric scapular stabilization • Codman exercises/pendulums (patient basis) Cardiovascular Fitness • Stationary Bike • Walking Modalities • Ice after PT (PRN) PHASE II (WEEKS 4 – 8) Immobilization • Discontinue sling immobilization at …
2. `vandermeijden2012_ijspt` p. 8, score 0.735, rerank 0.699 ✓
   > The application of low level forces during this timeframe aids in orienting the fibers within the collagen matrix and enhancing the tensile strength of the repair.22-23 The authors suggest the use of AAROM during this timeframe, including supine glenohumeral external and internal rotation with a cane as well as supine flexion with the assistance …
3. `norberg2023_standard_protocol` p. 2, score 0.733, rerank 0.696 ✓
   > Therapeutic Exercise • 4-6 WEEKS: Begin gentle AAROM exercises, continue with phase I exercises • 6-8 WEEKS: Progress with AROM with focus on proper scapula-thoracic mechanics and cuff activation. Begin biceps strengthening if tenodesis was performed. Isometric cuff strengthening in Flex, Abd, ER, IR (0 degrees abduction) can be started at 8 weeks …
4. `thigpen2016_asset` p. 8, score 0.753, rerank 0.630 ✓
   > Phase 2: 6-12 weeks During the postoperative time frame of 6-12 weeks, animal studies have shown that Sharpey ﬁbers, which bind the healing tendon to the bone, are not present in any considerable number. Therefore, repair strength is likely only 19%-30% of normal at 6 weeks and 29%-50% of normal at 12 weeks 39. Although tendon-bone healing is …
5. `norberg2023_massive_protocol` p. 1, score 0.735, rerank 0.621 ✓
   > of Motion • 4-6 WEEKS: Gentle passive stretch to reach ROM goals from Phase I • 6-8 WEEKS: Begin AAROM to AROM as tolerated. Focus on proper scapular mechanics
