# Retrieval evaluation

- Date: 2026-10-12 20:20 UTC
- Embedder: `vertex`
- Knowledge base: 1258 chunks from 32 sources
- Questions: 39, top-k = 5

| Questions | n | hit@1 | hit@5 | MRR |
|---|---|---|---|---|
| all | 39 | 0.82 | 0.97 | 0.87 |
| clinical wording | 22 | 0.95 | 1.00 | 0.97 |
| patient wording | 17 | 0.65 | 0.94 | 0.74 |

## Per question

| id | question | first correct rank | retrieved sources (best first) |
|---|---|---|---|
| q01 | Is early motion better than delayed motion after arthroscopic rotator cuff repair? | 1 | **bmc2023_early_vs_delayed**, **chen2015_ijcem**, **bmc2023_early_vs_delayed**, **chen2015_ijcem** |
| q02 | Does starting exercises early increase the risk of the repaired tendon tearing again? | 1 | **longo2021_retear_rates**, **longo2021_retear_rates**, guo2022_tear_size_stiffness, **yi2015_sports_health**, hao2025_early_exercise_immobilization |
| q03 | What are the risk factors for shoulder stiffness after rotator cuff surgery? | 1 | **cho2022_stiffness**, **cho2022_stiffness**, guo2022_tear_size_stiffness |
| q04 | Does diabetes make shoulder stiffness after rotator cuff repair more likely? | 1 | **cho2022_stiffness**, hong2020_diabetes_retear, **cho2022_stiffness**, hong2020_diabetes_retear, berglund2018_comorbidity_recovery |
| q05 | How reliable are goniometer measurements of shoulder range of motion? | 1 | **muir2010_goniometry**, **muir2010_goniometry**, beshara2021_sensor_rom_reliability, beshara2021_sensor_rom_reliability |
| q06 | How much measurement error should we expect when measuring external rotation between two raters? | 1 | **muir2010_goniometry**, **muir2010_goniometry** |
| q07 | Does a digital home exercise program work as well as conventional physical therapy after rotator cuff repair? | 1 | **correia2022_digital_rct**, **correia2022_digital_rct** |
| q08 | How long do I need to wear the sling with the abduction pillow after surgery? | 3 | gao2023_sling_vs_brace, gao2023_sling_vs_brace, **mgh_large_massive_protocol**, **norberg2023_massive_protocol**, **norberg2023_standard_protocol** |
| q09 | What extra precautions apply after repair of a large or massive rotator cuff tear? | 1 | **mgh_large_massive_protocol**, **mgh_large_massive_protocol**, **norberg2023_massive_protocol** |
| q10 | When should I call my surgeon about fever or numbness after shoulder surgery? | 1 | **mgh_large_massive_protocol**, berglund2018_comorbidity_recovery, berglund2018_comorbidity_recovery, audige2015_complications, cho2022_stiffness |
| q11 | Is continuous passive motion better than manual therapy after rotator cuff repair? | 1 | **yi2015_sports_health**, **yi2015_sports_health**, **vandermeijden2012_ijspt**, bmc2023_early_vs_delayed |
| q12 | When can strengthening exercises for the rotator cuff begin after repair? | 1 | **thigpen2016_asset**, berglund2018_comorbidity_recovery, longo2021_retear_rates, **norberg2023_standard_protocol**, **thigpen2016_asset** |
| q13 | How does the repaired tendon heal over the first weeks and months after surgery? | 1 | **vandermeijden2012_ijspt**, wylie2018_healing_rom_strength, wylie2018_healing_rom_strength, gao2023_sling_vs_brace, guo2022_tear_size_stiffness |
| q14 | When can I move from active-assisted to active range of motion exercises? | 1 | **vandermeijden2012_ijspt**, **thigpen2016_asset**, **vandermeijden2012_ijspt**, **thigpen2016_asset**, **norberg2023_massive_protocol** |
| q15 | flexion exercise after rotator cuff repair; phase 2; 8 weeks after surgery; range of motion below target; mild pain | 1 | **thigpen2016_asset**, hao2025_early_exercise_immobilization, **norberg2023_standard_protocol**, **thigpen2016_asset**, **norberg2023_standard_protocol** |
| q16 | external rotation exercise after rotator cuff repair; phase 2; range of motion decreased since last session; moderate pain during exercise | 1 | **thigpen2016_asset**, **thigpen2016_asset**, hao2025_early_exercise_immobilization, norberg2023_standard_protocol, **vandermeijden2012_ijspt** |
| p01 | My shoulder feels tight and stuck a few weeks after the operation. Is that normal? | 1 | **audige2015_complications**, **audige2015_complications**, **cho2022_stiffness**, thigpen2016_asset, **cho2022_stiffness** |
| p02 | When am I allowed to lift my arm above my head by myself? | 2 | griffith2021_return_to_sport, **thigpen2016_asset**, cho2022_stiffness, griffith2021_return_to_sport, **thigpen2016_asset** |
| p03 | How long do I have to keep my arm strapped up in the brace? | 3 | gao2023_sling_vs_brace, gao2023_sling_vs_brace, **norberg2023_standard_protocol**, **norberg2023_massive_protocol**, **norberg2023_standard_protocol** |
| p04 | Is it safer to wait longer before moving my arm so the stitches hold? | 1 | **longo2021_retear_rates**, gao2023_sling_vs_brace, **chen2015_ijcem**, **bmc2023_early_vs_delayed**, **chen2015_ijcem** |
| p05 | Can an app with exercise videos at home replace going to the physio clinic? | 3 | burns2021_adherence, burns2021_adherence, **correia2022_digital_rct**, **correia2022_digital_rct** |
| p06 | I have sugar diabetes. Will my recovery be harder? | 1 | **berglund2018_comorbidity_recovery**, **hong2020_diabetes_retear**, **hong2020_diabetes_retear**, **cho2022_stiffness**, **berglund2018_comorbidity_recovery** |
| p07 | How accurate is it when my therapist checks how far my arm can move? | 1 | **muir2010_goniometry**, **muir2010_goniometry**, beshara2021_sensor_rom_reliability, beshara2021_sensor_rom_reliability, lee2025_markerless_rom |
| p08 | My tear was very big. Do I need to go slower than other people? | 4 | guo2022_tear_size_stiffness, guo2022_tear_size_stiffness, thigpen2016_asset, **mgh_large_massive_protocol**, longo2021_retear_rates |
| p09 | When can I start using weights or resistance bands? | 1 | **norberg2023_massive_protocol**, **thigpen2016_asset**, **vandermeijden2012_ijspt**, **thigpen2016_asset**, **norberg2023_standard_protocol** |
| p10 | I have a fever and my fingers feel tingly since the surgery. What should I do? | 1 | **mgh_large_massive_protocol**, berglund2018_comorbidity_recovery, berglund2018_comorbidity_recovery, cho2022_stiffness, cho2022_stiffness |
| p11 | Does a machine that moves my arm for me help more than hands-on therapy? | 5 | correia2022_digital_rct, correia2022_digital_rct, burns2021_adherence, burns2021_adherence, **yi2015_sports_health** |
| p12 | How many months until the tendon is properly healed? | miss | berglund2018_comorbidity_recovery, wylie2018_healing_rom_strength, longo2021_retear_rates, wylie2018_healing_rom_strength, longo2021_retear_rates |
| q17 | Is a standard sling or an abduction brace better after arthroscopic rotator cuff repair? | 1 | **gao2023_sling_vs_brace**, **gao2023_sling_vs_brace**, **tirefort2019_sling_vs_no_sling** |
| q18 | How common is retear after rotator cuff repair and at what time point does it occur? | 1 | **longo2021_retear_rates**, **longo2021_retear_rates**, **guo2022_tear_size_stiffness**, **khazzam2020_age_retear** |
| q19 | Does diabetes mellitus increase the risk of tendon retear after rotator cuff repair? | 1 | **hong2020_diabetes_retear**, **hong2020_diabetes_retear** |
| q20 | What return-to-sport criteria are used after rotator cuff repair in athletes? | 1 | **griffith2021_return_to_sport**, **griffith2021_return_to_sport** |
| q21 | How valid are single-camera markerless motion capture systems for measuring shoulder range of motion? | 1 | **lee2025_markerless_rom**, **lee2025_markerless_rom** |
| q22 | Do comorbidities slow the speed of recovery after arthroscopic rotator cuff repair? | 1 | **berglund2018_comorbidity_recovery**, **berglund2018_comorbidity_recovery** |
| p13 | Do I really have to wear the sling or can I take it off early? | 1 | **tirefort2019_sling_vs_no_sling**, **tirefort2019_sling_vs_no_sling**, **gao2023_sling_vs_brace**, **gao2023_sling_vs_brace**, longo2021_retear_rates |
| p14 | I'm 68. Am I more likely to tear it again than a younger person? | 1 | **khazzam2020_age_retear**, **khazzam2020_age_retear**, **longo2021_retear_rates**, **longo2021_retear_rates**, guo2022_tear_size_stiffness |
| p15 | My shoulder keeps me awake at night. Will my sleep get better after the operation? | 1 | **longo2019_sleep_disturbance**, **kunze2020_sleep_quality**, **kunze2020_sleep_quality**, **longo2019_sleep_disturbance** |
| p16 | Does it matter if I skip some of my home exercises? | 1 | **burns2021_adherence**, **burns2021_adherence**, correia2022_digital_rct, correia2022_digital_rct, vandermeijden2012_ijspt |
| p17 | Which exercises work the muscles that turn my arm outward? | 1 | **alizadehkhaiyat2015_er_emg**, **alizadehkhaiyat2015_er_emg** |

## Example q01: query -> retrieved context

**Query:** Is early motion better than delayed motion after arthroscopic rotator cuff repair?  
**Phase filter:** phase_2  
**Expected:** bmc2023_early_vs_delayed, chen2015_ijcem, yi2015_sports_health

1. `bmc2023_early_vs_delayed` p. 1, score 0.795 ✓
   > on the outcomes of early active/passive versus delayed active/passive postoperative arthroscopic rotator cuff repair rehabilitation protocols. Methods A systematic review and meta-analysis of randomized controlled trials (RCTs) published up to April 2022 comparing early motion (EM) versus delayed motion (DM) rehabilitation protocols after …
2. `chen2015_ijcem` p. 1, score 0.789 ✓
   > and demonstrated that delayed motion after arthroscopic rotator cuff repair resulted in higher healing rates and ASES scores than early motion. Alternatively, early motion increased range of motion (ROM) recovery, but also increased the rate of recurrence compared to delayed motion. Keywords: Rehabilitation protocol, arthroscopic rotator cuff …
3. `bmc2023_early_vs_delayed` p. 5, score 0.788 ✓
   > Study LOE Country Study design Patient (male/ female) Tear size (cm)/ Surgical technique Mean age (range/SD) Immobilized device/ (removal timing of EM, DM group) Rehabilitation protocol Image method/ follow-up Outcome evaluationEarly motion timing) Delayed motion (timing) Arndt 2012 [2] 1 France RCT 92 (34/58) Partial and full-thickness tear (NA)/ …
4. `chen2015_ijcem` p. 1, score 0.784 ✓
   > Int J Clin Exp Med 2015;8(6):8329-8338 www.ijcem.com /ISSN:1940-5901/IJCEM0008812 Review Article Rehabilitation protocol after arthroscopic rotator cuff repair: early versus delayed motion Long Chen, Kun Peng, Dagang Zhang, Jing Peng, Fei Xing, Zhou Xiang Department of Orthopaedics, West China Hospital, Sichuan University, Chengdu, China Received …

## Example q15: query -> retrieved context

**Query:** flexion exercise after rotator cuff repair; phase 2; 8 weeks after surgery; range of motion below target; mild pain  
**Phase filter:** phase_2  
**Expected:** mgh_large_massive_protocol, norberg2023_massive_protocol, norberg2023_standard_protocol, thigpen2016_asset, vandermeijden2012_ijspt

1. `thigpen2016_asset` p. 8, score 0.753 ✓
   > Phase 2: 6-12 weeks During the postoperative time frame of 6-12 weeks, animal studies have shown that Sharpey ﬁbers, which bind the healing tendon to the bone, are not present in any considerable number. Therefore, repair strength is likely only 19%-30% of normal at 6 weeks and 29%-50% of normal at 12 weeks 39. Although tendon-bone healing is …
2. `hao2025_early_exercise_immobilization` Results > Range of motion > Shoulder flexion, score 0.749
   > 11 studies reported improvement in shoulder flexion after early exercise. The heterogeneity evaluation results suggested heterogeneity among the included studies (I2 = 89.4%, P < 0.001), with the pooled effect size calculated using a random effects model. Compared with brace fixation, the subgroup analysis results at different follow-up times …
3. `norberg2023_standard_protocol` p. 1, score 0.747 ✓
   > Therapeutic Exercise • No canes or pulleys during this phase • Elbow/wrist/hand ROM and grip strengthening • Isometric scapular stabilization • Codman exercises/pendulums (patient basis) Cardiovascular Fitness • Stationary Bike • Walking Modalities • Ice after PT (PRN) PHASE II (WEEKS 4 – 8) Immobilization • Discontinue sling immobilization at …
4. `thigpen2016_asset` p. 10, score 0.744 ✓
   > This assessment begins during the ﬁrst postoperative visit and is continually reevaluated throughout the rehabilitation process. It is not uncommon to experience a slight decrease in ROM in the late phases of rehabilitation because of increased activity levels, a new focus on strengthening activities, and less time devoted to ROM exercises. For …
5. `norberg2023_standard_protocol` p. 2, score 0.739 ✓
   > PHASE III (WEEKS 8 – 12) Range of Motion • Progress to full AROM without discomfort Therapeutic Exercise • Continue with scapular strengthening • Progress AROM without weight and use visualization techniques/mirrors with proper scapular mechanics • Progress Isometric strengthening at >8 weeks for Flex, Abd, IR, ER (focus on cuff activation) • …
